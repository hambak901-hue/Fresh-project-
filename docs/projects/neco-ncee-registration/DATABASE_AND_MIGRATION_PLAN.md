# Database Architecture & Migration Plan — NECO NCEE Project

**Target Engine:** MySQL 8.0+ / MariaDB 10.11+ (`InnoDB`, `utf8mb4_unicode_ci`)  
**Hosting Constraint:** cPanel Shared Hosting — **100% Procedure-Free SQL** (no `CREATE PROCEDURE`, no `CREATE FUNCTION`, no `DEFINER` triggers). All conditional schema checks must use `@var := (SELECT ... FROM INFORMATION_SCHEMA.*)` + `PREPARE / EXECUTE / DEALLOCATE PREPARE`.

---

## 1. Why NECO NCEE Requires Dedicated Relational Tables (Audit Conclusion)
Existing tables (`modification_requests`, `enrolment_orders`, `verification_records`) model a **1:1 order-to-person** entity (`1 applicant`, `1 result_document_id`, `identity_type ENUM('NIN','BVN','ADDITIONAL')`). NECO NCEE requires:
1. **1-to-Many Batch Architecture:** One school registration batch contains `1..500` candidates, each with independent eligibility validation, NIN/biodata, 6 geopolitical Unity College picks, own `<1MB` Passport upload, own NECO Examination Number, own Photo Card (`identity_result_documents`), and own status.
2. **Partial / Selected-Candidate Payment & Partial Refund:** A school may upload 120 candidates, fix validation errors on 10, pay for 110 valid candidates today (`neco_batch_payments` + `neco_batch_payment_items`), pay the remaining 10 later, or get a refund for 2 failed/ineligible candidates without cancelling the other 108.
3. **250-Candidate Examination Centre Cap Control:** Requires relational `neco_exam_centres` capacity counters locked under `SELECT ... FOR UPDATE` at payment time.
4. **Clean Integration Without Mutating Legacy Tables:** `modification_requests`, `enrolment_orders`, and `verification_records` remain completely untouched.

---

## 2. Additive Schema Design (Phase 1 Migration — Implemented)

**Implemented Migration Files:**
- Upgrade: `/backend/database/migrations/2026_12_neco_ncee_phase1_upgrade.sql`
- Rollback: `/backend/database/migrations/2026_12_neco_ncee_phase1_rollback.sql`
- Runtime Schema Sync: `SchemaSync::syncNecoNceePhase1Schema()` in `/backend/core/SchemaSync.php`

### 2.1 Reference & Pricing Tables (Zero Invented Official Data)
1. **`neco_exam_sessions`**
   - `id VARCHAR(36) PRIMARY KEY`, `session_code VARCHAR(32) NOT NULL UNIQUE`, `exam_year SMALLINT UNSIGNED NOT NULL`, `title VARCHAR(191) NOT NULL`
   - `age_cutoff_date DATE NULL`, `registration_opens_at DATETIME NULL`, `registration_closes_at DATETIME NULL`, `late_registration_closes_at DATETIME NULL`, `exam_date DATE NULL`
   - `official_neco_fee DECIMAL(15, 2) NULL DEFAULT NULL` *(nullable until admin configures verified official fee)*
   - `individual_selling_price DECIMAL(15, 2) NULL DEFAULT NULL`, `bulk_selling_price_per_candidate DECIMAL(15, 2) NULL DEFAULT NULL`
   - `internal_fulfilment_cost_per_candidate DECIMAL(15, 2) NOT NULL DEFAULT 0.00`, `sla_hours INT UNSIGNED NOT NULL DEFAULT 48`
   - `status ENUM('draft', 'open', 'late_open', 'closed', 'archived') NOT NULL DEFAULT 'draft'`, `metadata JSON NULL`, `created_by`, `updated_by`, `created_at`, `updated_at`

