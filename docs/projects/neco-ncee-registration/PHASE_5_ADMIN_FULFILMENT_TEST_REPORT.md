# NECO NCEE Phase 5 — Admin Manual Processing & Fulfilment Staging Test Report

**Date:** 2026-12-05  
**Environment:** Isolated Staging (`https://staging.hambaktech.com.ng`, MySQL `qfqzpeqx_staging`, PHP `8.3.37`)  
**Production Status:** **COMPLETELY UNTOUCHED** (zero production file or database changes)  
**Result:** **28 / 28 LIVE CHECKS PASSED (`0` FAILED, EXIT CODE `0`)**

---

## 1. Pre-Deployment Backup & Migration
- **Pre-Phase-5 Staging DB Backup:** Captured valid gzip dump (`120,447` bytes, magic `1f8b`) before running migrations.
- **Additive Migration (`2026_12_neco_ncee_phase5_upgrade.sql` / `SchemaSync::syncNecoNceePhase5Schema()`):**
  - Applied **6 additive columns + 2 indexes** (`errors: []`):
    - `neco_registration_batches`: `remita_rrr`, `neco_quota_reference`, `quota_slots_purchased`, `idx_nrb_remita_rrr`
    - `neco_candidates`: `result_verification_notes`, `completion_approved_by`, `completion_approved_at`, `idx_nc_verif_status`
  - Procedure-free rollback script created (`2026_12_neco_ncee_phase5_rollback.sql`).
- **PHP Syntax Check (`TOKEN_PARSE` on PHP 8.3.37):**
  - `NecoAdminFulfilmentService.php`: `OK`
  - `ResultDocumentService.php`: `OK`
  - `SchemaSync.php`: `OK`
  - `NecoNceeController.php`: `OK`
  - `index.php`: `OK`
- **Frontend Build:** `vite build` (`compile_applet`) and `tsc --noEmit` (`lint_applet`) passed with `0` errors.

---

## 2. Live Staging Verification (`scripts/tests/test_neco_phase5_api.py`)

| # | Check | Result |
|---|---|---|
| 1a | Customer blocked from admin NECO queue (`403`) | PASS |
| 1b | Unprivileged staff blocked from admin NECO queue (`403`) | PASS |
| 2a | Senior manager loads queue & KPIs (`200`) | PASS |
| 2b | Queue search by candidate `application_reference` finds individual batch | PASS |
| 2c | Queue search by `school_bulk` `batch_reference` finds bulk batch | PASS |
| 3a | Non-finance operator receives **zero** confidential cost fields | PASS |
| 3b | Senior manager sees confidential portal & internal costs | PASS |
| 4a | Operator A claims NECO order via shared `HambakManualController` | PASS |
| 4b | Operator A adds internal note via shared `HambakManualController` | PASS |
| 5 | Unassigned Operator B blocked (`403`) from viewing Operator A's claimed order | PASS |
| 6 | Remita RRR & NECO quota reference saved + transitioned to `processing` | PASS |
| 7 | Operator CSV export neutralizes formula injection (`'=CMD(...)`) & masks NIN (`*******8901`) | PASS |
| 8 | Passports ZIP download returns valid `PK` archive with passport file + `MANIFEST.txt` | PASS |
| 9 | Candidate status updated to `query_required` with clarification note & NECO exam number | PASS |
| 10 | Fake/invalid PDF photocard upload rejected (`422`) | PASS |
| 11a | Valid PDF photocard uploaded (`locked` + `pending_verification`) | PASS |
| 11b | Valid PNG photocard uploaded for bulk candidate 1 | PASS |
| 12 | Independent reviewer previews locked photocard (`200 %PDF-`) | PASS |
| 13 | Customer download strictly blocked while locked (`403 DOCUMENT_NOT_RELEASED`) | PASS |
| 14 | Maker-Checker blocks uploader from verifying own photocard (`403 MAKER_CHECKER_VIOLATION`) | PASS |
| 15 | Independent reviewer verifies photocard (`200`, SHA-256 verified, still locked until senior release) | PASS |
| 16a | Non-senior staff role blocked from completion approval (`403 SENIOR_APPROVAL_REQUIRED`) | PASS |
| 16b | Senior manager blocked from approving batch with unverified candidate (`422 RESULT_VERIFICATION_REQUIRED`) | PASS |
| 17a | Senior manager releases single verified candidate milestone on bulk batch (`200`) | PASS |
| 17b | Senior manager approves full individual batch completion (`200`) | PASS |
| 17c | Customer downloads released official photocard (`200 %PDF-`) | PASS |
| 18a | Admin reject atomically refunds wallet (`+₦6,500.00`) & releases exam centre slot (`4 -> 3`) | PASS |
| 18b | Second reject / double-refund strictly blocked (`409`) | PASS |

---

## 3. Defects Found & Fixed During Staging Verification
1. **`users.phone` -> `users.phone_number`:** Two `SELECT` queries in `NecoAdminFulfilmentService` referenced `u.phone`; corrected to actual schema column `u.phone_number`.
2. **MySQL 8 reserved keyword `row_number`:** Unquoted `row_number` in SQL clauses caused MySQL syntax error `1064`; wrapped all SQL references in backticks (`` `row_number` ``).
3. **Post-verification access check for independent reviewer:** After an unassigned reviewer verified the final pending photo card on a batch, `result_verification_status` transitioned from `pending_verification` to `verified`, causing the trailing `getBatchDetail()` call to return `403`. Added internal `$skipAccessCheck` flag for the post-mutation response inside `verifyCandidatePhotocard()` (initial `assertBatchAccess` still strictly enforced prior to mutation).

---

## 4. Post-Test Cleanup Verification
- Removed all 7 synthetic QA accounts, 3 QA batches, 4 QA candidates, linked payment/transaction/ledger/idempotency records, shared manual notes & assignment history, QA footprints, QA session & exam centre, and all 3 uploaded QA files.
- Removed temporary `_tmp_p5_qa.php`, `_tmp_p5_dist.zip`, and stale `_tmp_p4_dist.zip` from staging webroot.
- Verified `https://staging.hambaktech.com.ng/` responds HTTP `200`.
- Production remains completely untouched pending owner approval.
