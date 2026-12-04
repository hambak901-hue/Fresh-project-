-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 1)
-- Additive, Idempotent, 100% Procedure-Free Upgrade Migration
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- NON-NEGOTIABLE GUARANTEES:
--   1. Procedure-free SQL ONLY (no CREATE PROCEDURE / CREATE FUNCTION / triggers).
--   2. Zero destructive DROP/TRUNCATE on existing tables or production data.
--   3. Zero invented official NECO dates, fees, college names, or centre codes.
--   4. Registers NECO NCEE strictly under HAMBAK MANUAL (internal_manual /
--      hambak_manual) with is_active = 0 (safely inactive until go-live).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Examination Sessions Configuration (No invented dates or fees)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS neco_exam_sessions (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    session_code VARCHAR(32) NOT NULL UNIQUE,
    exam_year SMALLINT UNSIGNED NOT NULL,
    title VARCHAR(191) NOT NULL,
    age_cutoff_date DATE NULL,
    registration_opens_at DATETIME NULL,
    registration_closes_at DATETIME NULL,
    late_registration_closes_at DATETIME NULL,
    exam_date DATE NULL,
    official_neco_fee DECIMAL(15, 2) NULL DEFAULT NULL,
    individual_selling_price DECIMAL(15, 2) NULL DEFAULT NULL,
    bulk_selling_price_per_candidate DECIMAL(15, 2) NULL DEFAULT NULL,
    internal_fulfilment_cost_per_candidate DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    sla_hours INT UNSIGNED NOT NULL DEFAULT 48,
    status ENUM('draft', 'open', 'late_open', 'closed', 'archived') NOT NULL DEFAULT 'draft',
    metadata JSON NULL,
    created_by VARCHAR(36) NULL,
    updated_by VARCHAR(36) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_nes_year_status (exam_year, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 2. Federal Unity Colleges Configurable Catalogue (Empty until admin/owner loads verified list)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS neco_unity_colleges (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    college_code VARCHAR(40) NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    geopolitical_zone ENUM('NC', 'NE', 'NW', 'SE', 'SS', 'SW') NOT NULL,
    state VARCHAR(100) NOT NULL,
    gender_policy ENUM('coed', 'boys', 'girls') NOT NULL DEFAULT 'coed',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_nuc_zone_active (geopolitical_zone, is_active),
    INDEX idx_nuc_state (state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 3. Examination Centres Configurable Catalogue (Empty until admin/owner loads verified list)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS neco_exam_centres (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    session_id VARCHAR(36) NOT NULL,
    centre_code VARCHAR(50) NOT NULL,
    centre_name VARCHAR(255) NOT NULL,
    country VARCHAR(100) NOT NULL DEFAULT 'Nigeria',
    state VARCHAR(100) NOT NULL,
    lga VARCHAR(100) NOT NULL,
    max_capacity INT UNSIGNED NULL DEFAULT NULL,
    hambak_committed_count INT UNSIGNED NOT NULL DEFAULT 0,
    portal_status ENUM('open', 'nearly_full', 'full_locked', 'inactive') NOT NULL DEFAULT 'open',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_neco_session_centre (session_id, centre_code),
    CONSTRAINT fk_nec_session FOREIGN KEY (session_id) REFERENCES neco_exam_sessions(id) ON DELETE CASCADE,
    CONSTRAINT chk_nec_capacity CHECK (max_capacity IS NULL OR hambak_committed_count <= max_capacity),
    INDEX idx_nec_state_lga (session_id, state, lga, portal_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 4. School Profiles (Linked to existing users.id; preserves existing auth/roles)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS school_profiles (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL UNIQUE,
    school_name VARCHAR(255) NOT NULL,
    school_type ENUM('public_primary', 'private_primary', 'tutorial_centre', 'agent_partner') NOT NULL DEFAULT 'private_primary',
    registration_number VARCHAR(100) NULL,
    principal_name VARCHAR(191) NULL,
    contact_person VARCHAR(191) NOT NULL,
    phone_number VARCHAR(30) NOT NULL,
    email VARCHAR(191) NOT NULL,
    country VARCHAR(100) NOT NULL DEFAULT 'Nigeria',
    state VARCHAR(100) NOT NULL,
    lga VARCHAR(100) NOT NULL,
    address TEXT NOT NULL,
    verification_status ENUM('unverified', 'verified', 'suspended') NOT NULL DEFAULT 'unverified',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_sp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_sp_state_lga (state, lga),
    INDEX idx_sp_verif (verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 5. NECO Registration Batches (School bulk & grouped manual queue entity)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS neco_registration_batches (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    batch_reference VARCHAR(64) NOT NULL UNIQUE,
    user_id VARCHAR(36) NOT NULL,
    school_profile_id VARCHAR(36) NULL,
    session_id VARCHAR(36) NOT NULL,
    service_key VARCHAR(100) NOT NULL DEFAULT 'neco_ncee_bulk',
    registration_type ENUM('individual', 'school_bulk') NOT NULL DEFAULT 'school_bulk',
    batch_title VARCHAR(191) NULL,
    candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
    paid_candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
    completed_candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
    failed_or_cancelled_count INT UNSIGNED NOT NULL DEFAULT 0,
    total_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    total_portal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    total_internal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    total_refunded DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    fulfilment_mode VARCHAR(32) NOT NULL DEFAULT 'internal_manual',
    provider_id VARCHAR(50) NOT NULL DEFAULT 'hambak_manual',
    routing_snapshot JSON NULL,
    sla_due_at DATETIME NULL,
    payment_reference VARCHAR(120) NULL UNIQUE,
    fulfilment_reference VARCHAR(120) NULL,
    status ENUM('draft', 'pending', 'under_review', 'assigned', 'processing', 'query_required', 'completed', 'failed', 'rejected', 'refunded', 'cancelled') NOT NULL DEFAULT 'draft',
    claimed_by VARCHAR(36) NULL,
    claimed_at DATETIME NULL,
    assigned_by VARCHAR(36) NULL,
    assigned_to VARCHAR(36) NULL,
    assigned_staff_name VARCHAR(150) NULL,
    assigned_at DATETIME NULL,
    assignment_accepted_at DATETIME NULL,
    awaiting_admin_review TINYINT(1) NOT NULL DEFAULT 0,
    result_verification_status ENUM('none', 'pending_verification', 'verified', 'rejected') NOT NULL DEFAULT 'none',
    result_verified_by VARCHAR(36) NULL,
    result_verified_at DATETIME NULL,
    result_verification_notes TEXT NULL,
    completion_approved_by VARCHAR(36) NULL,
    completion_approved_at DATETIME NULL,
    clarification_deadline DATETIME NULL,
    requested_corrections TEXT NULL,
    admin_notes TEXT NULL,
    document_review_checklist JSON NULL,
    additional_info_history JSON NULL,
    submitted_at DATETIME NULL,
    completed_at DATETIME NULL,
    cancelled_at DATETIME NULL,
    cancelled_by VARCHAR(36) NULL,
    cancellation_reason TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_nrb_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_nrb_school FOREIGN KEY (school_profile_id) REFERENCES school_profiles(id) ON DELETE SET NULL,
    CONSTRAINT fk_nrb_session FOREIGN KEY (session_id) REFERENCES neco_exam_sessions(id),
    INDEX idx_nrb_user_status (user_id, status),
    INDEX idx_nrb_school (school_profile_id, status),
    INDEX idx_nrb_assigned (assigned_to, status),
    INDEX idx_nrb_manual_queue (fulfilment_mode, awaiting_admin_review, status),
    INDEX idx_nrb_session (session_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 6. NECO Independent Candidate Applications (Individual batch_id=NULL OR Batch linked)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS neco_candidates (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    application_reference VARCHAR(64) NOT NULL UNIQUE,
    batch_id VARCHAR(36) NULL,
    user_id VARCHAR(36) NOT NULL,
    school_profile_id VARCHAR(36) NULL,
    session_id VARCHAR(36) NOT NULL,
    service_key VARCHAR(100) NOT NULL DEFAULT 'neco_ncee_individual',
    registration_type ENUM('individual', 'school_bulk') NOT NULL DEFAULT 'individual',
    row_number INT UNSIGNED NOT NULL DEFAULT 1,
    surname VARCHAR(100) NOT NULL,
    first_name VARCHAR(100) NOT NULL,
    middle_name VARCHAR(100) NULL,
    gender ENUM('M', 'F') NOT NULL,
    date_of_birth DATE NOT NULL,
    nin_encrypted TEXT NULL,
    nin_last4 VARCHAR(4) NULL,
    nin_hash VARCHAR(64) NULL,
    state_of_origin VARCHAR(100) NOT NULL,
    lga_of_origin VARCHAR(100) NOT NULL,
    primary_school_name VARCHAR(255) NOT NULL,
    contact_address TEXT NOT NULL,
    guardian_name VARCHAR(191) NULL,
    guardian_phone VARCHAR(30) NULL,
    guardian_email VARCHAR(191) NULL,
    disability_status VARCHAR(80) NOT NULL DEFAULT 'None',
    exam_country VARCHAR(100) NOT NULL DEFAULT 'Nigeria',
    exam_state VARCHAR(100) NOT NULL DEFAULT '',
    exam_lga VARCHAR(100) NOT NULL DEFAULT '',
    exam_centre_id VARCHAR(36) NULL,
    choice_nc_college_id VARCHAR(36) NULL,
    choice_ne_college_id VARCHAR(36) NULL,
    choice_nw_college_id VARCHAR(36) NULL,
    choice_se_college_id VARCHAR(36) NULL,
    choice_ss_college_id VARCHAR(36) NULL,
    choice_sw_college_id VARCHAR(36) NULL,
    passport_document_ref VARCHAR(64) NULL,
    result_document_ref VARCHAR(64) NULL,
    payment_reference VARCHAR(120) NULL,
    fulfilment_reference VARCHAR(120) NULL,
    fulfilment_mode VARCHAR(32) NOT NULL DEFAULT 'internal_manual',
    provider_id VARCHAR(50) NOT NULL DEFAULT 'hambak_manual',
    routing_snapshot JSON NULL,
    validation_status ENUM('pending', 'valid', 'invalid', 'needs_passport') NOT NULL DEFAULT 'pending',
    validation_errors JSON NULL,
    payment_status ENUM('unpaid', 'paid', 'refunded') NOT NULL DEFAULT 'unpaid',
    unit_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    application_status ENUM('draft', 'pending', 'under_review', 'assigned', 'processing', 'query_required', 'photocard_uploaded', 'verified', 'completed', 'rejected', 'cancelled', 'refunded') NOT NULL DEFAULT 'draft',
    neco_exam_number VARCHAR(64) NULL,
    result_verification_status ENUM('none', 'pending_verification', 'verified', 'rejected') NOT NULL DEFAULT 'none',
    result_verified_by VARCHAR(36) NULL,
    result_verified_at DATETIME NULL,
    clarification_note TEXT NULL,
    refund_reference VARCHAR(120) NULL UNIQUE,
    refunded_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_nc_batch FOREIGN KEY (batch_id) REFERENCES neco_registration_batches(id) ON DELETE CASCADE,
    CONSTRAINT fk_nc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_nc_school FOREIGN KEY (school_profile_id) REFERENCES school_profiles(id) ON DELETE SET NULL,
    CONSTRAINT fk_nc_session FOREIGN KEY (session_id) REFERENCES neco_exam_sessions(id),
    CONSTRAINT fk_nc_centre FOREIGN KEY (exam_centre_id) REFERENCES neco_exam_centres(id) ON DELETE SET NULL,
    INDEX idx_nc_user_status (user_id, application_status),
    INDEX idx_nc_batch_status (batch_id, payment_status, application_status),
    INDEX idx_nc_session_nin (session_id, nin_hash),
    INDEX idx_nc_school (school_profile_id),
    INDEX idx_nc_centre (exam_centre_id),
    INDEX idx_nc_exam_num (neco_exam_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 7. Batch Payment Reconciliation & Candidate Payment Items (Foundation)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS neco_batch_payments (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    batch_id VARCHAR(36) NULL,
    user_id VARCHAR(36) NOT NULL,
    payment_reference VARCHAR(120) NOT NULL UNIQUE,
    idempotency_key VARCHAR(120) NULL,
    candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
    total_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    portal_cost_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    internal_cost_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    transaction_id VARCHAR(36) NULL,
    status ENUM('pending', 'successful', 'partially_refunded', 'refunded', 'failed') NOT NULL DEFAULT 'pending',
    paid_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_nbp_user_idemp (user_id, idempotency_key),
    CONSTRAINT fk_nbp_batch FOREIGN KEY (batch_id) REFERENCES neco_registration_batches(id) ON DELETE CASCADE,
    CONSTRAINT fk_nbp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_nbp_batch (batch_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS neco_batch_payment_items (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    payment_id VARCHAR(36) NOT NULL,
    batch_id VARCHAR(36) NULL,
    candidate_id VARCHAR(36) NOT NULL,
    unit_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    portal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    internal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    refund_status ENUM('none', 'refunded') NOT NULL DEFAULT 'none',
    refund_reference VARCHAR(120) NULL UNIQUE,
    refunded_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_nbpi_cand_payment (candidate_id, payment_id),
    CONSTRAINT fk_nbpi_payment FOREIGN KEY (payment_id) REFERENCES neco_batch_payments(id) ON DELETE CASCADE,
    CONSTRAINT fk_nbpi_batch FOREIGN KEY (batch_id) REFERENCES neco_registration_batches(id) ON DELETE CASCADE,
    CONSTRAINT fk_nbpi_cand FOREIGN KEY (candidate_id) REFERENCES neco_candidates(id) ON DELETE CASCADE,
    INDEX idx_nbpi_batch_refund (batch_id, refund_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 8. NECO Status Audit History
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS neco_status_history (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    batch_id VARCHAR(36) NULL,
    candidate_id VARCHAR(36) NULL,
    application_reference VARCHAR(64) NULL,
    previous_status VARCHAR(40) NULL,
    new_status VARCHAR(40) NOT NULL,
    actor_type ENUM('customer', 'admin', 'system') NOT NULL DEFAULT 'system',
    actor_id VARCHAR(36) NULL,
    remarks TEXT NULL,
    metadata JSON NULL,
    is_customer_visible TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_nsh_batch (batch_id, created_at),
    INDEX idx_nsh_cand (candidate_id, created_at),
    INDEX idx_nsh_ref (application_reference)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 9. Extend identity_result_documents.domain ENUM to support 'neco_ncee' (Dynamic)
-- ------------------------------------------------------------------------------
SET @tbl_ird := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents'
);
SET @ird_domain_col := (
    SELECT LOWER(COLUMN_TYPE)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'identity_result_documents'
      AND COLUMN_NAME = 'domain'
    LIMIT 1
);
SET @sql := IF(
    @tbl_ird > 0 AND @ird_domain_col IS NOT NULL AND @ird_domain_col NOT LIKE '%neco_ncee%',
    "ALTER TABLE identity_result_documents MODIFY COLUMN domain ENUM('modification', 'enrolment', 'verification', 'neco_ncee') NOT NULL",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 10. Register 'hambak_manual' provider if absent (without activating if missing)
--     & register 'education_exams' category + NECO NCEE manual SKUs (is_active = 0)
-- ------------------------------------------------------------------------------
SET @tbl_prov := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'providers'
);
SET @prov_type_col := (
    SELECT LOWER(COLUMN_TYPE)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'providers' AND COLUMN_NAME = 'provider_type'
    LIMIT 1
);
SET @sql := IF(
    @tbl_prov > 0 AND @prov_type_col IS NOT NULL AND @prov_type_col NOT LIKE '%internal%',
    "ALTER TABLE providers MODIFY COLUMN provider_type ENUM('identity', 'telecom', 'payment', 'internal') NOT NULL",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

INSERT INTO providers (id, name, provider_type, base_url, is_active, is_default, timeout_seconds, last_ping_status)
SELECT 'hambak_manual', 'HAMBAK Internal Fulfilment Desk', 'internal', 'internal://hambak-manual', 0, 0, 30, 'operational'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM providers WHERE id = 'hambak_manual');

INSERT INTO service_categories (id, code, name, description, icon, display_order, is_active)
SELECT 'cat_edu_exams', 'education_exams', 'Education & Examination Registrations', 'Manual registration services processed through official Nigerian examination portals.', 'GraduationCap', 8, 1
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM service_categories WHERE code = 'education_exams' OR id = 'cat_edu_exams');

SET @edu_cat_id := (SELECT id FROM service_categories WHERE code = 'education_exams' LIMIT 1);

-- Primary canonical NECO NCEE Registration SKU (inactive until official fees/dates configured & Phase 8 go-live)
INSERT INTO service_catalogue (
    id, category_id, service_key, name, description, provider_id, endpoint,
    wholesale_cost, selling_price, required_fields, processing_type, manual_label,
    estimated_turnaround, is_refundable, fulfilment_mode, internal_fulfilment_cost,
    sla_hours, internal_manual_eligible, provider_schema_verified, eligibility_notes,
    routing_initialized_at, is_active
)
SELECT
    'srv_neco_ncee_reg',
    @edu_cat_id,
    'NECO_NCEE_REGISTRATION',
    'NECO NCEE Registration (HAMBAK MANUAL)',
    'National Common Entrance Examination (NCEE) candidate registration processed manually via the official NECO portal.',
    'hambak_manual',
    'internal://hambak-manual/neco-ncee',
    0.00,
    0.00,
    '["session_id", "surname", "first_name", "gender", "date_of_birth", "state_of_origin", "lga_of_origin", "primary_school_name", "contact_address"]',
    'manual',
    'Manual Processing',
    'Configurable (Admin Managed)',
    1,
    'internal_manual',
    0.00,
    48,
    1,
    1,
    'Strictly manual-only fulfilment routed through HAMBAK_MANUAL and processed on official NECO portal.',
    NOW(),
    0
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM service_catalogue WHERE service_key = 'NECO_NCEE_REGISTRATION');

INSERT INTO service_catalogue (
    id, category_id, service_key, name, description, provider_id, endpoint,
    wholesale_cost, selling_price, required_fields, processing_type, manual_label,
    estimated_turnaround, is_refundable, fulfilment_mode, internal_fulfilment_cost,
    sla_hours, internal_manual_eligible, provider_schema_verified, eligibility_notes,
    routing_initialized_at, is_active
)
SELECT
    'srv_neco_ncee_ind',
    @edu_cat_id,
    'neco_ncee_individual',
    'NECO NCEE Individual Student Registration',
    'Individual candidate registration for NECO National Common Entrance Examination via HAMBAK MANUAL.',
    'hambak_manual',
    'internal://hambak-manual/neco-ncee-individual',
    0.00,
    0.00,
    '["session_id", "surname", "first_name", "gender", "date_of_birth", "state_of_origin", "lga_of_origin", "primary_school_name", "contact_address"]',
    'manual',
    'Manual Processing',
    'Configurable (Admin Managed)',
    1,
    'internal_manual',
    0.00,
    48,
    1,
    1,
    'Strictly manual-only individual NECO NCEE registration routed through HAMBAK_MANUAL.',
    NOW(),
    0
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM service_catalogue WHERE service_key = 'neco_ncee_individual');

INSERT INTO service_catalogue (
    id, category_id, service_key, name, description, provider_id, endpoint,
    wholesale_cost, selling_price, required_fields, processing_type, manual_label,
    estimated_turnaround, is_refundable, fulfilment_mode, internal_fulfilment_cost,
    sla_hours, internal_manual_eligible, provider_schema_verified, eligibility_notes,
    routing_initialized_at, is_active
)
SELECT
    'srv_neco_ncee_bulk',
    @edu_cat_id,
    'neco_ncee_bulk',
    'NECO NCEE School Bulk Registration',
    'School bulk multi-candidate registration for NECO National Common Entrance Examination via HAMBAK MANUAL.',
    'hambak_manual',
    'internal://hambak-manual/neco-ncee-bulk',
    0.00,
    0.00,
    '["session_id", "school_profile_id", "candidates"]',
    'manual',
    'Manual Processing',
    'Configurable (Admin Managed)',
    1,
    'internal_manual',
    0.00,
    48,
    1,
    1,
    'Strictly manual-only school bulk NECO NCEE registration routed through HAMBAK_MANUAL.',
    NOW(),
    0
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM service_catalogue WHERE service_key = 'neco_ncee_bulk');

-- Defensive: Ensure no accidental external provider mappings exist for NECO NCEE SKUs
DELETE FROM provider_service_mappings
WHERE service_key IN ('NECO_NCEE_REGISTRATION', 'neco_ncee_individual', 'neco_ncee_bulk');
