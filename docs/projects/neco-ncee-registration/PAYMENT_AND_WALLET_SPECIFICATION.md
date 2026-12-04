# Payment, Wallet Integrity, Pricing & Refund Specification — NECO NCEE

**Authoritative Services Reused:** `WalletService`, `RefundGuardService`, `PinSecurityService`, `ManualCostAndAuditService`, `FulfilmentRouterService`, `StatusNormalizationService`

---

## 1. Pricing & Financial Separation (No Hardcoded Selling Prices)
1. **External Official Portal Cost (`official_neco_fee`):**
   - Verified NECO Remita TSA quota fee is **₦5,940.00 per candidate** (`neco_exam_sessions.official_neco_fee`, editable if NECO officially revises fees in future years).
   - Tracked per paid candidate as `portal_cost` on `neco_batch_payment_items` and summed on `neco_registration_batches.total_portal_cost`.
   - **Never treated as HAMBAK revenue** and never exposed as an editable customer field.
2. **Customer Retail Price (Admin Configurable):**
   - Configured in `neco_exam_sessions` (`individual_selling_price` and `bulk_selling_price_per_candidate`) synchronized with `service_catalogue` (`neco_ncee_individual`, `neco_ncee_bulk`).
   - Supports tiered bulk discounts if desired in future without schema rewrites (`service_manual_cost_tiers` or session bulk pricing).
3. **Internal Fulfilment Cost (`internal_fulfilment_cost`):**
   - Configurable operator handling cost per candidate stored on `service_catalogue` / `neco_exam_sessions` (`ManualCostAndAuditService`), snapshotted immutably at payment time.
4. **Net Profit Equation Per Paid Candidate:**
   `net_profit = unit_price_charged - portal_cost (₦5,940) - internal_fulfilment_cost - refunded_amount`.

---

## 2. Wallet Payment Flow (Individual & Selected-Candidate Bulk)

### 2.1 Pre-Conditions Enforced Server-Side
- Verified user session (`Auth::requireVerifiedEmail()`) + Transaction PIN (`PinSecurityService::requireValidPin()`).
- Wallet status must be `'active'` (not `'frozen'` or `'closed'`).
- Valid non-empty `idempotency_key` (`unique (user_id, idempotency_key)` on `neco_batch_payments` and `transactions`).
- All selected `candidate_ids` must belong to the authenticated user's draft batch, have `payment_status = 'unpaid'`, and pass `NecoValidationService::validateForPayment()` (valid biodata, 6 unique geopolitical colleges, valid `<1MB` passport existing in `PRIVATE_STORAGE_ROOT`, valid open exam centre).

### 2.2 Single Atomic SQL Transaction Sequence
1. **Idempotency Replay Guard:** Check `neco_batch_payments WHERE user_id = ? AND idempotency_key = ?`. If found, immediately return the existing committed payment receipt (HTTP 200 idempotent replay) without re-debiting.
2. **Server Price Calculation:** Compute `expected_total = count(selected_candidates) * resolved_unit_price`. Ignore any client-sent totals.
3. **Centre Capacity Locking (`250` Cap):** Collect distinct `centre_id` counts needed (`$needed[$centreId]`). Sort `$centreId` keys lexicographically (deadlock prevention!) and execute `SELECT id, max_capacity, hambak_committed_count, portal_status FROM neco_exam_centres WHERE id IN (...) FOR UPDATE`.
   - Abort with clean HTTP `409 Conflict` if any centre is `full_locked` or `hambak_committed_count + needed > max_capacity`.
4. **Wallet Row Locking & Debit (`WalletService`):**
   - Execute `SELECT * FROM wallets WHERE user_id = ? FOR UPDATE`.
   - Verify `balance >= expected_total`. If insufficient, rollback immediately with clear shortfall amount (`current_balance`, `required_total`, `shortfall`) prompting Paystack/DVA wallet top-up.
   - Execute `WalletService::debit()` generating:
     - Updated `wallets.balance` (`balance - expected_total`) & `ledger_version + 1`
     - Synchronized `users.wallet_balance`
     - Immutable `wallet_ledger` `DEBIT` row (`category = 'neco_ncee_registration'`, `reference = 'NECO-' . ...`)
     - `transactions` row (`status = 'successful'`, `idempotency_key`)
5. **Commit Paid Batch & Increment Centre Slots:**
   - Increment `neco_exam_centres.hambak_committed_count` per locked centre.
   - If partial selection from a draft batch, create new committed `neco_registration_batches` (`status = 'pending'`) and reassign selected `neco_candidates` rows (`payment_status = 'paid'`, `fulfilment_status = 'pending'`, `unit_price = resolved_unit_price`); if all candidates selected, promote the batch in-place.
   - Insert `neco_batch_payments` + N `neco_batch_payment_items`.
   - Write `neco_status_history` & `activity_footprints`.
6. **Commit & Dispatch Post-Commit Notification:** Send receipt notification (`event_key = "neco_paid_{$batchId}"`).

---

## 3. Cancellation, Rejection & Partial Refund Rules

| Scenario | Who Can Trigger | Allowed State | Financial Effect |
|---|---|---|---|
| **Customer Self-Cancel (Whole Batch or Single Candidate)** | Batch Owner | `status = 'pending'` AND `claimed_by IS NULL` AND `assigned_to IS NULL` | Releases centre slot (`-1`), marks candidate/batch `cancelled` + `refunded`, credits `unit_price` via `RefundGuardService` + `WalletService::attemptConfirmedRefund()`. |
| **Customer Cancel Attempt After Claim/Processing** | Batch Owner | Any claimed/processing/completed status | **Denied (HTTP 409)** — must open support request or await operator review. |
| **Staff Reject / Cancel Single Paid Candidate** | Staff with `manual_fulfilment.reject` / `.cancel` | Candidate not yet `completed` on NECO portal (or unresolvable query) | Releases centre slot (`-1` if not yet submitted on NECO portal), sets candidate `rejected`/`cancelled` + `payment_status = 'refunded'`, credits `unit_price` atomically with `REFUND_{payment_ref}_{cand_seq}`. |
| **Staff Reject / Cancel Entire Paid Batch** | Staff with `manual_fulfilment.reject` / `.cancel` | Batch not `completed` | Iterates all un-refunded, uncompleted `neco_batch_payment_items` inside single `FOR UPDATE` transaction and refunds exact unpaid-back sum via `RefundGuardService` (never double-refunds already refunded items!). |
| **Post-Quota NECO Portal Failure** | Senior Manager / Admin | Already paid on Remita TSA (`neco_quota_reference` present) | Requires explicit admin flag (`refund_customer = true/false`, `portal_quota_consumed = true`) so accounting distinguishes customer refund vs quota forfeiture/reuse. |

### 3.1 Double-Refund Prevention
- `neco_batch_payment_items.refund_status` (`none` | `refunded`) + `neco_candidates.refund_reference UNIQUE` + `RefundGuardService` prefix scan (`REFUND_`, `MREF_`, `REV_`) guarantees **zero candidate can ever be refunded twice**, even across concurrent requests or partial-then-full batch cancellations.
