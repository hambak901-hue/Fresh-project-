-- ==============================================================================
-- HAMBAK TECH & SERVICES — PHASE 7E SECURITY HARDENING ROLLBACK SCRIPT
--
-- Append-only audit preservation rule:
--   This rollback DOES NOT drop audit_logs or delete any historical audit rows.
--   It drops the Phase 7E webhook_deliveries table only if empty, and removes
--   only the Phase 7E structural columns/indexes on audit_logs if unused.
-- ==============================================================================

SET @db_name = DATABASE();

-- 1. Drop webhook_deliveries only if it has zero rows (preserve replay history if populated)
SET @wd_rows = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'webhook_deliveries'),
        (SELECT COUNT(*) FROM webhook_deliveries),
        0
    )
);
SET @sql = IF(@wd_rows = 0, 'DROP TABLE IF EXISTS webhook_deliveries', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Drop Phase 7E indexes on audit_logs safely
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND INDEX_NAME = 'idx_audit_outcome'),
        'DROP INDEX idx_audit_outcome ON audit_logs',
        'SELECT 1'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND INDEX_NAME = 'idx_audit_entity'),
        'DROP INDEX idx_audit_entity ON audit_logs',
        'SELECT 1'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Drop added audit_logs columns only if unpopulated (preserve audit data by default)
SET @has_audit_phase7e_data = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'actor_role'),
        (SELECT COUNT(*) FROM audit_logs WHERE actor_role IS NOT NULL OR entity_type IS NOT NULL OR request_reference IS NOT NULL),
        0
    )
);

SET @sql = IF(@has_audit_phase7e_data = 0 AND EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'request_reference'), 'ALTER TABLE audit_logs DROP COLUMN request_reference', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF(@has_audit_phase7e_data = 0 AND EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'outcome'), 'ALTER TABLE audit_logs DROP COLUMN outcome', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF(@has_audit_phase7e_data = 0 AND EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'entity_id'), 'ALTER TABLE audit_logs DROP COLUMN entity_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF(@has_audit_phase7e_data = 0 AND EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'entity_type'), 'ALTER TABLE audit_logs DROP COLUMN entity_type', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF(@has_audit_phase7e_data = 0 AND EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'actor_role'), 'ALTER TABLE audit_logs DROP COLUMN actor_role', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
