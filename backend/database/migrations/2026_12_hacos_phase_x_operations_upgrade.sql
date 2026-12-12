-- HAMBAKTECH HACOS Phase X — Production Operations & Continuous Improvement (Upgrade)
-- MySQL 8.0+ strictly additive migration.
-- Reuses existing `hacos_approvals` and `hacos_audit_events`. Zero duplicate wallets/ledgers/users/tasks.

CREATE TABLE IF NOT EXISTS `hacos_ops_incidents` (
  `id` VARCHAR(36) NOT NULL,
  `incident_code` VARCHAR(64) NOT NULL,
  `title` VARCHAR(180) NOT NULL,
  `severity` ENUM('sev1', 'sev2', 'sev3', 'sev4') NOT NULL DEFAULT 'sev3',
  `status` ENUM('open', 'investigating', 'mitigated', 'resolved', 'closed') NOT NULL DEFAULT 'open',
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'OPS',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `affected_component` VARCHAR(120) NOT NULL,
  `summary` TEXT NOT NULL,
  `postmortem_id` VARCHAR(36) NULL,
  `postmortem_required` TINYINT(1) NOT NULL DEFAULT 0,
  `opened_by_user_id` VARCHAR(36) NULL,
  `resolved_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hoi_code` (`incident_code`),
  KEY `idx_hoi_sev_status` (`severity`, `status`),
  KEY `idx_hoi_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_ops_postmortems` (
  `id` VARCHAR(36) NOT NULL,
  `postmortem_code` VARCHAR(64) NOT NULL,
  `incident_id` VARCHAR(36) NOT NULL,
  `title` VARCHAR(180) NOT NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'OPS',
  `root_cause_summary` TEXT NOT NULL,
  `impact_summary` TEXT NOT NULL,
  `action_items_json` JSON NOT NULL,
  `blameless_verified` TINYINT(1) NOT NULL DEFAULT 1,
  `status` ENUM('draft', 'review', 'published') NOT NULL DEFAULT 'published',
  `author_user_id` VARCHAR(36) NULL,
  `published_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hop_code` (`postmortem_code`),
  KEY `idx_hop_incident` (`incident_id`),
  KEY `idx_hop_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_change_records` (
  `id` VARCHAR(36) NOT NULL,
  `change_code` VARCHAR(64) NOT NULL,
  `title` VARCHAR(180) NOT NULL,
  `change_type` ENUM('config', 'migration', 'deployment', 'security_patch', 'ai_policy') NOT NULL DEFAULT 'config',
  `target_environment` ENUM('local', 'staging', 'production') NOT NULL DEFAULT 'staging',
  `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
  `rollback_plan` TEXT NOT NULL,
  `verification_evidence` TEXT NULL,
  `approval_id` VARCHAR(36) NULL,
  `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
  `approval_status` ENUM('not_required', 'pending', 'approved', 'rejected') NOT NULL DEFAULT 'not_required',
  `status` ENUM('draft', 'pending_approval', 'approved', 'executed', 'rolled_back', 'rejected') NOT NULL DEFAULT 'draft',
  `requested_by_user_id` VARCHAR(36) NULL,
  `executed_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hcr_code` (`change_code`),
  KEY `idx_hcr_env_status` (`target_environment`, `status`),
  KEY `idx_hcr_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_release_records` (
  `id` VARCHAR(36) NOT NULL,
  `release_code` VARCHAR(64) NOT NULL,
  `version_tag` VARCHAR(64) NOT NULL,
  `target_environment` ENUM('staging', 'production') NOT NULL DEFAULT 'staging',
  `change_record_id` VARCHAR(36) NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
  `test_suite_summary` TEXT NOT NULL,
  `tests_passed_count` INT NOT NULL DEFAULT 0,
  `tests_failed_count` INT NOT NULL DEFAULT 0,
  `rollback_snapshot_ref` VARCHAR(160) NULL,
  `status` ENUM('prepared', 'staged', 'verified', 'approved', 'released', 'rolled_back') NOT NULL DEFAULT 'prepared',
  `released_by_user_id` VARCHAR(36) NULL,
  `released_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hrr_code` (`release_code`),
  KEY `idx_hrr_env_status` (`target_environment`, `status`),
  KEY `idx_hrr_change` (`change_record_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_periodic_reviews` (
  `id` VARCHAR(36) NOT NULL,
  `review_code` VARCHAR(64) NOT NULL,
  `review_type` ENUM('access_audit', 'ai_provider_audit', 'backup_restore_drill', 'cost_efficiency', 'security_posture') NOT NULL DEFAULT 'access_audit',
  `title` VARCHAR(180) NOT NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'OPS',
  `owner_role` VARCHAR(64) NOT NULL DEFAULT 'chief_of_staff',
  `cadence_days` INT NOT NULL DEFAULT 30,
  `last_completed_at` DATETIME NULL,
  `next_due_at` DATETIME NOT NULL,
  `status` ENUM('scheduled', 'due_soon', 'overdue', 'completed') NOT NULL DEFAULT 'scheduled',
  `findings_notes` TEXT NULL,
  `completed_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hpr_code` (`review_code`),
  KEY `idx_hpr_type_status` (`review_type`, `status`),
  KEY `idx_hpr_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed 3 baseline continuous improvement & operational readiness reviews
INSERT IGNORE INTO `hacos_periodic_reviews`
(`id`, `review_code`, `review_type`, `title`, `department_code`, `owner_role`, `cadence_days`, `next_due_at`, `status`, `findings_notes`)
VALUES
('hpr_access_90d', 'REV-ACCESS-90D', 'access_audit', 'Quarterly RBAC, CEO Lock & Privileged Scope Review', 'SEC', 'auditor', 90, DATE_ADD(NOW(), INTERVAL 30 DAY), 'scheduled', 'Verify zero non-CEO privilege escalation and revoke stale role overrides.'),
('hpr_ai_30d', 'REV-AIPROV-30D', 'ai_provider_audit', 'Monthly AI Provider Cost, Circuit Breaker & DLP Gate Audit', 'TECH', 'chief_of_staff', 30, DATE_ADD(NOW(), INTERVAL 14 DAY), 'scheduled', 'Inspect provider error rates, Runware lock posture, and vendor PII blocking.'),
('hpr_backup_14d', 'REV-BACKUP-14D', 'backup_restore_drill', 'Bi-Weekly Staging MySQL Backup & Rollback Restore Verification', 'OPS', 'dept_head', 14, DATE_ADD(NOW(), INTERVAL 7 DAY), 'scheduled', 'Confirm reversible migration rollback scripts restore cleanly on disposable DB.');
