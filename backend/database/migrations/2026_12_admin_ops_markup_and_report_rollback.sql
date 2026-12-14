-- Isolated Rollback Migration: Admin Ops Markup Settings & Daily Accounting Report
-- Does NOT touch customer wallets, customer pricing, or core admin_ops_wallets/ledger/transactions.

DROP TABLE IF EXISTS `admin_ops_daily_report_logs`;
DROP TABLE IF EXISTS `admin_ops_service_markups`;
DROP TABLE IF EXISTS `admin_ops_markup_settings`;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'company_profit_realized');
SET @sql := IF(@col > 0, "ALTER TABLE `admin_ops_transactions` DROP COLUMN `company_profit_realized`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_refunded');
SET @sql := IF(@col > 0, "ALTER TABLE `admin_ops_transactions` DROP COLUMN `markup_refunded`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'provider_cost_refunded');
SET @sql := IF(@col > 0, "ALTER TABLE `admin_ops_transactions` DROP COLUMN `provider_cost_refunded`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'total_charged');
SET @sql := IF(@col > 0, "ALTER TABLE `admin_ops_transactions` DROP COLUMN `total_charged`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_amount');
SET @sql := IF(@col > 0, "ALTER TABLE `admin_ops_transactions` DROP COLUMN `markup_amount`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_rate');
SET @sql := IF(@col > 0, "ALTER TABLE `admin_ops_transactions` DROP COLUMN `markup_rate`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_ops_transactions' AND COLUMN_NAME = 'markup_type');
SET @sql := IF(@col > 0, "ALTER TABLE `admin_ops_transactions` DROP COLUMN `markup_type`", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
