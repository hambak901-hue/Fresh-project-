-- ============================================================================
-- HAMBAKTECH HACOS — PHASE F/G COMMERCIAL AI ADMINISTRATION & CATALOGUE (ROLLBACK)
-- ============================================================================
-- Safely removes Phase F/G Commercial AI Administration tables & columns.
-- Preserves all Phase C, D, E, F, G base tables and existing wallets/transactions.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_customer_api_usage_logs`;
DROP TABLE IF EXISTS `hacos_customer_api_keys`;
DROP TABLE IF EXISTS `hacos_customer_api_accounts`;
DROP TABLE IF EXISTS `hacos_commercial_authorizations`;
DROP TABLE IF EXISTS `hacos_commercial_customer_overrides`;
DROP TABLE IF EXISTS `hacos_commercial_pricing_versions`;
DROP TABLE IF EXISTS `hacos_commercial_services`;
DROP TABLE IF EXISTS `hacos_staff_model_assignments`;
DROP TABLE IF EXISTS `hacos_provider_cost_snapshots`;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `pricing_basis`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'pricing_basis');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `cost_snapshot_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'cost_snapshot_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `provider_sync_source`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'provider_sync_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `last_synced_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'last_synced_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `schema_pricing_rules_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'schema_pricing_rules_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `pricing_effective_date`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_effective_date');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `pricing_version`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_version');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `pricing_source`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `pricing_basis`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_basis');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `cost_currency`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'cost_currency');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `supported_parameters_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'supported_parameters_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `model_schema_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'model_schema_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `description`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'description');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
