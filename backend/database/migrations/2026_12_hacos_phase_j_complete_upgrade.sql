-- ============================================================================
-- HAMBAKTECH HACOS — PHASE J COMPLETE TASKS & PROJECTS UPGRADE
-- Strictly additive, idempotent MySQL 8.0+ migration (InnoDB / utf8mb4_unicode_ci)
-- Preserves all existing projects, tasks, dependencies, comments, runs,
-- customer records, wallets, and financial history.
-- ============================================================================

-- 1. Create hacos_project_milestones
CREATE TABLE IF NOT EXISTS `hacos_project_milestones` (
    `id` VARCHAR(36) NOT NULL,
    `project_id` VARCHAR(36) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `description` TEXT NULL,
    `deliverable_notes` TEXT NULL,
    `due_date` DATETIME NULL,
    `status` ENUM('pending', 'in_progress', 'completed', 'cancelled') NOT NULL DEFAULT 'pending',
    `display_order` INT UNSIGNED NOT NULL DEFAULT 0,
    `completed_by_user_id` VARCHAR(36) NULL,
    `completed_at` DATETIME NULL,
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hpm_project_status` (`project_id`, `status`, `display_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Create hacos_project_dependencies
CREATE TABLE IF NOT EXISTS `hacos_project_dependencies` (
    `id` VARCHAR(36) NOT NULL,
    `project_id` VARCHAR(36) NOT NULL,
    `depends_on_project_id` VARCHAR(36) NOT NULL,
    `dependency_type` ENUM('finish_to_start', 'approval_gate') NOT NULL DEFAULT 'finish_to_start',
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hpd_edge` (`project_id`, `depends_on_project_id`),
    KEY `idx_hpd_upstream` (`depends_on_project_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Extend hacos_projects (idempotent column additions)
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `scope` TEXT NULL AFTER `objective`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'scope');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `budget_usd` DECIMAL(12, 2) NOT NULL DEFAULT 0.00 AFTER `target_date`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'budget_usd');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `resource_allocation` VARCHAR(500) NULL AFTER `budget_usd`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'resource_allocation');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `progress_pct` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `resource_allocation`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'progress_pct');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `closure_approval_id` VARCHAR(36) NULL AFTER `progress_pct`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'closure_approval_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `closed_by_user_id` VARCHAR(36) NULL AFTER `closure_approval_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'closed_by_user_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `closure_notes` TEXT NULL AFTER `closed_by_user_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'closure_notes');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `completed_at` DATETIME NULL AFTER `closure_notes`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'completed_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `archived_at` DATETIME NULL AFTER `completed_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'archived_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `updated_by_user_id` VARCHAR(36) NULL AFTER `created_by_user_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'updated_by_user_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD COLUMN `idempotency_key` VARCHAR(128) NULL AFTER `updated_by_user_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND COLUMN_NAME = 'idempotency_key');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_projects` ADD UNIQUE KEY `uq_hp_idem_key` (`idempotency_key`)', 'SELECT 1')
    FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_projects' AND INDEX_NAME = 'uq_hp_idem_key');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Extend hacos_project_tasks (idempotent column additions + status ENUM safety)
ALTER TABLE `hacos_project_tasks`
    MODIFY COLUMN `status` ENUM(
        'draft','queued','blocked','assigned','in_progress','awaiting_approval',
        'completed_pending_verify','revision_requested','verified','rejected',
        'failed','cancelled','archived'
    ) NOT NULL DEFAULT 'draft';

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `milestone_id` VARCHAR(36) NULL AFTER `project_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'milestone_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `acceptance_criteria` TEXT NULL AFTER `description`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'acceptance_criteria');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `evidence_summary` TEXT NULL AFTER `deliverable_summary`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'evidence_summary');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `verification_evidence_json` JSON NULL AFTER `verification_notes`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'verification_evidence_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `rejection_reason` TEXT NULL AFTER `verification_evidence_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'rejection_reason');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `revision_count` INT UNSIGNED NOT NULL DEFAULT 0 AFTER `rejection_reason`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'revision_count');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `started_at` DATETIME NULL AFTER `due_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'started_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `completed_at` DATETIME NULL AFTER `started_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'completed_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `archived_at` DATETIME NULL AFTER `completed_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'archived_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `updated_by_user_id` VARCHAR(36) NULL AFTER `created_by_user_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'updated_by_user_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD COLUMN `idempotency_key` VARCHAR(128) NULL AFTER `updated_by_user_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND COLUMN_NAME = 'idempotency_key');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD UNIQUE KEY `uq_hpt_idem_key` (`idempotency_key`)', 'SELECT 1')
    FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND INDEX_NAME = 'uq_hpt_idem_key');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_project_tasks` ADD KEY `idx_hpt_milestone` (`milestone_id`)', 'SELECT 1')
    FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_project_tasks' AND INDEX_NAME = 'idx_hpt_milestone');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
