-- ============================================================================
-- HAMBAKTECH HACOS — PHASE G AI MODEL MANAGEMENT, ROUTING & BUDGET ALERTS (UPGRADE)
-- ============================================================================
-- Non-destructive, idempotent upgrade strictly compatible with MySQL 8.0+ & MariaDB.
-- Uses INFORMATION_SCHEMA + dynamic SQL guards instead of ADD COLUMN IF NOT EXISTS.
-- Adds:
--   1. Input/output modalities, request/token usage limits, pricing notes & verification,
--      and per-model health monitoring columns on `hacos_ai_models`
--   2. Request limits on `hacos_ai_employees`
--   3. `reserved_usd` on `hacos_budgets` + `hacos_budget_reservations` atomic ledger
--   4. `'unknown'` cost_basis value on `hacos_ai_usage_logs` and `hacos_ai_gateway_jobs`
--   5. `hacos_ai_routing_rules` & `hacos_budget_alerts`
-- ============================================================================

-- 1. hacos_ai_models Phase G columns (MySQL 8.0 compatible idempotent guards)
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `input_modalities_json` JSON NULL AFTER `capabilities_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'input_modalities_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `output_modalities_json` JSON NULL AFTER `input_modalities_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'output_modalities_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `rpm_limit` INT NULL AFTER `unit_cost_usd`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'rpm_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `tpm_limit` INT NULL AFTER `rpm_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'tpm_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `daily_request_limit` INT NULL AFTER `tpm_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'daily_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `monthly_request_limit` INT NULL AFTER `daily_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'monthly_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `pricing_notes` VARCHAR(255) NULL AFTER `monthly_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_notes');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `pricing_verified` TINYINT(1) NOT NULL DEFAULT 0 AFTER `pricing_notes`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_verified');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `health_status` ENUM(\'unknown\', \'healthy\', \'degraded\', \'unhealthy\') NOT NULL DEFAULT \'unknown\' AFTER `availability_status`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'health_status');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `last_health_check_at` DATETIME NULL AFTER `health_status`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'last_health_check_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `last_health_message` VARCHAR(255) NULL AFTER `last_health_check_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'last_health_message');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `consecutive_failures` INT NOT NULL DEFAULT 0 AFTER `last_health_message`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'consecutive_failures');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `avg_latency_ms` INT NOT NULL DEFAULT 0 AFTER `consecutive_failures`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'avg_latency_ms');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `total_requests` INT NOT NULL DEFAULT 0 AFTER `avg_latency_ms`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'total_requests');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `total_failures` INT NOT NULL DEFAULT 0 AFTER `total_requests`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'total_failures');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. hacos_ai_employees request ceiling columns
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `daily_request_limit` INT NULL AFTER `budget_monthly_usd`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'daily_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `monthly_request_limit` INT NULL AFTER `daily_request_limit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'monthly_request_limit');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. hacos_budgets reserved_usd column & unknown cost_basis support
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_budgets` ADD COLUMN `reserved_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000 AFTER `spent_actual_usd`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_budgets' AND COLUMN_NAME = 'reserved_usd');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

ALTER TABLE `hacos_ai_usage_logs`
    MODIFY COLUMN `cost_basis` ENUM('estimated', 'provider_reported', 'reconciled', 'unknown') NOT NULL DEFAULT 'estimated';

SET @ddl := (SELECT IF(COUNT(*) > 0, 'ALTER TABLE `hacos_ai_gateway_jobs` MODIFY COLUMN `cost_basis` ENUM(\'estimated\', \'provider_reported\', \'reconciled\', \'unknown\') NOT NULL DEFAULT \'estimated\'', 'SELECT 1')
    FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_gateway_jobs');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Routing Rules & Budget Alerts & Atomic Budget Reservations
CREATE TABLE IF NOT EXISTS `hacos_ai_routing_rules` (
    `id` VARCHAR(36) NOT NULL,
    `rule_code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(150) NOT NULL,
    `priority` INT NOT NULL DEFAULT 100,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL DEFAULT '*',
    `department_code` VARCHAR(24) NOT NULL DEFAULT '*',
    `ai_employee_id` VARCHAR(36) NULL,
    `task_type` VARCHAR(64) NOT NULL DEFAULT '*',
    `task_category` VARCHAR(32) NOT NULL DEFAULT 'text',
    `routing_strategy` ENUM('priority_order', 'lowest_cost', 'lowest_latency', 'capability_match') NOT NULL DEFAULT 'priority_order',
    `primary_model_id` VARCHAR(36) NULL,
    `fallback_model_ids_json` JSON NULL,
    `required_capabilities_json` JSON NULL,
    `required_input_modalities_json` JSON NULL,
    `required_output_modalities_json` JSON NULL,
    `require_tool_calling` TINYINT(1) NOT NULL DEFAULT 0,
    `require_structured_output` TINYINT(1) NOT NULL DEFAULT 0,
    `max_tokens_cap` INT NOT NULL DEFAULT 8192,
    `temperature_cap` DECIMAL(3,2) NOT NULL DEFAULT 0.70,
    `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_harr_rule_code` (`rule_code`),
    KEY `idx_harr_match` (`status`, `task_category`, `department_code`, `task_type`, `priority`),
    KEY `idx_harr_emp` (`ai_employee_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_budget_alerts` (
    `id` VARCHAR(36) NOT NULL,
    `budget_id` VARCHAR(36) NULL,
    `budget_code` VARCHAR(64) NULL,
    `scope_type` VARCHAR(24) NOT NULL DEFAULT 'ai_employee',
    `scope_id` VARCHAR(64) NOT NULL,
    `ai_employee_id` VARCHAR(36) NULL,
    `department_code` VARCHAR(24) NULL,
    `alert_type` ENUM('warning_threshold', 'hard_stop_blocked', 'employee_limit_exceeded', 'request_limit_exceeded') NOT NULL DEFAULT 'warning_threshold',
    `utilization_pct` DECIMAL(7,2) NOT NULL DEFAULT 0.00,
    `limit_usd` DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
    `spent_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `message` VARCHAR(500) NOT NULL,
    `status` ENUM('unread', 'acknowledged') NOT NULL DEFAULT 'unread',
    `acknowledged_by_user_id` VARCHAR(36) NULL,
    `acknowledged_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hba_status_time` (`status`, `created_at`),
    KEY `idx_hba_scope` (`scope_type`, `scope_id`, `alert_type`),
    KEY `idx_hba_emp` (`ai_employee_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_budget_reservations` (
    `id` VARCHAR(36) NOT NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `idempotency_key` VARCHAR(120) NULL,
    `ai_employee_id` VARCHAR(36) NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `provider_id` VARCHAR(36) NULL,
    `model_id` VARCHAR(36) NULL,
    `reserved_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `settled_estimated_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `settled_actual_usd` DECIMAL(12,6) NULL,
    `status` ENUM('reserved', 'settled', 'released', 'expired') NOT NULL DEFAULT 'reserved',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hbr_request_id` (`request_id`),
    UNIQUE KEY `uq_hbr_idempotency_key` (`idempotency_key`),
    KEY `idx_hbr_emp_status` (`ai_employee_id`, `status`, `created_at`),
    KEY `idx_hbr_dept_status` (`department_code`, `status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
