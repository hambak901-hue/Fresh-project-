# Security, Privacy & Testing Plan — NECO NCEE Registration

**Audit Baseline:** Aligned with enterprise production PHP/MySQL security controls, Phase 6F security audit standards, and Phase 7 financial & bulk performance verification (`scripts/tests/test_neco_phase7_audit.py`).

---

## 1. Threat Model & Mandatory Controls

| Threat Vector | Mitigation Design | Verification Test |
|---|---|---|
| **IDOR on Drafts, Batches, Candidates, Passports, Photo Cards** | Every `/api/neco/*` handler derives actor from verified JWT (`Auth::authenticate()`), scopes queries by `WHERE user_id = :authUserId`, never trusts body `user_id`. | User B attempts `GET/PUT/DELETE/PAY` on User A's batch, candidate, or photocard → must fail HTTP 403/404. |
| **Early Download of Unverified / Locked Photo Cards** | Customer photocard & ZIP endpoints enforce `release_status = 'released'` + `verification_status = 'verified'` + live disk SHA-256 match. | Customer attempts `GET /api/neco/candidates/:id/photocard` while `pending_verification` → must fail HTTP 403/409. |
| **Maker-Checker Bypass on Photo Card Approval** | Uploader cannot verify own upload; uploader/verifier cannot grant senior approval (`unless role === 'superadmin'`). | Staff A uploads + calls `/verify-result` or `/approve-completion` → must fail HTTP 403. |
| **Malicious Passport Upload (Webshell, `<svg>` XSS, Polyglot)** | Block double extensions, strip filename (`UUID` stored name), verify `finfo` + GD `imagecreatefromstring()`, scan bytes for `<svg`/`<?php`/`<script`, enforce `< 1 MB`. | Upload `shell.php.jpg`, `xss.svg` renamed `.png`, 1.4MB JPG → all rejected cleanly with HTTP 422. |
| **Malicious Excel Bulk Upload (XXE, Zip Bomb, Formula Injection)** | Pure-PHP `ZipArchive` + `SimpleXML` enforces central-directory & post-decompression `strlen()` byte limit (`<=25 MB`) & ratio (`<=50:1`), 2 MB metadata cap, `5,000` raw `<row>` node limit; rejects `<!DOCTYPE`/`<!ENTITY`; `LIBXML_NONET`; blocks `vbaProject.bin`/`.bin`; strips/rejects `=`, `+`, `-`, `@` formulas; exports via `csvSafeCell()`. | Upload XXE `.xlsx`, spoofed-header zip-bomb `.xlsx`, macro workbook, and `=CMD|' /C calc'!A0` CSV cell → safely blocked/neutralized. |
| **Centre Overbooking Race Condition (`250` Cap)** | Sort `centre_id` locks lexicographically and acquire `SELECT ... FOR UPDATE` on `neco_exam_centres` inside payment transaction + DB `CHECK (hambak_committed_count <= max_capacity)`. | Two concurrent school batches requesting 10 slots each when 12 remain → first succeeds, second cleanly rolls back with HTTP 409 and zero wallet debit. |
| **Duplicate Payment / Double Click / Double Refund / PIN Bypass** | Client `useIdempotentOperation`, DB `UNIQUE (user_id, idempotency_key)`, `operation_fingerprint`, `SELECT ... FOR UPDATE` wallet lock, compulsory `PinSecurityService` categories (`neco_ncee_registration`, `neco_ncee_individual`, `neco_ncee_bulk`), fail-closed `transactional_write` rate limits on `/pay` & `/cancel`, and `RefundGuardService` (`neco_batch_payment_items.refund_status`). | Replay same payment request 5x concurrently → single wallet debit; repeat partial/full refund → blocked cleanly; stale DB `0` rule cannot bypass PIN. |
| **Child Data & NIN Exposure** | NECO candidates are minors (Primary 6, ~10+ years old). Store `nin_encrypted` + `nin_hash`, return masked `*******8901` in listings/CSV/audit logs, restrict passport access strictly to owner + assigned/authorized manual staff, zero public storage URLs. | Inspect `audit_logs`, `activity_footprints`, customer reports, and network JSON responses → zero unmasked NIN leakage in logs. |

---

## 2. Comprehensive Testing Checklist (Required Before Phase 8 Go-Live)

### 2.1 Functional & Lifecycle Tests (Staging PHP 8.1+ & MySQL/MariaDB)
1. **Individual End-to-End (16 Steps):** Register/verify individual user → upload `<1MB` passport → test age `<10` Sept rejection → test duplicate geopolitical zone rejection → pay with PIN → verify queue entry → operator claim → review checklist → raise clarification (`query_required`) → customer submits updated passport → operator resumes `processing` → uploads Photo Card (`neco_exam_number`) → Reviewer B verifies → Manager approves completion → customer receives deduplicated notification & downloads Photo Card.
2. **School Bulk End-to-End:** Create `school_profiles` → download `.xlsx` template → upload 50-row Excel (with 5 intentional errors) → inspect error report → edit 5 rows inline → chunk-upload 50 passports (3 batches) → auto-match + manual match remaining → select **40 of 50** valid candidates → checkout via Wallet + PIN → confirm committed batch of 40 enters manual queue while 10 remain cleanly in draft → fulfil, upload bulk Photo Cards, verify, approve → download bulk `.zip` + printable School Report.
3. **Cancellation & Partial Refund Tests:**
   - Customer self-cancels unclaimed `pending` individual order → full refund + `-1` centre slot.
   - Customer attempts self-cancel after `claimed_by` set → blocked (HTTP 409).
   - Staff rejects 2 failed candidates inside a 40-candidate batch → exact `2 × unit_price` refunded while 38 complete normally.

### 2.2 Financial & Non-Functional Load Tests
- Run `wallet_ledger` reconciliation after full test suite: verify `SUM(CREDIT) - SUM(DEBIT) == wallets.balance` for all test accounts and zero duplicate `idempotency_key` / `refund_reference`.
- Upload & process **500-candidate** Excel + **500-passport** chunked batch under standard cPanel PHP timeouts (`max_execution_time <= 30s`, `memory_limit = 128M/256M`) to verify zero timeout/OOM failures.
