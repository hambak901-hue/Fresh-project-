-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 2)
-- Individual Customer Registration Schema Extensions
-- Additive, Idempotent, 100% Procedure-Free Upgrade Migration
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
-- ==============================================================================

-- 1. exam_neighbourhood on neco_candidates
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'exam_neighbourhood'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN exam_neighbourhood VARCHAR(150) NOT NULL DEFAULT '' AFTER exam_lga",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. residence_state on neco_candidates
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'residence_state'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN residence_state VARCHAR(100) NOT NULL DEFAULT '' AFTER lga_of_origin",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. residence_lga on neco_candidates
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'residence_lga'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN residence_lga VARCHAR(100) NOT NULL DEFAULT '' AFTER residence_state",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. declaration_accepted on neco_candidates
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'declaration_accepted'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN declaration_accepted TINYINT(1) NOT NULL DEFAULT 0 AFTER passport_document_ref",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. declaration_accepted_at on neco_candidates
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'declaration_accepted_at'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN declaration_accepted_at DATETIME NULL AFTER declaration_accepted",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6. idempotency_key on neco_candidates
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'idempotency_key'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN idempotency_key VARCHAR(120) NULL AFTER application_reference",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 7. submitted_at on neco_candidates
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'submitted_at'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN submitted_at DATETIME NULL AFTER application_status",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 8. Make primary_school_name and contact_address default-safe for Section B submission without breaking existing records
SET @sql := "ALTER TABLE neco_candidates MODIFY COLUMN primary_school_name VARCHAR(255) NOT NULL DEFAULT '', MODIFY COLUMN contact_address TEXT NULL";
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 9. Unique idempotency index per customer (user_id, idempotency_key)
SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'uniq_nc_user_idemp'
);
SET @sql := IF(
    @has_idx = 0,
    "ALTER TABLE neco_candidates ADD UNIQUE KEY uniq_nc_user_idemp (user_id, idempotency_key)",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
