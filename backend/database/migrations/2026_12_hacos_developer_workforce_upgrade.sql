-- ============================================================================
-- HAMBAKTECH HACOS — DEVELOPER WORKFORCE MIGRATION (UPGRADE)
-- Safe, additive, idempotent schema for Developer Tasks, Escalations & Audits
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_developer_tasks` (
    `id` VARCHAR(36) PRIMARY KEY,
    `task_code` VARCHAR(32) NOT NULL UNIQUE,
    `title` VARCHAR(191) NOT NULL,
    `objective` TEXT NOT NULL,
    `target_area` VARCHAR(80) NOT NULL DEFAULT 'platform',
    `target_environment` ENUM('local', 'staging', 'production_plan_only') NOT NULL DEFAULT 'staging',
    `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `current_step` TINYINT UNSIGNED NOT NULL DEFAULT 1,
    `step_states_json` LONGTEXT NOT NULL,
    `affected_files_json` TEXT NULL,
    `verification_evidence_json` LONGTEXT NULL,
    `status` ENUM('open', 'in_progress', 'awaiting_approval', 'escalated', 'verified', 'closed', 'blocked') NOT NULL DEFAULT 'open',
    `escalation_reason` TEXT NULL,
    `assigned_user_id` VARCHAR(36) NULL,
    `created_by` VARCHAR(36) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX `idx_hdw_task_status` (`status`),
    INDEX `idx_hdw_task_env` (`target_environment`),
    INDEX `idx_hdw_task_step` (`current_step`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_developer_escalations` (
    `id` VARCHAR(36) PRIMARY KEY,
    `task_id` VARCHAR(36) NULL,
    `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'high',
    `category` VARCHAR(64) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `summary` TEXT NOT NULL,
    `recommended_action` TEXT NULL,
    `escalated_to_role` VARCHAR(48) NOT NULL DEFAULT 'superadmin',
    `status` ENUM('open', 'acknowledged', 'resolved', 'rejected') NOT NULL DEFAULT 'open',
    `resolution_notes` TEXT NULL,
    `created_by` VARCHAR(36) NULL,
    `resolved_by` VARCHAR(36) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `resolved_at` DATETIME NULL,
    INDEX `idx_hde_status` (`status`),
    INDEX `idx_hde_severity` (`severity`),
    INDEX `idx_hde_task` (`task_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_developer_audit_snapshots` (
    `id` VARCHAR(36) PRIMARY KEY,
    `audit_type` VARCHAR(64) NOT NULL DEFAULT 'knowledge_coverage',
    `total_files_scanned` INT NOT NULL DEFAULT 0,
    `code_files_count` INT NOT NULL DEFAULT 0,
    `docs_files_count` INT NOT NULL DEFAULT 0,
    `secrets_excluded_count` INT NOT NULL DEFAULT 0,
    `coverage_score` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    `findings_json` LONGTEXT NOT NULL,
    `summary_json` LONGTEXT NOT NULL,
    `created_by` VARCHAR(36) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX `idx_hda_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
