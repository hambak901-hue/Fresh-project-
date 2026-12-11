-- ============================================================================
-- HAMBAKTECH HACOS — PHASE J TASK & PROJECT EXECUTION ENGINE (UPGRADE)
-- Strictly additive MySQL 8.0 DDL (InnoDB / utf8mb4_unicode_ci)
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_projects` (
    `id` VARCHAR(36) NOT NULL,
    `project_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `objective` TEXT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `priority` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `status` ENUM('draft', 'active', 'blocked', 'completed', 'cancelled', 'archived') NOT NULL DEFAULT 'active',
    `owner_user_id` VARCHAR(36) NULL,
    `target_date` DATETIME NULL,
    `completed_at` DATETIME NULL,
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hp_project_code` (`project_code`),
    KEY `idx_hp_dept_status` (`department_code`, `country_code`, `status`),
    KEY `idx_hp_owner` (`owner_user_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_project_tasks` (
    `id` VARCHAR(36) NOT NULL,
    `project_id` VARCHAR(36) NULL,
    `task_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `description` TEXT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `priority` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `status` ENUM('draft', 'queued', 'blocked', 'assigned', 'in_progress', 'awaiting_approval', 'completed_pending_verify', 'verified', 'failed', 'cancelled', 'archived') NOT NULL DEFAULT 'draft',
    `assignee_type` ENUM('unassigned', 'human', 'ai_employee') NOT NULL DEFAULT 'unassigned',
    `assignee_user_id` VARCHAR(36) NULL,
    `assignee_ai_employee_id` VARCHAR(36) NULL,
    `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
    `approval_id` VARCHAR(36) NULL,
    `deliverable_summary` TEXT NULL,
    `verification_notes` TEXT NULL,
    `verified_by_user_id` VARCHAR(36) NULL,
    `verified_at` DATETIME NULL,
    `due_at` DATETIME NULL,
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hpt_task_code` (`task_code`),
    KEY `idx_hpt_project_status` (`project_id`, `status`, `priority`),
    KEY `idx_hpt_dept_status` (`department_code`, `country_code`, `status`),
    KEY `idx_hpt_assignee` (`assignee_type`, `assignee_user_id`, `assignee_ai_employee_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_task_dependencies` (
    `id` VARCHAR(36) NOT NULL,
    `task_id` VARCHAR(36) NOT NULL,
    `depends_on_task_id` VARCHAR(36) NOT NULL,
    `dependency_type` ENUM('finish_to_start', 'approval_gate') NOT NULL DEFAULT 'finish_to_start',
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_htd_edge` (`task_id`, `depends_on_task_id`),
    KEY `idx_htd_upstream` (`depends_on_task_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_task_comments` (
    `id` VARCHAR(36) NOT NULL,
    `task_id` VARCHAR(36) NOT NULL,
    `author_type` ENUM('human', 'ai_employee', 'system') NOT NULL DEFAULT 'human',
    `author_user_id` VARCHAR(36) NULL,
    `author_ai_employee_id` VARCHAR(36) NULL,
    `comment_text` TEXT NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_htc_task_time` (`task_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_task_attachments` (
    `id` VARCHAR(36) NOT NULL,
    `task_id` VARCHAR(36) NOT NULL,
    `file_name` VARCHAR(255) NOT NULL,
    `artifact_type` VARCHAR(64) NOT NULL DEFAULT 'report',
    `storage_ref` VARCHAR(500) NOT NULL,
    `sha256_checksum` VARCHAR(64) NULL,
    `uploaded_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hta_task` (`task_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_task_execution_runs` (
    `id` VARCHAR(36) NOT NULL,
    `task_id` VARCHAR(36) NOT NULL,
    `ai_employee_id` VARCHAR(36) NULL,
    `model_id` VARCHAR(36) NULL,
    `model_name` VARCHAR(160) NULL,
    `prompt_summary` TEXT NULL,
    `output_summary` LONGTEXT NULL,
    `citations_json` JSON NULL,
    `estimated_cost_usd` DECIMAL(12, 6) NOT NULL DEFAULT 0.000000,
    `status` ENUM('queued', 'running', 'completed', 'failed', 'blocked') NOT NULL DEFAULT 'completed',
    `triggered_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hter_task_time` (`task_id`, `created_at`),
    KEY `idx_hter_ai_emp` (`ai_employee_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
