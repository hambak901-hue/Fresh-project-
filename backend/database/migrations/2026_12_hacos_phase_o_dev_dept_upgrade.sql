-- ============================================================================
-- HAMBAKTECH HACOS — PHASE O SOFTWARE DEVELOPMENT DEPARTMENT MIGRATION (UPGRADE)
-- Safe, additive, idempotent MySQL 8.0 schema for:
--   - 12 Configurable Engineering Roles (mapped to DEV & canonical templates)
--   - Repository & Branch Policy Registry
--   - Controlled 10-Stage Code Change Requests + Code/Security Reviews
--   - Persisted 10-Category Test & QA Evidence Runs
--   - Phase J Linked & 10-Category Enriched Developer Tasks
-- ============================================================================

SET @db := DATABASE();

-- 1) Additive Phase O columns on hacos_developer_tasks (MySQL 8.0 INFORMATION_SCHEMA guarded)
SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'task_category') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `task_category` VARCHAR(64) NOT NULL DEFAULT ''development_request'' AFTER `objective`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'department_code') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `department_code` VARCHAR(24) NOT NULL DEFAULT ''DEV'' AFTER `task_category`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'priority') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `priority` ENUM(''low'', ''medium'', ''high'', ''critical'') NOT NULL DEFAULT ''medium'' AFTER `risk_level`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'project_id') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `project_id` VARCHAR(36) NULL AFTER `department_code`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'project_task_id') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `project_task_id` VARCHAR(36) NULL AFTER `project_id`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'owner_type') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `owner_type` ENUM(''human'', ''ai_employee'') NOT NULL DEFAULT ''human'' AFTER `assigned_user_id`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'owner_ai_employee_id') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `owner_ai_employee_id` VARCHAR(36) NULL AFTER `owner_type`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'acceptance_criteria_json') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `acceptance_criteria_json` LONGTEXT NULL AFTER `affected_files_json`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'defect_severity') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `defect_severity` VARCHAR(32) NULL AFTER `acceptance_criteria_json`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'reproduction_steps') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `reproduction_steps` TEXT NULL AFTER `defect_severity`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'release_tag') = 0,
    'ALTER TABLE `hacos_developer_tasks` ADD COLUMN `release_tag` VARCHAR(64) NULL AFTER `reproduction_steps`',
    'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2) 12 Engineering Roles Registry (mapped to DEV & canonical templates)
CREATE TABLE IF NOT EXISTS `hacos_dev_roles` (
    `id` VARCHAR(36) NOT NULL,
    `role_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(120) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'DEV',
    `position_template_code` VARCHAR(64) NOT NULL DEFAULT 'DEV_BACKEND',
    `actor_class` ENUM('human', 'ai_assisted') NOT NULL DEFAULT 'human',
    `reporting_to_role_code` VARCHAR(64) NULL,
    `hierarchy_order` TINYINT UNSIGNED NOT NULL DEFAULT 5,
    `responsibilities_json` JSON NOT NULL,
    `permissions_json` JSON NOT NULL,
    `can_approve_code_review` TINYINT(1) NOT NULL DEFAULT 0,
    `can_approve_security_review` TINYINT(1) NOT NULL DEFAULT 0,
    `can_approve_release` TINYINT(1) NOT NULL DEFAULT 0,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `is_system_locked` TINYINT(1) NOT NULL DEFAULT 1,
    `assigned_user_id` VARCHAR(36) NULL,
    `assigned_ai_employee_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdr_code` (`role_code`),
    KEY `idx_hdr_dept` (`department_code`, `hierarchy_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3) Repository & Branch Policy Registry
CREATE TABLE IF NOT EXISTS `hacos_dev_repositories` (
    `id` VARCHAR(36) NOT NULL,
    `repo_slug` VARCHAR(120) NOT NULL,
    `provider` VARCHAR(48) NOT NULL DEFAULT 'github',
    `remote_url` VARCHAR(255) NULL,
    `default_branch` VARCHAR(80) NOT NULL DEFAULT 'main',
    `staging_branch` VARCHAR(80) NOT NULL DEFAULT 'staging',
    `production_branch` VARCHAR(80) NOT NULL DEFAULT 'main',
    `protected_branches_json` JSON NOT NULL,
    `require_mandatory_tests` TINYINT(1) NOT NULL DEFAULT 1,
    `require_code_review` TINYINT(1) NOT NULL DEFAULT 1,
    `require_security_review` TINYINT(1) NOT NULL DEFAULT 1,
    `require_ceo_release_approval` TINYINT(1) NOT NULL DEFAULT 1,
    `ai_direct_production_blocked` TINYINT(1) NOT NULL DEFAULT 1,
    `last_commit_sha` VARCHAR(64) NULL,
    `status` ENUM('active', 'read_only', 'archived') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdrepo_slug` (`repo_slug`),
    KEY `idx_hdrepo_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4) Controlled Code Change Requests (10-Stage Lifecycle)
