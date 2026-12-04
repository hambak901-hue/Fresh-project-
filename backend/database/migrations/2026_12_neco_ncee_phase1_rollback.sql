-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 1)
-- Safe, Procedure-Free Rollback Migration
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- SAFETY GUARD:
--   Aborts automatically if neco_batch_payments contains any live financial
--   payment records so immutable accounting history can never be destroyed.
--   Existing users, wallets, wallet_ledger, transactions, NIN/BVN/Enrolment/
--   Printing/Verification tables remain completely untouched.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 0. Guard Against Financial History Loss
-- ------------------------------------------------------------------------------
SET @tbl_nbp := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments'
);
SET @paid_cnt := 0;
SET @sql := IF(
    @tbl_nbp > 0,
    "SELECT COUNT(*) INTO @paid_cnt FROM neco_batch_payments WHERE status IN ('successful', 'partially_refunded', 'refunded')",
    'SELECT 0 INTO @paid_cnt'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

DROP TEMPORARY TABLE IF EXISTS _hambak_neco_p1_rb_guard;
CREATE TEMPORARY TABLE _hambak_neco_p1_rb_guard (
    ok TINYINT NOT NULL,
    CONSTRAINT NECO_Phase1_ROLLBACK_ABORTED_live_payments_exist CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_neco_p1_rb_guard (ok) SELECT 0 FROM DUAL WHERE @paid_cnt > 0;
DROP TEMPORARY TABLE IF EXISTS _hambak_neco_p1_rb_guard;

-- ------------------------------------------------------------------------------
-- 1. Drop Phase 1 NECO Tables in Reverse Dependency Order
-- ------------------------------------------------------------------------------
DROP TABLE IF EXISTS neco_status_history;
DROP TABLE IF EXISTS neco_batch_payment_items;
DROP TABLE IF EXISTS neco_batch_payments;
DROP TABLE IF EXISTS neco_candidates;
DROP TABLE IF EXISTS neco_registration_batches;
DROP TABLE IF EXISTS school_profiles;
DROP TABLE IF EXISTS neco_exam_centres;
DROP TABLE IF EXISTS neco_unity_colleges;
DROP TABLE IF EXISTS neco_exam_sessions;

-- ------------------------------------------------------------------------------
-- 2. Revert identity_result_documents.domain ENUM ONLY if zero neco_ncee rows exist
-- ------------------------------------------------------------------------------
SET @tbl_ird := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents'
);
SET @ird_neco_cnt := 0;
SET @sql := IF(
    @tbl_ird > 0,
    "SELECT COUNT(*) INTO @ird_neco_cnt FROM identity_result_documents WHERE domain = 'neco_ncee'",
    'SELECT 0 INTO @ird_neco_cnt'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ird_domain_col := (
    SELECT LOWER(COLUMN_TYPE)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'domain'
    LIMIT 1
);
SET @sql := IF(
    @tbl_ird > 0 AND @ird_neco_cnt = 0 AND @ird_domain_col IS NOT NULL AND @ird_domain_col LIKE '%neco_ncee%',
    "ALTER TABLE identity_result_documents MODIFY COLUMN domain ENUM('modification', 'enrolment', 'verification') NOT NULL",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 3. Remove NECO Catalogue SKUs & Empty 'education_exams' Category Safely
-- ------------------------------------------------------------------------------
DELETE FROM service_catalogue
WHERE service_key IN ('NECO_NCEE_REGISTRATION', 'neco_ncee_individual', 'neco_ncee_bulk');

DELETE FROM service_categories
WHERE code = 'education_exams'
  AND NOT EXISTS (SELECT 1 FROM service_catalogue WHERE category_id = service_categories.id);
