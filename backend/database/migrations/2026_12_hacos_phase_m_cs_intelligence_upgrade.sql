-- ============================================================================
-- HAMBAKTECH HACOS — PHASE M CUSTOMER SERVICE INTELLIGENCE (UPGRADE)
-- Strictly additive MySQL 8.0 DDL (InnoDB / utf8mb4_unicode_ci)
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_cs_ticket_analyses` (
    `id` VARCHAR(36) NOT NULL,
    `ticket_id` VARCHAR(64) NOT NULL,
    `ticket_reference` VARCHAR(64) NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'CS',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `intent_category` VARCHAR(80) NOT NULL,
    `sentiment` ENUM('calm', 'concerned', 'frustrated', 'urgent') NOT NULL DEFAULT 'concerned',
    `sla_risk` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `masked_customer_label` VARCHAR(120) NOT NULL,
    `grounded_summary` TEXT NOT NULL,
    `citations_json` JSON NULL,
    `analyzed_by_user_id` VARCHAR(36) NULL,
    `analyzed_by_ai_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hcta_ticket` (`ticket_id`, `created_at`),
    KEY `idx_hcta_risk` (`sla_risk`, `department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_cs_reply_drafts` (
    `id` VARCHAR(36) NOT NULL,
    `draft_code` VARCHAR(64) NOT NULL,
    `ticket_id` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'CS',
    `draft_text` LONGTEXT NOT NULL,
    `citations_json` JSON NULL,
    `requires_human_review` TINYINT(1) NOT NULL DEFAULT 1,
    `status` ENUM('pending_approval', 'approved_sent', 'rejected', 'superseded') NOT NULL DEFAULT 'pending_approval',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_by_ai_id` VARCHAR(36) NULL,
    `reviewed_by_user_id` VARCHAR(36) NULL,
    `review_notes` VARCHAR(500) NULL,
    `reviewed_at` DATETIME NULL,
    `dispatched_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcrd_code` (`draft_code`),
    KEY `idx_hcrd_ticket_status` (`ticket_id`, `status`),
    KEY `idx_hcrd_status` (`status`, `department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_cs_escalations` (
    `id` VARCHAR(36) NOT NULL,
    `escalation_code` VARCHAR(64) NOT NULL,
    `ticket_id` VARCHAR(64) NOT NULL,
    `from_department_code` VARCHAR(24) NOT NULL DEFAULT 'CS',
    `target_department_code` VARCHAR(24) NOT NULL,
    `severity` ENUM('medium', 'high', 'critical') NOT NULL DEFAULT 'high',
    `reason` TEXT NOT NULL,
    `linked_alert_id` VARCHAR(36) NULL,
    `linked_task_id` VARCHAR(36) NULL,
    `status` ENUM('open', 'acknowledged', 'resolved') NOT NULL DEFAULT 'open',
    `escalated_by_user_id` VARCHAR(36) NOT NULL,
    `resolved_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcse_code` (`escalation_code`),
    KEY `idx_hcse_target_status` (`target_department_code`, `status`, `severity`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