2. **`neco_unity_colleges`**
   - `id VARCHAR(36) PRIMARY KEY`, `college_code VARCHAR(40) NULL UNIQUE`, `name VARCHAR(255) NOT NULL`
   - `geopolitical_zone ENUM('NC', 'NE', 'NW', 'SE', 'SS', 'SW') NOT NULL`, `state VARCHAR(100) NOT NULL`, `gender_policy ENUM('coed', 'boys', 'girls') NOT NULL DEFAULT 'coed'`, `is_active TINYINT(1) NOT NULL DEFAULT 1`
   - Empty until admin/owner loads verified Unity College directory.

3. **`neco_exam_centres`**
   - `id VARCHAR(36) PRIMARY KEY`, `session_id VARCHAR(36) NOT NULL`, `centre_code VARCHAR(50) NOT NULL`, `centre_name VARCHAR(255) NOT NULL`
   - `country VARCHAR(100) NOT NULL DEFAULT 'Nigeria'`, `state VARCHAR(100) NOT NULL`, `lga VARCHAR(100) NOT NULL`
   - `max_capacity INT UNSIGNED NULL DEFAULT NULL`, `hambak_committed_count INT UNSIGNED NOT NULL DEFAULT 0`
   - `portal_status ENUM('open', 'nearly_full', 'full_locked', 'inactive') NOT NULL DEFAULT 'open'`, `is_active TINYINT(1) NOT NULL DEFAULT 1`
   - `UNIQUE KEY uniq_neco_session_centre (session_id, centre_code)`, `CONSTRAINT fk_nec_session`, `CONSTRAINT chk_nec_capacity CHECK (max_capacity IS NULL OR hambak_committed_count <= max_capacity)`

### 2.2 School Profile & Batch Tables
4. **`school_profiles`**
   - `id VARCHAR(36) PRIMARY KEY`, `user_id VARCHAR(36) NOT NULL UNIQUE` (`FK -> users(id) ON DELETE CASCADE`)
   - `school_name`, `school_type ENUM('public_primary', 'private_primary', 'tutorial_centre', 'agent_partner')`, `registration_number`, `principal_name`, `contact_person`, `phone_number`, `email`, `country`, `state`, `lga`, `address`, `verification_status ENUM('unverified', 'verified', 'suspended')`, `created_at`, `updated_at`

5. **`neco_registration_batches`** *(Mapped into `HambakManualController` for domain `'neco_ncee'`)*
   - `id VARCHAR(36) PRIMARY KEY`, `batch_reference VARCHAR(64) NOT NULL UNIQUE` (e.g., `NCEE-BLK-YYYY-XXXXXXXX`)
   - `user_id`, `school_profile_id NULL`, `session_id`, `service_key`, `registration_type ENUM('individual', 'school_bulk')`, `batch_title`
   - Counts & financials: `candidate_count`, `paid_candidate_count`, `completed_candidate_count`, `failed_or_cancelled_count`, `total_amount`, `total_portal_cost`, `total_internal_cost`, `total_refunded`
   - Routing & queue parity: `fulfilment_mode ('internal_manual')`, `provider_id ('hambak_manual')`, `routing_snapshot JSON`, `sla_due_at`, `payment_reference UNIQUE`, `fulfilment_reference`, `status ('draft'...'cancelled')`, `claimed_*`, `assigned_*`, `awaiting_admin_review`, `result_verification_*`, `completion_approved_*`, `clarification_deadline`, `requested_corrections`, `admin_notes`, `document_review_checklist`, `additional_info_history`, `submitted_at`, `completed_at`, `cancelled_*`

6. **`neco_candidates`** *(Supports independent individual records `batch_id = NULL` AND school bulk rows `batch_id = batches.id`)*
   - `id VARCHAR(36) PRIMARY KEY`, `application_reference VARCHAR(64) NOT NULL UNIQUE`
   - `batch_id NULL`, `user_id NOT NULL`, `school_profile_id NULL`, `session_id NOT NULL`, `service_key`, `registration_type ENUM('individual', 'school_bulk')`, `row_number`
   - Candidate biodata & AES-256-CBC protected NIN (`nin_encrypted`, `nin_last4`, `nin_hash`), guardian fields, `disability_status`, exam location (`exam_country`, `exam_state`, `exam_lga`, `exam_centre_id`), 6 zone-locked college foreign columns (`choice_nc_college_id`..`choice_sw_college_id`), `passport_document_ref`, `result_document_ref`, `payment_reference`, `fulfilment_reference`, `fulfilment_mode ('internal_manual')`, `provider_id ('hambak_manual')`, `routing_snapshot`, `validation_status`, `validation_errors`, `payment_status`, `unit_price`, `application_status`, `neco_exam_number`, `result_verification_*`, `clarification_note`, `refund_reference UNIQUE`, `refunded_at`

