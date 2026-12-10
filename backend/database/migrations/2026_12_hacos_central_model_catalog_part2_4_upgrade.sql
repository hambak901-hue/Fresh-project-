-- ============================================================================
-- HAMBAKTECH HACOS — CENTRAL MODEL CATALOG & MANAGEMENT (PART 2–4 UPGRADE)
-- ============================================================================
-- Non-destructive, idempotent upgrade strictly compatible with MySQL 8.0+.
-- Uses INFORMATION_SCHEMA + dynamic SQL guards instead of ADD COLUMN IF NOT EXISTS.
--
-- Scope:
--   1. Explicit Capability Verification & Discovery Metadata on `hacos_ai_models`
--   2. Cost Snapshot, Pricing Version, Pricing Source & Usage Units on
--      `hacos_ai_usage_logs` and `hacos_ai_gateway_jobs`
--   3. 10-Stage Workflow Tracking, Monthly Request Limit & Activation Readiness
--      on `hacos_staff_model_assignments`
-- ============================================================================

-- 1. Capability Verification & Discovery Metadata on `hacos_ai_models`
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `capabilities_verified` TINYINT(1) NOT NULL DEFAULT 0 AFTER `pricing_verified`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capabilities_verified');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `capabilities_verified_at` DATETIME NULL AFTER `capabilities_verified`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capabilities_verified_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `capabilities_verified_by` VARCHAR(36) NULL AFTER `capabilities_verified_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capabilities_verified_by');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `capability_source` VARCHAR(64) NULL AFTER `capabilities_verified_by`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'capability_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `discovery_metadata_json` JSON NULL AFTER `provider_sync_source`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'discovery_metadata_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Pricing Version, Cost Snapshot & Usage Unit Telemetry on `hacos_ai_usage_logs`
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `pricing_version` INT NULL AFTER `cost_snapshot_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'pricing_version');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `pricing_source` VARCHAR(64) NULL AFTER `pricing_basis`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'pricing_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `usage_units` DECIMAL(14,4) NOT NULL DEFAULT 0.0000 AFTER `media_units`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'usage_units');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `usage_unit_type` VARCHAR(32) NULL AFTER `usage_units`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'usage_unit_type');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Gateway Job Lineage Fields on `hacos_ai_gateway_jobs`
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_gateway_jobs` ADD COLUMN `cost_snapshot_id` VARCHAR(36) NULL AFTER `model_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'cost_snapshot_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_gateway_jobs` ADD COLUMN `pricing_version` INT NULL AFTER `cost_snapshot_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'pricing_version');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_gateway_jobs` ADD COLUMN `pricing_source` VARCHAR(64) NULL AFTER `cost_basis`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'pricing_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_gateway_jobs` ADD COLUMN `usage_units` DECIMAL(14,4) NOT NULL DEFAULT 0.0000 AFTER `media_units`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'usage_units');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_gateway_jobs` ADD COLUMN `usage_unit_type` VARCHAR(32) NULL AFTER `usage_units`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs' AND COLUMN_NAME = 'usage_unit_type');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. 10-Stage Assignment Governance & Monthly Request Limits on `hacos_staff_model_assignments`
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_staff_model_assignments` ADD COLUMN `monthly_request_limit` INT NULL AFTER `daily_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'monthly_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_staff_model_assignments` ADD COLUMN `workflow_stage` VARCHAR(48) NOT NULL DEFAULT \'activated\' AFTER `workflow_step`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'workflow_stage');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_staff_model_assignments` ADD COLUMN `activation_readiness_json` JSON NULL AFTER `status`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'activation_readiness_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_staff_model_assignments` ADD COLUMN `staff_selection_reason` VARCHAR(255) NULL AFTER `notes`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_staff_model_assignments' AND COLUMN_NAME = 'staff_selection_reason');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
