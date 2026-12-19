-- ============================================================================
-- HAMBAKTECH HACOS — PHASE T COMPLETE UPGRADE (ADDITIVE)
-- Adds honest report export & email delivery ledger (hacos_report_deliveries),
-- SHA-256 snapshot integrity hash, Phase N brief linkage, custom date range,
-- and currency columns. Preserves all existing definitions, reports & runs.
-- ============================================================================

SET @db_name = DATABASE();

CREATE TABLE IF NOT EXISTS `hacos_report_deliveries` (
    `id` VARCHAR(36) NOT NULL,
    `report_id` VARCHAR(36) NOT NULL,
    `report_code` VARCHAR(64) NOT NULL,
    `channel` ENUM('csv_export','pdf_export','json_export','email') NOT NULL,
    `recipient` VARCHAR(255) NULL,
    `status` ENUM('generated','downloaded','sent','failed','not_configured') NOT NULL,
    `file_size_bytes` INT UNSIGNED NOT NULL DEFAULT 0,
    `sha256_hash` CHAR(64) NULL,
    `smtp_response` VARCHAR(500) NULL,
    `error_message` VARCHAR(500) NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `actor_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hrdel_report` (`report_id`, `created_at`),
    KEY `idx_hrdel_channel_status` (`channel`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- hacos_report_definitions
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_report_definitions' AND COLUMN_NAME='currency')=0,
  "ALTER TABLE `hacos_report_definitions` ADD COLUMN `currency` CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_reports
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='currency')=0,
  "ALTER TABLE `hacos_reports` ADD COLUMN `currency` CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='snapshot_sha256')=0,
  "ALTER TABLE `hacos_reports` ADD COLUMN `snapshot_sha256` CHAR(64) NULL AFTER `metrics_snapshot_json`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='linked_finance_brief_id')=0,
  "ALTER TABLE `hacos_reports` ADD COLUMN `linked_finance_brief_id` VARCHAR(36) NULL AFTER `schedule_id`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='email_delivery_status')=0,
  "ALTER TABLE `hacos_reports` ADD COLUMN `email_delivery_status` VARCHAR(32) NOT NULL DEFAULT 'not_sent' AFTER `last_exported_at`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_reports' AND COLUMN_NAME='last_delivered_at')=0,
  "ALTER TABLE `hacos_reports` ADD COLUMN `last_delivered_at` DATETIME NULL AFTER `email_delivery_status`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