7. **`neco_batch_payments` & `neco_batch_payment_items`**
   - Foundation schema created in Phase 1 (`id`, `batch_id`, `user_id`, `payment_reference UNIQUE`, `idempotency_key`, `UNIQUE KEY uniq_nbp_user_idemp`, `neco_batch_payment_items` per-candidate linkage & refund tracking). Checkout/debit endpoints deferred to later phase.

8. **`neco_status_history`**
   - `id`, `batch_id`, `candidate_id`, `application_reference`, `previous_status`, `new_status`, `actor_type ENUM('customer','admin','system')`, `actor_id`, `remarks`, `metadata JSON`, `is_customer_visible TINYINT(1) DEFAULT 1`, `created_at`

---

## 3. Existing Table Extensions (Idempotent & Non-Destructive)
1. **`identity_result_documents.domain`:** Extended dynamically (`INFORMATION_SCHEMA.COLUMNS`) to `ENUM('modification', 'enrolment', 'verification', 'neco_ncee')`.
2. **`providers` & `service_categories` & `service_catalogue`:** Ensures `providers.provider_type` supports `'internal'` + `hambak_manual` row, creates `education_exams` category, and registers `NECO_NCEE_REGISTRATION`, `neco_ncee_individual`, and `neco_ncee_bulk` with `fulfilment_mode = 'internal_manual'`, `provider_id = 'hambak_manual'`, `internal_manual_eligible = 1`, `is_active = 0`, and `0.00` uninvented default prices; deletes any accidental `provider_service_mappings` for NECO keys.

---

## 4. Phase 3 School Bulk Additive Migration *(Implemented in `/app/applet`)*
- **Upgrade:** `/backend/database/migrations/2026_12_neco_ncee_phase3_upgrade.sql`
- **Rollback:** `/backend/database/migrations/2026_12_neco_ncee_phase3_rollback.sql`
- **Runtime Schema Sync:** `SchemaSync::syncNecoNceePhase3Schema()` in `/backend/core/SchemaSync.php`
- **Additive Columns & Indexes on `neco_candidates` (100% Procedure-Free `INFORMATION_SCHEMA` `PREPARE/EXECUTE`):**
  - `serial_no VARCHAR(40) NULL AFTER `row_number``
  - `passport_filename VARCHAR(255) NULL AFTER passport_document_ref`
  - `passport_sha256 VARCHAR(64) NULL AFTER passport_filename`
  - `idx_nc_batch_pfile (batch_id, passport_filename)`
  - `idx_nc_batch_psha (batch_id, passport_sha256)`

---

## 5. Rollback Guarantees
- `/backend/database/migrations/2026_12_neco_ncee_phase1_rollback.sql` is 100% procedure-free and guards financial integrity by aborting (`SIGNAL SQLSTATE '45000'`) if `neco_batch_payments` contains `successful`, `partially_refunded`, or `refunded` rows.
- `/backend/database/migrations/2026_12_neco_ncee_phase3_rollback.sql` is 100% procedure-free and aborts via `CHECK (ok = 1)` guard if `neco_candidates` has any paid `school_bulk` rows before dropping `idx_nc_batch_psha`, `idx_nc_batch_pfile`, `passport_sha256`, `passport_filename`, and `serial_no`.
- Drops the 9 Phase 1 tables in reverse foreign-key order only on full Phase 1 teardown, shrinks `identity_result_documents.domain` ENUM back only when zero `'neco_ncee'` rows exist, and removes NECO catalog SKUs + empty `education_exams` category.
- Existing `users`, `wallets`, `wallet_ledger`, `transactions`, `modification_requests`, `enrolment_orders`, `verification_records`, and Phase 6B document rows are untouched.
