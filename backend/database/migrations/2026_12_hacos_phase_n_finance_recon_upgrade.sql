-- ============================================================================
-- HAMBAKTECH HACOS — PHASE N FINANCE & RECONCILIATION GOVERNANCE (UPGRADE)
-- Strictly additive MySQL 8.0 DDL (InnoDB / utf8mb4_unicode_ci)
-- Integrates directly with authoritative AccountingReconciliationService without duplicating ledgers.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_finance_discrepancies` (
    `id` VARCHAR(36) NOT NULL,
    `discrepancy_code` VARCHAR(64) NOT NULL,
    `source_check` VARCHAR(80) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'high',
    `classification` VARCHAR(64) NOT NULL DEFAULT 'unresolved',
    `amount_ngn` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    `description` TEXT NOT NULL,
    `reference_entity` VARCHAR(120) NULL,
    `status` ENUM('open', 'investigating', 'proposal_submitted', 'resolved', 'dismissed') NOT NULL DEFAULT 'open',
    `linked_task_id` VARCHAR(36) NULL,
    `detected_by_user_id` VARCHAR(36) NULL,
    `resolved_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hfd_code` (`discrepancy_code`),
    KEY `idx_hfd_status_sev` (`status`, `severity`, `department_code`),
    KEY `idx_hfd_task` (`linked_task_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_finance_correction_proposals` (
    `id` VARCHAR(36) NOT NULL,
    `proposal_code` VARCHAR(64) NOT NULL,
    `discrepancy_id` VARCHAR(36) NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `adjustment_type` VARCHAR(64) NOT NULL,
    `account_code` VARCHAR(64) NOT NULL,
    `amount_ngn` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    `rationale` TEXT NOT NULL,
    `payload_snapshot_json` JSON NULL,
    `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 3,
    `approval_id` VARCHAR(36) NULL,
    `accounting_adjustment_id` VARCHAR(36) NULL,
    `status` ENUM('awaiting_approval', 'approved', 'rejected', 'executed') NOT NULL DEFAULT 'awaiting_approval',
    `proposed_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hfcp_code` (`proposal_code`),
    KEY `idx_hfcp_status` (`status`, `department_code`),
    KEY `idx_hfcp_approval` (`approval_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_finance_audit_briefs` (
    `id` VARCHAR(36) NOT NULL,
    `brief_code` VARCHAR(64) NOT NULL,
    `period_label` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `summary_text` LONGTEXT NOT NULL,
    `metrics_snapshot_json` JSON NOT NULL,
    `discrepancy_count` INT NOT NULL DEFAULT 0,
    `ai_budget_usd_used` DECIMAL(12, 4) NOT NULL DEFAULT 0.0000,
    `generated_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hfab_code` (`brief_code`),
    KEY `idx_hfab_period` (`period_label`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
