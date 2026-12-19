-- ============================================================================
-- HAMBAKTECH HACOS — PHASE K COMPLETE ENTERPRISE UPGRADE (ADDITIVE)
-- Strictly additive MySQL 8.0 DDL (InnoDB / utf8mb4_unicode_ci)
-- Preserves all existing position templates, positions, workflows, and runs.
-- ============================================================================

-- 1. Step-by-step execution ledger for department workflow runs
CREATE TABLE IF NOT EXISTS `hacos_department_workflow_run_steps` (
    `id` VARCHAR(36) NOT NULL,
    `run_id` VARCHAR(36) NOT NULL,
    `workflow_id` VARCHAR(36) NOT NULL,
    `step_order` INT NOT NULL,
    `step_title` VARCHAR(160) NOT NULL,
    `owner_template_code` VARCHAR(64) NULL,
    `actor_type` ENUM('human', 'ai_employee', 'human_approval') NOT NULL DEFAULT 'human',
    `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
    `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
    `depends_on_step_order` INT NULL,
    `retry_limit` TINYINT UNSIGNED NOT NULL DEFAULT 2,
    `attempt_count` TINYINT UNSIGNED NOT NULL DEFAULT 0,
    `sla_hours` INT NULL,
    `status` ENUM('pending', 'running', 'awaiting_approval', 'completed', 'failed', 'skipped', 'cancelled') NOT NULL DEFAULT 'pending',
    `linked_task_id` VARCHAR(36) NULL,
    `approval_id` VARCHAR(36) NULL,
    `input_json` JSON NULL,
    `output_summary` TEXT NULL,
    `error_message` TEXT NULL,
    `started_at` DATETIME NULL,
    `completed_at` DATETIME NULL,
    `completed_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdwrs_run_step` (`run_id`, `step_order`),
    KEY `idx_hdwrs_run_status` (`run_id`, `status`),
    KEY `idx_hdwrs_workflow` (`workflow_id`),
    KEY `idx_hdwrs_task` (`linked_task_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Additive column upgrades via information_schema guards (idempotent in MySQL 8.0)
SET @db_name = DATABASE();

-- hacos_position_templates.qualifications_json
SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_position_templates' AND COLUMN_NAME = 'qualifications_json') = 0,
    'ALTER TABLE `hacos_position_templates` ADD COLUMN `qualifications_json` JSON NULL AFTER `restrictions_json`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_positions.template_code (exact link back to canonical template for duplicate prevention & hierarchy)
SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_positions' AND COLUMN_NAME = 'template_code') = 0,
    'ALTER TABLE `hacos_positions` ADD COLUMN `template_code` VARCHAR(64) NULL AFTER `position_code`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_positions' AND INDEX_NAME = 'idx_hp_template_status') = 0,
    'ALTER TABLE `hacos_positions` ADD KEY `idx_hp_template_status` (`template_code`, `country_code`, `status`)',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_department_workflows: objective, version, parent_workflow_id, is_latest_version, updated_by_user_id, archived_at
SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflows' AND COLUMN_NAME = 'objective') = 0,
    'ALTER TABLE `hacos_department_workflows` ADD COLUMN `objective` TEXT NULL AFTER `description`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflows' AND COLUMN_NAME = 'version') = 0,
    'ALTER TABLE `hacos_department_workflows` ADD COLUMN `version` INT UNSIGNED NOT NULL DEFAULT 1 AFTER `sla_hours`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflows' AND COLUMN_NAME = 'parent_workflow_id') = 0,
    'ALTER TABLE `hacos_department_workflows` ADD COLUMN `parent_workflow_id` VARCHAR(36) NULL AFTER `version`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflows' AND COLUMN_NAME = 'is_latest_version') = 0,
    'ALTER TABLE `hacos_department_workflows` ADD COLUMN `is_latest_version` TINYINT(1) NOT NULL DEFAULT 1 AFTER `parent_workflow_id`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflows' AND COLUMN_NAME = 'updated_by_user_id') = 0,
    'ALTER TABLE `hacos_department_workflows` ADD COLUMN `updated_by_user_id` VARCHAR(36) NULL AFTER `created_by_user_id`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflows' AND COLUMN_NAME = 'archived_at') = 0,
    'ALTER TABLE `hacos_department_workflows` ADD COLUMN `archived_at` DATETIME NULL AFTER `updated_by_user_id`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_department_workflow_steps: description, expected_inputs_json, expected_outputs_json, sla_hours, depends_on_step_order, retry_limit
SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_steps' AND COLUMN_NAME = 'description') = 0,
    'ALTER TABLE `hacos_department_workflow_steps` ADD COLUMN `description` TEXT NULL AFTER `step_title`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_steps' AND COLUMN_NAME = 'expected_inputs_json') = 0,
    'ALTER TABLE `hacos_department_workflow_steps` ADD COLUMN `expected_inputs_json` JSON NULL AFTER `instructions`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_steps' AND COLUMN_NAME = 'expected_outputs_json') = 0,
    'ALTER TABLE `hacos_department_workflow_steps` ADD COLUMN `expected_outputs_json` JSON NULL AFTER `expected_inputs_json`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_steps' AND COLUMN_NAME = 'sla_hours') = 0,
    'ALTER TABLE `hacos_department_workflow_steps` ADD COLUMN `sla_hours` INT NULL AFTER `expected_outputs_json`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_steps' AND COLUMN_NAME = 'depends_on_step_order') = 0,
    'ALTER TABLE `hacos_department_workflow_steps` ADD COLUMN `depends_on_step_order` INT NULL AFTER `sla_hours`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_steps' AND COLUMN_NAME = 'retry_limit') = 0,
    'ALTER TABLE `hacos_department_workflow_steps` ADD COLUMN `retry_limit` TINYINT UNSIGNED NOT NULL DEFAULT 2 AFTER `depends_on_step_order`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_department_workflow_runs: linked_task_id, outcome_summary, cancelled_reason, cancelled_at
SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_runs' AND COLUMN_NAME = 'linked_task_id') = 0,
    'ALTER TABLE `hacos_department_workflow_runs` ADD COLUMN `linked_task_id` VARCHAR(36) NULL AFTER `approval_id`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_runs' AND COLUMN_NAME = 'outcome_summary') = 0,
    'ALTER TABLE `hacos_department_workflow_runs` ADD COLUMN `outcome_summary` TEXT NULL AFTER `context_payload_json`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_department_workflow_runs' AND COLUMN_NAME = 'failure_reason') = 0,
    'ALTER TABLE `hacos_department_workflow_runs` ADD COLUMN `failure_reason` TEXT NULL AFTER `outcome_summary`',
    'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
