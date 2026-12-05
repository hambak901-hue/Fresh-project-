# Individual NECO NCEE Student Registration Specification

**Actors:** Verified Portal Users (`customer`, `student`, `agent` with verified email & transaction PIN set)  
**Target Workflow:** 1 Candidate → Validation → Passport Pre-Upload → PIN + Atomic Wallet Debit → HAMBAK MANUAL Queue → Official `ncee.neco.gov.ng` Entry → Maker-Checker Verification → Photo Card Release

---

## 1. Prerequisites & Pre-Flight Checks
1. **Authentication & KYC:** Standard HAMBAK session (`Auth::requireVerifiedEmail()`) and optional configurable minimum KYC level (`service_security_rules`).
2. **Session Availability:** Active `neco_exam_sessions` record where `NOW()` is between `registration_opens_at` and `registration_closes_at` (or `late_registration_closes_at`).
3. **Service Status:** `service_catalogue` (`service_key = 'neco_ncee_individual'`) must have `is_active = 1` and `fulfilment_mode = 'internal_manual'`.

---

## 2. Step-by-Step Customer Flow

### Step 1: Biodata & Eligibility Entry
Customer fills structured sections matching official NECO NCEE rules:
1. **Candidate Personal Details:**
   - Surname, First Name, Middle Name (optional if none; flagged if empty)
   - Gender (`Male` / `Female`)
   - Date of Birth — **Instant validation:** candidate age on `session.age_cutoff_date` (`YYYY-09-XX`) must be `>= 10`. Underage applicants are blocked with exact reason.
   - NIN (11 digits) — validated on format + checksum/duplicate check (`nin_hash` + `session_id` must not already exist in an active/completed submission). Stored encrypted (`nin_encrypted` + `nin_last4`).
   - Disability / Special Needs (`None` default, or official disability category).
2. **Origin & School Details:**
   - State of Origin & LGA of Origin
   - Primary School Name (Primary 6)
   - Residential / Contact Address + Parent/Guardian Phone & Email.
3. **Examination Centre Selection:**
   - Country (`Nigeria` or supported foreign centre) → Exam State → Exam LGA → Exam Centre.
   - Shows remaining capacity badge (`max_capacity - hambak_committed_count` out of `250`). Blocks centres where `portal_status = 'full_locked'` or remaining capacity `< 1`.
4. **Six (6) Federal Unity College Choices:**
   - UI enforces **6 separate zone pickers** (`North-Central`, `North-East`, `North-West`, `South-East`, `South-South`, `South-West`).
   - Server verifies all 6 foreign keys exist in `neco_unity_colleges`, `is_active = 1`, and each `choice_*_college_id` belongs strictly to its matching `geopolitical_zone`.

### Step 2: Passport Photograph Upload *(Implemented in Phase 2)*
- Customer uploads candidate passport via `POST /api/neco/passport/upload` (alias `POST /api/neco/upload-passport`) and previews securely via `GET /api/neco/passport/:id` before final submission.
- **Rules Checked Before Acceptance:**
  - Extension & MIME: `jpg`, `jpeg`, or `png` only (`finfo` + `getimagesize`/GD verification).
  - File size: `< 1 MB` (`<= 1,024,000` bytes, enforced strictly per NECO portal rule).
  - Dimensions: Minimum `150x150` px, maximum `2500x2500` px; portrait/square aspect guidance.
  - Background Advisory: Explicit confirmation checkbox/advisory for **plain white background, unblurred, both ears visible, no glasses/headwear obstruction** (advisory guidance so valid portraits are never falsely rejected).
- Stored in `PRIVATE_STORAGE_ROOT/neco_uploads/...` and registered in `uploaded_documents` (`document_type = 'neco_passport'`).

### Step 3: Phase 2 Unpaid Confirmation vs. Phase 3 Wallet Payment
- **Phase 2 Scope (Verified):** Customers save/resume drafts (`mode: 'partial_draft'`, `PUT /api/neco/applications/:id`) and submit confirmed unpaid individual applications (`mode: 'submit'` or `POST /api/neco/applications/:id/submit`) with explicit declaration acceptance, deterministic `idempotency_key`, configurable service-price display, and `24 hours` HAMBAK MANUAL disclosure (`application_status = 'pending'`, `payment_status = 'unpaid'`, zero wallet debit).
- **Phase 3 Target (Deferred Pending Owner Approval):** Review, Consent, Transaction PIN (`TransactionPinModal`) & Atomic Wallet Debit:
  - Requires `PinSecurityService` PIN verification + deterministic `idempotency_key` (`useIdempotentOperation`).
  - Server executes single MySQL transaction:
    1. Replay check on `(user_id, idempotency_key)`
    2. Re-validate all candidate fields, 6-zone colleges, and `<1MB` passport file existence on disk
    3. Lock `neco_exam_centres` row (`FOR UPDATE`), verify `hambak_committed_count + 1 <= max_capacity` and `portal_status <> 'full_locked'`, increment `hambak_committed_count`
    4. Lock `wallets` row (`FOR UPDATE`), verify balance, execute `WalletService::debit()`
    5. Create/update `neco_registration_batches`, `neco_candidates` (`payment_status = 'paid'`), `neco_batch_payments`, `neco_batch_payment_items`, and `neco_status_history`
    6. Link `uploaded_documents` (`application_domain = 'neco_ncee'`) and dispatch `CustomerNotificationDispatcher` (`neco_batch_submitted`) + `FootprintService`.

---

## 3. Post-Submission Customer Actions
1. **Track Progress:** Customer sees canonical status (`Pending Assignment` → `Under Review` → `Processing` → `Action Required` / `Completed` / `Rejected` / `Cancelled & Refunded`).
2. **Clarification Handling (`query_required`):** If NECO staff flags a blurred passport, centre filled on `ncee.neco.gov.ng`, or invalid LGA/NIN, customer receives notification with staff instructions and can upload a corrected passport or update flagged fields via `POST /api/neco/batches/:id/submit-info`.
3. **Self-Cancellation:** Strictly permitted ONLY while `batch.status === 'pending'` AND `claimed_by IS NULL` AND `assigned_to IS NULL`. Reverts centre commitment (`-1`) and credits wallet via `RefundGuardService` + `WalletService::attemptConfirmedRefund()`.
4. **Photo Card Delivery:** Once staff uploads the NECO Photo Card, an independent reviewer verifies it, and senior staff approves completion, `release_status` becomes `'released'` and the customer downloads their PDF/Image Photo Card via `GET /api/neco/candidates/:candId/photocard`.
