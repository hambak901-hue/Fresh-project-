-- ============================================================================
-- HAMBAKTECH HACOS — PHASE I CHIEF OF STAFF & CEO COMMAND CENTRE (UPGRADE)
-- Strictly additive MySQL 8.0 DDL (InnoDB / utf8mb4_unicode_ci)
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_cos_threads` (
    `id` VARCHAR(36) NOT NULL,
    `thread_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `department_scope` VARCHAR(24) NOT NULL DEFAULT '*',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `brief_mode` ENUM('interactive', 'advisory', 'daily_brief', 'weekly_brief', 'monthly_brief', 'risk_review', 'incident_triage') NOT NULL DEFAULT 'interactive',
    `status` ENUM('active', 'archived') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `last_message_at` DATETIME NULL,
    `message_count` INT NOT NULL DEFAULT 0,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hct_thread_code` (`thread_code`),
    KEY `idx_hct_scope_status` (`department_scope`, `country_code`, `status`),
    KEY `idx_hct_creator` (`created_by_user_id`, `last_message_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_cos_messages` (
    `id` VARCHAR(36) NOT NULL,
    `thread_id` VARCHAR(36) NOT NULL,
    `sender_role` ENUM('executive', 'chief_of_staff', 'system') NOT NULL DEFAULT 'executive',
    `sender_user_id` VARCHAR(36) NULL,
    `message_text` LONGTEXT NOT NULL,
    `routing_mode` VARCHAR(48) NOT NULL DEFAULT 'hybrid',
    `model_used` VARCHAR(160) NULL,
    `model_invocation_status` VARCHAR(48) NOT NULL DEFAULT 'grounded_synthesis',
    `verified_facts_json` JSON NULL,
    `missing_data_gaps_json` JSON NULL,
    `recommended_actions_json` JSON NULL,
    `citations_json` JSON NULL,
    `tool_trace_json` JSON NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hcm_thread_time` (`thread_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_executive_briefs` (
    `id` VARCHAR(36) NOT NULL,
    `brief_code` VARCHAR(64) NOT NULL,
    `period_type` ENUM('daily', 'weekly', 'monthly', 'ad_hoc') NOT NULL DEFAULT 'daily',
    `period_label` VARCHAR(64) NOT NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `department_scope` VARCHAR(24) NOT NULL DEFAULT '*',
    `generated_by_user_id` VARCHAR(36) NOT NULL,
    `executive_summary` LONGTEXT NOT NULL,
    `verified_facts_json` JSON NULL,
    `missing_reports_json` JSON NULL,
    `active_alerts_snapshot_json` JSON NULL,
    `recommended_actions_json` JSON NULL,
    `citations_json` JSON NULL,
    `model_used` VARCHAR(160) NULL,
    `status` ENUM('draft', 'published', 'generated', 'reviewed', 'archived') NOT NULL DEFAULT 'published',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_heb_brief_code` (`brief_code`),
    KEY `idx_heb_period` (`period_type`, `period_label`, `country_code`),
    KEY `idx_heb_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_department_tasks` (
    `id` VARCHAR(36) NOT NULL,
    `task_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `description` TEXT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `priority` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `status` ENUM('open', 'in_progress', 'blocked', 'awaiting_approval', 'escalated', 'completed', 'cancelled') NOT NULL DEFAULT 'open',
    `assigned_to_user_id` VARCHAR(36) NULL,
    `assigned_ai_employee_id` VARCHAR(36) NULL,
    `due_at` DATETIME NULL,
    `approval_id` VARCHAR(36) NULL,
    `escalation_reason` VARCHAR(500) NULL,
    `resolution_notes` TEXT NULL,
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `completed_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdt_task_code` (`task_code`),
    KEY `idx_hdt_dept_status` (`department_code`, `country_code`, `status`, `priority`),
    KEY `idx_hdt_due` (`status`, `due_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_department_reports` (
    `id` VARCHAR(36) NOT NULL,
    `report_code` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `period_type` ENUM('daily', 'weekly', 'monthly') NOT NULL DEFAULT 'daily',
    `period_label` VARCHAR(64) NOT NULL,
    `summary` TEXT NOT NULL,
    `kpi_highlights_json` JSON NULL,
    `blockers_json` JSON NULL,
    `risk_status` ENUM('green', 'amber', 'red') NOT NULL DEFAULT 'green',
    `submitted_by_user_id` VARCHAR(36) NOT NULL,
    `submitted_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdr_report_code` (`report_code`),
    KEY `idx_hdr_dept_period` (`department_code`, `period_type`, `period_label`, `country_code`),
    KEY `idx_hdr_submitted` (`submitted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_executive_decisions` (
    `id` VARCHAR(36) NOT NULL,
    `decision_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `decision_summary` TEXT NOT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `status` ENUM('proposed', 'awaiting_approval', 'approved', 'rejected', 'executed') NOT NULL DEFAULT 'proposed',
    `approval_id` VARCHAR(36) NULL,
    `payload_snapshot_json` JSON NULL,
    `decided_by_user_id` VARCHAR(36) NULL,
    `decided_at` DATETIME NULL,
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hed_decision_code` (`decision_code`),
    KEY `idx_hed_dept_status` (`department_code`, `status`, `risk_level`),
    KEY `idx_hed_approval` (`approval_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_executive_alerts` (
    `id` VARCHAR(36) NOT NULL,
    `alert_code` VARCHAR(64) NOT NULL,
    `source_module` VARCHAR(64) NOT NULL DEFAULT 'command_centre',
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `severity` ENUM('info', 'warning', 'high', 'critical') NOT NULL DEFAULT 'warning',
    `title` VARCHAR(200) NOT NULL,
    `details` TEXT NULL,
    `status` ENUM('open', 'acknowledged', 'resolved') NOT NULL DEFAULT 'open',
    `acknowledged_by_user_id` VARCHAR(36) NULL,
    `acknowledged_at` DATETIME NULL,
    `resolved_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hea_alert_code` (`alert_code`),
    KEY `idx_hea_status_sev` (`status`, `severity`, `department_code`),
    KEY `idx_hea_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
