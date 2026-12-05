-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 3)
-- School Bulk Registration, Excel Import & Multi-Passport Matching Extensions
-- Additive, Idempotent, 100% Procedure-Free Upgrade Migration
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
-- ==============================================================================

-- 1. serial_no on neco_candidates (school/Excel serial reference for auto-matching)
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'serial_no'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN serial_no VARCHAR(40) NULL AFTER `row_number`",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. passport_filename on neco_candidates (expected passport basename from Excel import / school sheet)
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'passport_filename'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN passport_filename VARCHAR(255) NULL AFTER passport_document_ref",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. passport_sha256 on neco_candidates (SHA-256 digest of linked passport for duplicate detection)
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'passport_sha256'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN passport_sha256 VARCHAR(64) NULL AFTER passport_filename",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Index for batch + passport_filename auto-matching
SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'idx_nc_batch_pfile'
);
SET @sql := IF(
    @has_idx = 0,
    "ALTER TABLE neco_candidates ADD INDEX idx_nc_batch_pfile (batch_id, passport_filename)",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. Index for batch + passport_sha256 duplicate photo detection
SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'idx_nc_batch_psha'
);
SET @sql := IF(
    @has_idx = 0,
    "ALTER TABLE neco_candidates ADD INDEX idx_nc_batch_psha (batch_id, passport_sha256)",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
