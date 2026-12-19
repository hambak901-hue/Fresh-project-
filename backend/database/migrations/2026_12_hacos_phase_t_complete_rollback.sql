-- ============================================================================
-- HAMBAKTECH HACOS — PHASE T COMPLETE UPGRADE (SAFE ROLLBACK)
-- Drops only the additive delivery ledger table and columns while preserving
-- all existing definitions, snapshots, schedules, workflows, runs & DLQ items.
-- ============================================================================

SET @db_name = DATABASE();

DROP TABLE IF EXISTS `hacos_report_deliveries`;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_report_definitions' AND COLUMN_NAME='currency')>0, "ALTER TABLE `hacos_report_definitions` DROP COLUMN `currency`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='last_delivered_at')>0, "ALTER TABLE `hacos_reports` DROP COLUMN `last_delivered_at`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='email_delivery_status')>0, "ALTER TABLE `hacos_reports` DROP COLUMN `email_delivery_status`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='linked_finance_brief_id')>0, "ALTER TABLE `hacos_reports` DROP COLUMN `linked_finance_brief_id`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='snapshot_sha256')>0, "ALTER TABLE `hacos_reports` DROP COLUMN `snapshot_sha256`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='currency')>0, "ALTER TABLE `hacos_reports` DROP COLUMN `currency`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
