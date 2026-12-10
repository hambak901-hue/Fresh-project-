-- ============================================================================
-- HAMBAKTECH HACOS — CENTRAL MODEL CATALOG & MANAGEMENT (PART 2–4 ROLLBACK)
-- ============================================================================

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_staff_model_assignments` DROP COLUMN `staff_selection_reason`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'staff_selection_reason');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_staff_model_assignments` DROP COLUMN `activation_readiness_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'activation_readiness_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_staff_model_assignments` DROP COLUMN `workflow_stage`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'workflow_stage');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_staff_model_assignments` DROP COLUMN `monthly_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'monthly_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_gateway_jobs` DROP COLUMN `usage_unit_type`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'usage_unit_type');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_gateway_jobs` DROP COLUMN `usage_units`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'usage_units');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_gateway_jobs` DROP COLUMN `pricing_source`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'pricing_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_gateway_jobs` DROP COLUMN `pricing_version`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'pricing_version');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_gateway_jobs` DROP COLUMN `cost_snapshot_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'cost_snapshot_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `usage_unit_type`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'usage_unit_type');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `usage_units`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'usage_units');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `pricing_source`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'pricing_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_usage_logs` DROP COLUMN `pricing_version`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'pricing_version');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `discovery_metadata_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'discovery_metadata_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `capability_source`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capability_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `capabilities_verified_by`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capabilities_verified_by');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `capabilities_verified_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capabilities_verified_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_models` DROP COLUMN `capabilities_verified`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capabilities_verified');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
