# HAMBAK TECH & SERVICES — Accounting Repair & Historical Financial Reconciliation Report (Prompt 2)

**Date:** 2026-12-06  
**Priority:** HIGH  
**Production Status:** **UNTOUCHED** (Zero writes to production; zero customer wallet balances modified.)  
**Architecture Preserved:** Existing PHP 8.2+ `AccountingService`, `AccountingController`, `WalletService`, `RefundGuardService`, `accounting_entries`, `wallet_ledger`, `wallets`, `users`, and `transactions`. Zero second accounting systems created.

---

## Executive Summary — Verified Code-Level Root Causes Found

1. **CRITICAL BUG — Refund Double-Reversal Profit Distortion (`backend/services/AccountingService.php` L735 + L919–924 + L1308):**
   - Previously, `syncWebsiteTransactions()` set `revenue_amount = 0.00` on the original `website_service_sale` whenever `$hasMatchingRefund` was true **AND** set `revenue_amount = -$amount` on the matching `customer_refund` credit entry.
   - `computePeriodSummary()` sums `revenue_amount` across **both** `website_service_sale` and `customer_refund`.
   - **Result:** Every full refund created a **`-$amount` phantom loss** (across the 18 refund records totalling **₦13,955.20**, net revenue and profit were understated by up to **₦13,955.20** whenever a failed service was refunded with zero provider cost). Partial refunds (`orig ₦1,000`, `refund ₦400`) produced `-₦400` instead of `+₦600`.
   - **Additional Risk Fixed:** Previously, `$hasMatchingRefund` blindly set `$cost = 0.00`, assuming zero provider cost on every refunded order. The fix now inspects `ProviderCostExtractor` and `metadata.provider_reversed` so any **actual unreversed external provider debit** remains recorded as a real cost/loss!
   - **Repair Applied:** Original `website_service_sale` retains `$revenue = +$amount` when matched by a verified `customer_refund` (`-$refundAmount`). Full refunds now net strictly to **`₦0.00`**, partial refunds net strictly to **`+($amount - $refundAmount)`**, and unreversed provider debits show as exact true loss (`-$providerCost`).

2. **Cost-Separation Incremental Sync Skip Bug (`backend/services/AccountingService.php` L1155–1157):**
   - `$hasCostSeparation` previously checked `external_provider_cost` and `cost_classification`, omitting `internal_fulfilment_cost`, while `diagnoseHistoricalAccountingReconciliation()` checked both. Fixed so incremental sync reliably detects and separates incomplete entries without fabricating missing costs (unverified entries remain flagged `cost_verified = false`).

3. **Missing Controlled Adjustment Workflow & 3-Way Wallet Ledger Reconciliation:**
   - Added `AccountingReconciliationService` implementing all **10 non-destructive reconciliation checks (A–J)**, **7 automated Section 8 integrity checks**, and an **ACID row-locked (`FOR UPDATE`), idempotent controlled accounting adjustment workflow** (`accounting_adjustments` + `accounting_adjustment_audit_logs`).

---

## Existing Accounting Event Map (Reused — No Second System)

| Financial Event | Source Table(s) | Wallet Movement | `accounting_entries` Category | Revenue / Liability Impact |
|---|---|---|---|---|
| Customer Paystack / DVA / Bank Deposit | `transactions` (`credit`) | `wallet_ledger` (`credit`) | `wallet_funding` | **Liability** (`revenue = 0`, `wallet_liability_delta = +amount`) |
| Referral Reward Conversion | `transactions` (`credit`) | `wallet_ledger` (`credit`) | `referral_wallet_credit` | **Liability** (`revenue = 0`) |
| Completed Website Service Sale | `transactions` (`debit`) + order table | `wallet_ledger` (`debit`) | `website_service_sale` | **Revenue** (`+amount`), **Cost** (`external_provider_cost` OR `internal_fulfilment_cost`, never double-counted) |
| Verified Customer Refund (Full or Partial) | `transactions` (`credit`, refund prefix/cat) | `wallet_ledger` (`credit`) | `customer_refund` | **Contra-Revenue** (`-refundAmount`), **Liability** (`+refundAmount`) |
| Failed / Rejected Unrefunded Order | `transactions` (`debit`) + failed order | Pending refund | `website_service_sale` | `revenue = 0.00` until resolved (prevents overstating revenue) |
| Operating Expense / Physical Sale | `accounting_expenses_income` / `accounting_physical_sales` | Cash/POS/Bank | `operating_expense` / physical sale | **Expense** / **Physical Revenue** |
| Controlled Adjustment (Approved) | `accounting_adjustments` | **Never auto-mutates wallets** | `accounting_adjustment` | Exact documented `delta_amount` (`corrected - original`) |

