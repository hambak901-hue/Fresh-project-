-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 2)
-- Safe, Procedure-Free Rollback Migration
-- Reverts ONLY Phase 2 additive columns/index on neco_candidates if safe
-- ==============================================================================

-- Guard against dropping columns if non-draft Phase 2 individual applications exist
SET @submitted_cnt := 0;
SET @tbl_nc := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates'
);
SET @sql := IF(
    @tbl_nc > 0,
    "SELECT COUNT(*) INTO @submitted_cnt FROM neco_candidates WHERE registration_type = 'individual' AND application_status <> 'draft' AND payment_status = 'paid'",
    'SELECT 0 INTO @submitted_cnt'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

DROP TEMPORARY TABLE IF EXISTS _hambak_neco_p2_rb_guard;
CREATE TEMPORARY TABLE _hambak_neco_p2_rb_guard (
    ok TINYINT NOT NULL,
    CONSTRAINT NECO_Phase2_ROLLBACK_ABORTED_paid_records_exist CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_neco_p2_rb_guard (ok) SELECT 0 FROM DUAL WHERE @submitted_cnt > 0;
DROP TEMPORARY TABLE IF EXISTS _hambak_neco_p2_rb_guard;

SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'uniq_nc_user_idemp'
);
SET @sql := IF(@has_idx > 0, "ALTER TABLE neco_candidates DROP INDEX uniq_nc_user_idemp", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'submitted_at');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN submitted_at", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN idempotency_key", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'declaration_accepted_at');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN declaration_accepted_at", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'declaration_accepted');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN declaration_accepted", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'residence_lga');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN residence_lga", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'residence_state');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN residence_state", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'exam_neighbourhood');
SET @sql := IF(@has_col > 0, "ALTER TABLE neco_candidates DROP COLUMN exam_neighbourhood", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
