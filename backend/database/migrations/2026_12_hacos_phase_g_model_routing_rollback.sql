-- ============================================================================
-- HAMBAKTECH HACOS — PHASE G AI MODEL MANAGEMENT, ROUTING & BUDGET ALERTS (ROLLBACK)
-- ============================================================================
-- Safely removes Phase G tables and Phase G columns in MySQL 8.0+ / MariaDB.
-- Preserves Phase C, D, E, and F core tables and historical logs.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_budget_reservations`;
DROP TABLE IF EXISTS `hacos_budget_alerts`;
DROP TABLE IF EXISTS `hacos_ai_routing_rules`;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_budgets` DROP COLUMN `reserved_usd`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_budgets' AND COLUMN_NAME = 'reserved_usd');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `monthly_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'monthly_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `daily_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'daily_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `total_failures`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'total_failures');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `total_requests`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'total_requests');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `avg_latency_ms`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'avg_latency_ms');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `consecutive_failures`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'consecutive_failures');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `last_health_message`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'last_health_message');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `last_health_check_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'last_health_check_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `health_status`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'health_status');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `pricing_verified`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_verified');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `pricing_notes`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_notes');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `monthly_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'monthly_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `daily_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'daily_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `tpm_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'tpm_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `rpm_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'rpm_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `output_modalities_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'output_modalities_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `input_modalities_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'input_modalities_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