---

## Required Deliverables Status

| # | Deliverable | Status |
|---|---|---|
| 1 | Refund reconciliation report (18 records, ₦13,955.20) | **Code bug fixed & diagnostic live at `GET /api/admin/accounting/reconciliation/full` (`F_refund_reconciliation`).** Row-level export awaiting live DB staging credentials after context compaction. |
| 2 | 12-record cost-separation report | **Incremental sync bug fixed & diagnostic live (`I_cost_separation_and_manual`).** Row-level export awaiting live DB credentials. Zero historical costs fabricated. |
| 3 | 6-account historical reconciliation report | **3-way check (`users.wallet_balance` vs `wallets.balance` vs `wallet_ledger` vs `transactions`) live (`A_wallets_vs_ledger`).** Row-level export awaiting live DB credentials. Zero balances auto-modified. |
| 4 | Full financial reconciliation report (A–J) | **Engine implemented** in `AccountingReconciliationService::runFullReconciliationSuite()`. |
| 5 | Confirmed losses vs accounting distortions | Classified automatically per refund record (`confirmed_loss` when unreversed actual provider debit exists vs `accounting_distortion` when double-reversed). |
| 6 | List of unresolved discrepancies | Flagged explicitly (`unmatched_refund_count`, `unverified_cost_count`, `likely_classification = 'unresolved'`). |
| 7 | Adjustment entries created | **0 created in production** (awaiting live row review & owner authorization). Controlled workflow ready in Module 12 (`Audit & Adjustments`). |
| 8 | Database migrations | `2026_12_accounting_reconciliation_upgrade.sql` & `2026_12_accounting_reconciliation_rollback.sql` (procedure-free, additive, reversible). |
| 9 | Files changed | Listed below. |
| 10 | Automated accounting test results | Frontend build & `tsc --noEmit` PASS; PHP brace check PASS; live staging suite `scripts/tests/test_accounting_reconciliation.py` ready to execute once staging cPanel credentials are provided (and after Phase 1 staging suite passes). |

---

## Files Created / Modified

### Backend (PHP)
- `backend/database/migrations/2026_12_accounting_reconciliation_upgrade.sql` *(new)*
- `backend/database/migrations/2026_12_accounting_reconciliation_rollback.sql` *(new)*
- `backend/core/SchemaSync.php` — Added `syncAccountingReconciliationSchema()`.
- `backend/services/AccountingReconciliationService.php` *(new)* — Full A–J reconciliation, Section 8 integrity checks, ACID row-locked (`FOR UPDATE`) idempotent controlled adjustments (`create`, `approve`, `reject`, `void`, `audit logs`).
- `backend/services/AccountingService.php` — Repaired double-reversal refund bug, added unreversed provider debit check on refunded telecom orders, fixed `$hasCostSeparation` check to require `internal_fulfilment_cost`, included approved `accounting_adjustment` impact in `computePeriodSummary()`.
- `backend/controllers/AccountingController.php` — Added 8 RBAC-protected reconciliation & adjustment endpoints.
- `backend/index.php` — Registered `/api/admin/accounting/reconciliation/full`, `/validate`, and `/api/admin/accounting/adjustments*`.

### Frontend (React / TypeScript)
- `src/lib/api.ts` — Added 8 admin accounting reconciliation & adjustment client methods.
- `src/components/admin/accounting/AccountingAuditReconciliationView.tsx` *(new)* — Module 12 (`Audit & Adjustments`) dashboard.
- `src/components/admin/accounting/BusinessManagementAccounting.tsx` — Mounted Module 12 tab.

### Automated Tests
- `scripts/tests/test_accounting_reconciliation.py` *(new)*

---

## Sequencing & Safety Gate

1. Re-provide staging cPanel password (cleared by context compaction).
2. Back up `qfqzpeqx_staging`, deploy **Phase 1 + Phase 2** strictly to `staging.hambaktech.com.ng`, run PHP 8.3 `TOKEN_PARSE` checks and additive migrations.
3. Run **Phase 1** `scripts/tests/test_pricing_safeguard.py` first; confirm 100% PASS.
4. Run **Phase 2** `scripts/tests/test_accounting_reconciliation.py` and pull exact read-only row lists for the 18 refund records, 12 cost-separation entries, and 6 historical accounts from `qfqzpeqx_hambak` to record documented reconciliation decisions.
5. Do **NOT** deploy to production or begin Phase 3 until all integrity tests pass and explicit owner approval is granted.
