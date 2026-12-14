-- Additive Upgrade Migration: Admin Ops Super Admin Markup Settings & Daily 10 PM Accounting Email
-- Strictly additive & idempotent. Does NOT alter customer wallets, customer pricing, or historical records.

CREATE TABLE IF NOT EXISTS `admin_ops_markup_settings` (
    `id` VARCHAR(24) NOT NULL,
    `enabled` TINYINT(1) NOT NULL DEFAULT 0,
    `markup_type` ENUM('none', 'fixed', 'percentage') NOT NULL DEFAULT 'none',
    `fixed_amount` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    `percentage_rate` DECIMAL(8,4) NOT NULL DEFAULT 0.0000,
    `daily_report_enabled` TINYINT(1) NOT NULL DEFAULT 0,
    `daily_report_email` VARCHAR(255) NOT NULL DEFAULT 'admin@hambaktech.com.ng',
    `daily_report_timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
    `daily_report_time` VARCHAR(5) NOT NULL DEFAULT '22:00',
    `cron_secret_token` VARCHAR(64) NULL,
    `updated_by` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `admin_ops_markup_settings`
    (`id`, `enabled`, `markup_type`, `fixed_amount`, `percentage_rate`, `daily_report_enabled`, `daily_report_email`, `daily_report_timezone`, `daily_report_time`)
VALUES
    ('default', 0, 'none', 0.00, 0.0000, 0, 'admin@hambaktech.com.ng', 'Africa/Lagos', '22:00');

CREATE TABLE IF NOT EXISTS `admin_ops_service_markups` (
    `service_key` VARCHAR(80) NOT NULL,
    `markup_type` ENUM('inherit', 'none', 'fixed', 'percentage') NOT NULL DEFAULT 'inherit',
    `fixed_amount` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    `percentage_rate` DECIMAL(8,4) NOT NULL DEFAULT 0.0000,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `updated_by` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`service_key`),
    KEY `idx_ops_svc_markup_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `admin_ops_daily_report_logs` (
    `id` VARCHAR(36) NOT NULL,
    `report_date` DATE NOT NULL,
    `report_key` VARCHAR(64) NOT NULL,
    `trigger_source` ENUM('cron', 'manual', 'test') NOT NULL DEFAULT 'cron',
    `recipient_email` VARCHAR(255) NOT NULL,
    `status` ENUM('sent', 'skipped', 'failed') NOT NULL DEFAULT 'sent',
    `subject` VARCHAR(255) NOT NULL,
    `snapshot_json` JSON NULL,
    `error_message` TEXT NULL,
    `sent_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_ops_daily_report_key` (`report_key`),
    KEY `idx_ops_daily_report_date` (`report_date`),
    KEY `idx_ops_daily_report_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_type');
SET @sql := IF(@col = 0, "ALTER TABLE `admin_ops_transactions` ADD COLUMN `markup_type` VARCHAR(24) NOT NULL DEFAULT 'none' AFTER `provider_cost`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_rate');
SET @sql := IF(@col = 0, "ALTER TABLE `admin_ops_transactions` ADD COLUMN `markup_rate` DECIMAL(10,4) NOT NULL DEFAULT 0.0000 AFTER `markup_type`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_amount');
SET @sql := IF(@col = 0, "ALTER TABLE `admin_ops_transactions` ADD COLUMN `markup_amount` DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `markup_rate`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'total_charged');
SET @sql := IF(@col = 0, "ALTER TABLE `admin_ops_transactions` ADD COLUMN `total_charged` DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `markup_amount`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'provider_cost_refunded');
SET @sql := IF(@col = 0, "ALTER TABLE `admin_ops_transactions` ADD COLUMN `provider_cost_refunded` DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `refund_amount`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_refunded');
SET @sql := IF(@col = 0, "ALTER TABLE `admin_ops_transactions` ADD COLUMN `markup_refunded` DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `provider_cost_refunded`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'company_profit_realized');
SET @sql := IF(@col = 0, "ALTER TABLE `admin_ops_transactions` ADD COLUMN `company_profit_realized` DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `markup_refunded`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

UPDATE `admin_ops_transactions` SET `total_charged` = `wallet_debited` WHERE `total_charged` = 0.00 AND `wallet_debited` > 0.00;
