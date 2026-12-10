-- ============================================================================
-- HAMBAKTECH HACOS — PHASE G AI MODEL MANAGEMENT, ROUTING & BUDGET ALERTS (UPGRADE)
-- ============================================================================
-- Non-destructive, idempotent upgrade for staging/production MySQL 8.0+ / MariaDB.
-- Adds:
--   1. Input/output modalities, request/token usage limits, pricing notes,
--      and per-model health monitoring columns on `hacos_ai_models`
--   2. Request limits on `hacos_ai_employees`
--   3. `hacos_ai_routing_rules` (task-based, department-based, employee-based,
--      ordered multi-fallback & strategy routing)
--   4. `hacos_budget_alerts` (automated warning-threshold & hard-stop alerts)
-- ============================================================================

ALTER TABLE `hacos_ai_models`
    ADD COLUMN IF NOT EXISTS `input_modalities_json` JSON NULL AFTER `capabilities_json`,
    ADD COLUMN IF NOT EXISTS `output_modalities_json` JSON NULL AFTER `input_modalities_json`,
    ADD COLUMN IF NOT EXISTS `rpm_limit` INT NULL AFTER `unit_cost_usd`,
    ADD COLUMN IF NOT EXISTS `tpm_limit` INT NULL AFTER `rpm_limit`,
    ADD COLUMN IF NOT EXISTS `daily_request_limit` INT NULL AFTER `tpm_limit`,
    ADD COLUMN IF NOT EXISTS `monthly_request_limit` INT NULL AFTER `daily_request_limit`,
    ADD COLUMN IF NOT EXISTS `pricing_notes` VARCHAR(255) NULL AFTER `monthly_request_limit`,
    ADD COLUMN IF NOT EXISTS `health_status` ENUM('unknown', 'healthy', 'degraded', 'unhealthy') NOT NULL DEFAULT 'unknown' AFTER `availability_status`,
    ADD COLUMN IF NOT EXISTS `last_health_check_at` DATETIME NULL AFTER `health_status`,
    ADD COLUMN IF NOT EXISTS `last_health_message` VARCHAR(255) NULL AFTER `last_health_check_at`,
    ADD COLUMN IF NOT EXISTS `consecutive_failures` INT NOT NULL DEFAULT 0 AFTER `last_health_message`,
    ADD COLUMN IF NOT EXISTS `avg_latency_ms` INT NOT NULL DEFAULT 0 AFTER `consecutive_failures`,
    ADD COLUMN IF NOT EXISTS `total_requests` INT NOT NULL DEFAULT 0 AFTER `avg_latency_ms`,
    ADD COLUMN IF NOT EXISTS `total_failures` INT NOT NULL DEFAULT 0 AFTER `total_requests`;

ALTER TABLE `hacos_ai_employees`
    ADD COLUMN IF NOT EXISTS `daily_request_limit` INT NULL AFTER `budget_monthly_usd`,
    ADD COLUMN IF NOT EXISTS `monthly_request_limit` INT NULL AFTER `daily_request_limit`;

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
