-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AC-1 RECOVERY & PARITY (UPGRADE)
-- Strictly additive & idempotent for MySQL 8.0+ using INFORMATION_SCHEMA guards
-- ============================================================================

-- 1. Ensure hacos_learning_lessons has expanded source_type and status ('withdrawn') ENUMs
SET @db := DATABASE();

SET @has_hll_src := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_learning_lessons'
    AND COLUMN_NAME = 'source_type' AND COLUMN_TYPE LIKE '%cos_conversation%'
);
SET @sql_hll_src := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_learning_lessons') > 0
  AND @has_hll_src = 0,
  "ALTER TABLE `hacos_learning_lessons` MODIFY COLUMN `source_type` ENUM('ai_task_run','cos_feedback','cos_conversation','incident_resolution','customer_support','manual_lesson') NOT NULL DEFAULT 'manual_lesson'",
  'SELECT 1'
);
PREPARE stmt FROM @sql_hll_src; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_hll_status := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_learning_lessons'
    AND COLUMN_NAME = 'status' AND COLUMN_TYPE LIKE '%withdrawn%'
);
SET @tbl_hll := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_learning_lessons');
SET @sql_hll_status2 := IF(
  @tbl_hll > 0 AND @has_hll_status = 0,
  "ALTER TABLE `hacos_learning_lessons` MODIFY COLUMN `status` ENUM('pending_approval','approved_published','rejected','withdrawn') NOT NULL DEFAULT 'pending_approval'",
  'SELECT 1'
);
PREPARE stmt FROM @sql_hll_status2; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Add cached_tokens, fallback_used, triggered_by_user_id to hacos_ai_usage_logs if missing
SET @tbl_ul := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs');

SET @has_ctok := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'cached_tokens');
SET @sql_ctok := IF(@tbl_ul > 0 AND @has_ctok = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `cached_tokens` INT UNSIGNED NOT NULL DEFAULT 0 AFTER `output_tokens`', 'SELECT 1');
PREPARE stmt FROM @sql_ctok; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_fbu := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'fallback_used');
SET @sql_fbu := IF(@tbl_ul > 0 AND @has_fbu = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `fallback_used` TINYINT(1) NOT NULL DEFAULT 0 AFTER `pricing_source`', 'SELECT 1');
PREPARE stmt FROM @sql_fbu; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_tuid := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'triggered_by_user_id');
SET @sql_tuid := IF(@tbl_ul > 0 AND @has_tuid = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `triggered_by_user_id` VARCHAR(64) NULL AFTER `ai_employee_id`', 'SELECT 1');
PREPARE stmt FROM @sql_tuid; EXECUTE stmt; DEALLOCATE PREPARE stmt;
