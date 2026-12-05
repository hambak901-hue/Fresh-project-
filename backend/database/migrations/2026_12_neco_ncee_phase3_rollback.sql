-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 3)
-- Safe, Procedure-Free Rollback Migration
-- Reverts ONLY Phase 3 additive columns/indexes on neco_candidates if safe
-- ==============================================================================

-- Guard against dropping Phase 3 columns if paid school bulk candidates exist
SET @paid_bulk_cnt := 0;
SET @tbl_nc := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates'
);
SET @sql := IF(
    @tbl_nc > 0,
    "SELECT COUNT(*) INTO @paid_bulk_cnt FROM neco_candidates WHERE registration_type = 'school_bulk' AND payment_status = 'paid'",
    'SELECT 0 INTO @paid_bulk_cnt'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

DROP TEMPORARY TABLE IF EXISTS _hambak_neco_p3_rb_guard;
CREATE TEMPORARY TABLE _hambak_neco_p3_rb_guard (
    ok TINYINT NOT NULL,
    CONSTRAINT NECO_Phase3_ROLLBACK_ABORTED_paid_bulk_records_exist CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_neco_p3_rb_guard (ok) SELECT 0 FROM DUAL WHERE @paid_bulk_cnt > 0;
DROP TEMPORARY TABLE IF EXISTS _hambak_neco_p3_rb_guard;

SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'idx_nc_batch_psha'
);
SET @sql := IF(@has_idx > 0, "ALTER TABLE neco_candidates DROP INDEX idx_nc_batch_psha", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'idx_nc_batch_pfile'
);
SET @sql := IF(@has_idx > 0, "ALTER TABLE neco_candidates DROP INDEX idx_nc_batch_pfile", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'passport_sha256');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN passport_sha256", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'passport_filename');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN passport_filename", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'serial_no');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN serial_no", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
