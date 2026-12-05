-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 5)
-- Admin Manual Processing & Fulfilment — Additive, Procedure-Free Upgrade
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- NON-NEGOTIABLE GUARANTEES:
--   1. Procedure-free SQL ONLY (no CREATE PROCEDURE / CREATE FUNCTION / triggers).
--   2. Zero destructive DROP/TRUNCATE on existing tables or production data.
--   3. Idempotent via INFORMATION_SCHEMA + PREPARE/EXECUTE.
-- ==============================================================================

-- 1. neco_registration_batches: Remita RRR & NECO portal quota tracking
SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_registration_batches ADD COLUMN remita_rrr VARCHAR(120) NULL AFTER fulfilment_reference',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_registration_batches' AND COLUMN_NAME = 'remita_rrr'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_registration_batches ADD COLUMN neco_quota_reference VARCHAR(120) NULL AFTER remita_rrr',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_registration_batches' AND COLUMN_NAME = 'neco_quota_reference'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_registration_batches ADD COLUMN quota_slots_purchased INT UNSIGNED NULL DEFAULT NULL AFTER neco_quota_reference',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_registration_batches' AND COLUMN_NAME = 'quota_slots_purchased'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_registration_batches ADD INDEX idx_nrb_remita_rrr (remita_rrr)',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_registration_batches' AND INDEX_NAME = 'idx_nrb_remita_rrr'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. neco_candidates: verification notes & completion approval audit fields
SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_candidates ADD COLUMN result_verification_notes TEXT NULL AFTER result_verified_at',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'result_verification_notes'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_candidates ADD COLUMN completion_approved_by VARCHAR(36) NULL AFTER result_verification_notes',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'completion_approved_by'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_candidates ADD COLUMN completion_approved_at DATETIME NULL AFTER completion_approved_by',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'completion_approved_at'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        COUNT(*) = 0,
        'ALTER TABLE neco_candidates ADD INDEX idx_nc_verif_status (batch_id, result_verification_status)',
        'SELECT 1'
    )
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'idx_nc_verif_status'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
