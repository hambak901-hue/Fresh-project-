# NECO NCEE Phase 4 — Payment & Wallet Checkout Staging Test Report

**Date:** 2026-12-05  
**Target Environment:** Isolated Staging (`https://staging.hambaktech.com.ng`) — **Production untouched**  
**PHP Runtime:** PHP 8.3.37 (`TOKEN_PARSE` clean across all 5 modified/added PHP files)  
**Pre-Migration Backup:** Verified gzip backup captured (`118,788` bytes, magic `1f8b`)  
**Migration:** `2026_12_neco_ncee_phase4_upgrade.sql` + `SchemaSync::syncNecoNceePhase4Schema()` — 15 additive columns/indexes applied, `0` errors (`rollback.sql` guarded against paid rows).  
**Frontend Build & Lint:** `tsc --noEmit` (`0` errors) and Vite production build succeeded; staging webroot returned HTTP `200`.

## Live Staging API Verification (`13 / 13 PASSED`)

| Test | Description | Result | Key Evidence |
|---|---|---|---|
| `T01` | Config, open session, 6 unique zones, open exam centre | **PASS** | `NCEE_STG_P3_2026`, 6/6 zones, `STG_P3_LAG_01` |
| `T02` | Individual checkout quote accuracy & cost confidentiality | **PASS** | `unit_price=12500.0`, `eligible=true`, `0` leaked cost keys |
| `T03` | Security gates (missing key, invalid PIN, low balance) | **PASS** | `422`, `401`, `402` (`shortfall=500.00`) |
| `T04` | Individual atomic debit, spoofed total ignored, slot lock | **PASS** | HTTP `200`, debited `12500.00` (ignored `1.00`), centre `0→1`, `0` cost leaks |
| `T05` | Idempotency replay & cross-candidate key conflict | **PASS** | Replay HTTP `200` (`idempotent_replay=true`, zero second debit), conflict HTTP `409` |
| `T06` | Different-key double-pay blocked | **PASS** | HTTP `409`, wallet balance unchanged |
| `T07` | Cross-user IDOR isolation (quote, pay, receipt, cancel) | **PASS** | All 4 returned HTTP `403` |
| `T08` | Individual self-cancel, atomic refund, slot release & double-refund block | **PASS** | Cancel HTTP `200`, balance restored (`125000.00`), centre `1→0`, second cancel HTTP `409` |
| `T09` | Bulk checkout blocks ineligible candidate (missing passport) | **PASS** | HTTP `422` |
| `T10` | Partial bulk split (2 of 4 candidates) + atomic debit | **PASS** | `was_split=true`, new committed pending batch created, 2 drafts preserved, debited `23000.00`, centre `0→2`, `0` cost leaks |
| `T11` | Bulk idempotency replay & payment history/receipt confidentiality | **PASS** | Replay HTTP `200` (zero second debit), 2 itemized rows, `0` cost leaks |
| `T12` | Exam centre capacity overflow guard (`FOR UPDATE`) | **PASS** | HTTP `409`, wallet balance unchanged |
| `T13` | Bulk cancel blocked when claimed; allowed when unclaimed | **PASS** | Claimed HTTP `409`; unclaimed HTTP `200`, full refund restored (`125000.00`), centre `2→0`, double-cancel HTTP `409` |

## Defect Caught & Fixed During Staging QA
- `NecoPaymentService::checkCandidateEligibility()` initially requested legacy column names (`storage_path`, `stored_filename`) from `uploaded_documents`; updated to `SELECT *` so `ResultDocumentService::resolveStoredFilePath()` receives the actual `file_path`, `storage_root_key`, and `relative_path` columns. Re-uploaded and re-tested to `13/13 PASS`.

## Cleanup & Isolation Confirmation
- Removed both synthetic QA accounts, their wallets, transactions, wallet ledger entries, batches, candidates, payment records, and 5 uploaded test passport files.
- Temporary staging QA script self-deleted and verified HTTP `404`.
- Production files and production database were **not** modified.
