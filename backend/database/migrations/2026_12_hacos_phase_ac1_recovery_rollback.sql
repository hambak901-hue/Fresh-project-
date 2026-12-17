-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AC-1 RECOVERY & PARITY (ROLLBACK)
-- Safely reverts AC-1 recovery usage-log columns if present
-- ============================================================================

SET @db := DATABASE();
SET @tbl_ul := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs');

SET @has_ctok := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'cached_tokens');
SET @sql_ctok := IF(@tbl_ul > 0 AND @has_ctok > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `cached_tokens`', 'SELECT 1');
PREPARE stmt FROM @sql_ctok; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_fbu := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'fallback_used');
SET @sql_fbu := IF(@tbl_ul > 0 AND @has_fbu > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `fallback_used`', 'SELECT 1');
PREPARE stmt FROM @sql_fbu; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_tuid := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'triggered_by_user_id');
SET @sql_tuid := IF(@tbl_ul > 0 AND @has_tuid > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `triggered_by_user_id`', 'SELECT 1');
PREPARE stmt FROM @sql_tuid; EXECUTE stmt; DEALLOCATE PREPARE stmt;