CREATE TABLE IF NOT EXISTS `hacos_dev_change_requests` (
    `id` VARCHAR(36) NOT NULL,
    `cr_code` VARCHAR(48) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `summary` TEXT NOT NULL,
    `developer_task_id` VARCHAR(36) NULL,
    `project_task_id` VARCHAR(36) NULL,
    `repository_id` VARCHAR(36) NULL,
    `branch_name` VARCHAR(120) NOT NULL,
    `base_branch` VARCHAR(80) NOT NULL DEFAULT 'staging',
    `base_commit_sha` VARCHAR(64) NULL,
    `head_commit_sha` VARCHAR(64) NULL,
    `target_environment` ENUM('local', 'staging', 'production_plan_only') NOT NULL DEFAULT 'staging',
    `current_stage` ENUM(
        'request',
        'analysis',
        'plan',
        'approval',
        'implementation',
        'automated_tests',
        'code_review',
        'security_review',
        'staging_validation',
        'release_approval',
        'released',
        'rejected',
        'rolled_back'
    ) NOT NULL DEFAULT 'request',
    `stage_history_json` LONGTEXT NOT NULL,
    `affected_files_json` LONGTEXT NOT NULL,
    `diff_patch` LONGTEXT NULL,
    `rollback_plan` TEXT NOT NULL,
    `proposed_by_type` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'human',
    `proposed_by_user_id` VARCHAR(36) NULL,
    `proposed_by_ai_id` VARCHAR(36) NULL,
    `plan_approval_id` VARCHAR(36) NULL,
    `release_approval_id` VARCHAR(36) NULL,
    `mandatory_tests_passed` TINYINT(1) NOT NULL DEFAULT 0,
    `code_review_status` ENUM('pending', 'approved', 'changes_requested', 'rejected') NOT NULL DEFAULT 'pending',
    `security_review_status` ENUM('pending', 'approved', 'changes_requested', 'rejected') NOT NULL DEFAULT 'pending',
    `staging_validated` TINYINT(1) NOT NULL DEFAULT 0,
    `release_status` ENUM('not_ready', 'awaiting_release_approval', 'ready_for_release', 'released', 'rolled_back') NOT NULL DEFAULT 'not_ready',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdcr_code` (`cr_code`),
    KEY `idx_hdcr_stage` (`current_stage`, `target_environment`),
    KEY `idx_hdcr_task` (`developer_task_id`),
    KEY `idx_hdcr_repo` (`repository_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5) Change Reviews (Code Review & Security Review)
CREATE TABLE IF NOT EXISTS `hacos_dev_change_reviews` (
    `id` VARCHAR(36) NOT NULL,
    `change_request_id` VARCHAR(36) NOT NULL,
    `review_type` ENUM('code_review', 'security_review') NOT NULL,
    `decision` ENUM('approved', 'changes_requested', 'rejected') NOT NULL,
    `reviewer_user_id` VARCHAR(36) NOT NULL,
    `reviewer_role_code` VARCHAR(64) NULL,
    `comments` TEXT NOT NULL,
    `checklist_json` JSON NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hdcrv_cr` (`change_request_id`, `review_type`),
    KEY `idx_hdcrv_reviewer` (`reviewer_user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6) Persisted Test & QA Runs (10 Categories, Mandatory Gate Enforcement)
CREATE TABLE IF NOT EXISTS `hacos_dev_test_runs` (
    `id` VARCHAR(36) NOT NULL,
    `run_code` VARCHAR(48) NOT NULL,
    `change_request_id` VARCHAR(36) NULL,
    `developer_task_id` VARCHAR(36) NULL,
    `commit_sha` VARCHAR(64) NULL,
    `test_category` ENUM(
        'unit',
        'integration',
        'api',
        'migration',
        'regression',
        'build_typecheck',
        'security',
        'dependency',
        'browser',
        'release_acceptance'
    ) NOT NULL DEFAULT 'unit',
    `test_suite_name` VARCHAR(160) NOT NULL,
    `command_or_scope` VARCHAR(255) NOT NULL,
    `environment` ENUM('local', 'ci', 'staging') NOT NULL DEFAULT 'local',
    `is_mandatory` TINYINT(1) NOT NULL DEFAULT 1,
    `status` ENUM('passed', 'failed', 'blocked', 'skipped') NOT NULL DEFAULT 'passed',
    `passed_count` INT UNSIGNED NOT NULL DEFAULT 0,
    `failed_count` INT UNSIGNED NOT NULL DEFAULT 0,
    `skipped_count` INT UNSIGNED NOT NULL DEFAULT 0,
    `duration_ms` INT UNSIGNED NOT NULL DEFAULT 0,
    `evidence_summary` TEXT NOT NULL,
    `artifacts_json` JSON NULL,
    `executed_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdtr_code` (`run_code`),
    KEY `idx_hdtr_cr_cat` (`change_request_id`, `test_category`, `status`),
    KEY `idx_hdtr_task` (`developer_task_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
