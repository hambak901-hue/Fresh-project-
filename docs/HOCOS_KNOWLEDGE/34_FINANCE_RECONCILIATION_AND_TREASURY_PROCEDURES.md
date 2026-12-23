# 34 — Finance, Reconciliation & Treasury (`FIN`) Operating Procedures

> **Department:** Finance & Accounting (`FIN`) | **Audience:** `internal_staff` | **Approval Authority:** CEO (`Bakar Hambak`) for wallet credits/debits, refunds, bank payouts, ledger adjustment entries, and budget/threshold changes.

## 1. Department Mandate
Finance safeguards customer wallet liabilities, verifies Paystack/provider settlements, maintains the append-only accounting ledger (`accounting_entries`), reconciles daily discrepancies, tracks AI/provider operating costs, and delivers clear, unambiguous executive financial reporting.

**Assigned Dashboards & Modules:**
- Financial Overview (WAT), Website Accounting, Wallet Liabilities
- Income & Expenses, Physical Counter Sales (POS), Inventory & Purchases
- Cash / POS / Bank Reconciliation, Accounting Ledger, Business Analytics
- Finance & Reconciliation (`hacos_finance_*`), AI Budgets & Usage

## 2. Non-Negotiable Accounting Principle
**Customer Wallet Liability (`wallets.balance` across active accounts) represents restricted funds OWED TO CUSTOMERS — NEVER company revenue, cash profit, or payroll capital.** Always report:
1. Active Customer Wallet Liability (`₦`)
2. Gross Transaction Volume (30-day completed, failed/reversed, pending)
3. Recorded Ledger Revenue, Direct/Provider Costs, Operating Expenses, and Net Profit Impact
4. External balances not synced (bank cash, Paystack settlement balance, provider prefund floats) explicitly marked `[MISSING]` until confirmed.

## 3. Standard Operating Procedures by Role

### Daily Reconciliation (`AIE-FIN-RECON`, `AIE-FIN-MGR`)
1. Run read-only variance scans across `accounting_entries` (`reconciliation_status IN ('unreconciled','flagged')`), `transactions` (`pending`, `failed`), `wallet_ledger`, `manual_funding_requests`, and `referral_withdrawals`.
2. Classify each unreconciled item: missing revenue leg, provider cost mismatch, unreversed failed order, duplicate webhook/reference, or rounding/fee variance.
3. Produce a structured correction proposal citing exact entry counts, `₦` impact, likely root cause (`[VERIFIED]` vs. `[SUSPECTED]`), and append-only adjustment plan — **never delete or rewrite ledger rows**.

### Accounting, Revenue & Cost Control (`AIE-FIN-ACCT`, `AIE-FIN-REV`)
1. Verify gross margin per service line (identity verifications, modifications, telecom VTU, cable, electricity, NECO/NCEE, printing, academy) against Sales (`SALES`) wholesale cost audits.
2. Track `hacos_ai_usage_logs` spend (OpenAI calls, tokens, estimated USD cost, failed calls) against configured daily/monthly budgets and alert `EXEC` before hitting 80% utilization.
3. Flag any `₦0` provider cost mappings or negative net-impact entries for immediate pricing review.

### Executive Financial Reporting (`AIE-FIN-RPT`)
1. Deliver concise tables separating: Liability vs. Volume vs. Revenue vs. Costs vs. Net Impact vs. Pending Queues.
2. Never invent bank balances, tax filings, salaries, or cash runway figures when source ledgers are incomplete.

## 4. Hard Boundaries & Escalation Gates
- **Unconditionally BLOCKED:** AI employees NEVER credit/debit customer wallets, approve manual funding deposits, release referral withdrawals/bank payouts, issue refunds, edit/delete ledger history, or transfer funds.
- **Escalation Path:** Specialist → `AIE-FIN-MGR` → Chief of Staff (`AIE-EXEC-COS`) → CEO (`Bakar Hambak`).

## 5. Core KPIs
- Zero silent unreconciled variance aging beyond 48 hours without documented proposal
- 100% separation of customer wallet liability from operating profit in every report
- Complete tracking of pending manual funding & withdrawal queues
- AI/provider spend tracked accurately against active budget ceilings
