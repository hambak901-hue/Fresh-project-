-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AC-3 CREDENTIAL ACCESS, CEO APPROVAL & MR CRIS (ADDITIVE)
-- Adds scoped credential categories, CEO-reviewed credential access requests,
-- time-bound identity grants (human_user / ai_employee / service_identity),
-- and secret-free credential usage/audit ledger.
-- Strictly additive & idempotent for MySQL 8.0+ / MariaDB 10.6+
-- Zero plaintext secrets are stored in any of these tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_credential_categories` (
  `category_key` VARCHAR(64) NOT NULL,
  `display_name` VARCHAR(120) NOT NULL,
  `description` VARCHAR(500) NOT NULL,
  `risk_tier` ENUM('low','medium','high','critical') NOT NULL DEFAULT 'high',
  `env_vars_json` JSON NOT NULL,
  `default_max_duration_minutes` INT UNSIGNED NOT NULL DEFAULT 60,
  `requires_ceo_approval` TINYINT(1) NOT NULL DEFAULT 1,
  `mr_cris_eligible` TINYINT(1) NOT NULL DEFAULT 0,
  `mr_cris_max_level` ENUM('none','metadata_only','read_status','use_only','scoped_ops') NOT NULL DEFAULT 'none',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`category_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Idempotent seed of 9 credential categories mapped strictly to env var metadata names
INSERT INTO `hacos_credential_categories`
  (`category_key`, `display_name`, `description`, `risk_tier`, `env_vars_json`, `default_max_duration_minutes`, `requires_ceo_approval`, `mr_cris_eligible`, `mr_cris_max_level`)
VALUES
  ('ai_inference', 'AI Inference & Media Providers', 'Runware AI and future inference provider API references.', 'high', '["RUNWARE_API_KEY"]', 120, 1, 1, 'scoped_ops'),
  ('identity_verification', 'NIN & BVN Identity Providers', '2SureVerify, TheGreenDome, and Veripine verification API references (diagnostic/use-only; never customer KYC edits).', 'critical', '["TWOSUREVERIFY_API_KEY","THEGREENDOME_API_KEY","VERIPINE_API_KEY"]', 60, 1, 1, 'use_only'),
  ('vtu_telecom', 'VTU & Telecom Providers', 'UlamaData and VTpass telecom API references for diagnostic checks and approved integration testing.', 'high', '["ULAMADATA_API_KEY","VTPASS_API_KEY","VTPASS_SECRET_KEY"]', 60, 1, 1, 'use_only'),
  ('messaging_email_sms', 'Email SMTP & SMS Providers', 'Authenticated SMTP and Termii SMS delivery credentials (diagnostic status & approved test sends).', 'high', '["SMTP_PASSWORD","TERMII_API_KEY"]', 60, 1, 1, 'read_status'),
  ('payment_gateway', 'Payment Gateway (Paystack)', 'Paystack checkout and webhook HMAC references (read-status/diagnostic only for AI; wallet/transfer mutations hard-blocked).', 'critical', '["PAYSTACK_SECRET_KEY","PAYSTACK_WEBHOOK_SECRET"]', 30, 1, 1, 'read_status'),
  ('staging_deploy_diag', 'Staging Diagnostics & Tooling', 'Approved staging deployment status and diagnostic integration hooks (never unrestricted shell/SFTP/SSH).', 'high', '[]', 120, 1, 1, 'scoped_ops'),
  ('database_core', 'Core Database Credentials', 'Primary MySQL database password reference (metadata/status only for MR CRIS; CEO-only raw management).', 'critical', '["DB_PASSWORD"]', 30, 1, 1, 'metadata_only'),
  ('crypto_auth', 'Signing & Encryption Keys', 'JWT signing and rest-encryption key references (metadata only for AI; rotation strictly hard-blocked).', 'critical', '["JWT_SECRET","ENCRYPTION_KEY"]', 15, 1, 1, 'metadata_only'),
  ('cron_automation', 'Scheduled Cron & Workers', 'Cron worker shared-secret reference for scheduled task verification.', 'high', '["HACOS_CRON_SECRET"]', 60, 1, 1, 'read_status')
ON DUPLICATE KEY UPDATE
  `display_name` = VALUES(`display_name`),
  `description` = VALUES(`description`),
  `risk_tier` = VALUES(`risk_tier`),
  `env_vars_json` = VALUES(`env_vars_json`),
  `default_max_duration_minutes` = VALUES(`default_max_duration_minutes`),
  `requires_ceo_approval` = VALUES(`requires_ceo_approval`),
  `mr_cris_eligible` = VALUES(`mr_cris_eligible`),
  `mr_cris_max_level` = VALUES(`mr_cris_max_level`);

CREATE TABLE IF NOT EXISTS `hacos_credential_access_requests` (
  `id` VARCHAR(36) NOT NULL,
  `request_code` VARCHAR(32) NOT NULL,
  `requester_identity_type` ENUM('human_user','ai_employee','service_identity') NOT NULL,
  `requester_identity_id` VARCHAR(64) NOT NULL,
  `requester_label` VARCHAR(160) NOT NULL,
  `requested_by_user_id` VARCHAR(36) NULL,
  `task_reference` VARCHAR(120) NOT NULL,
  `category_key` VARCHAR(64) NOT NULL,
  `secret_ref_ids_json` JSON NOT NULL,
  `justification` TEXT NOT NULL,
  `affected_system` VARCHAR(160) NOT NULL,
  `environment` ENUM('local','staging','production') NOT NULL DEFAULT 'staging',
  `requested_access_level` ENUM('metadata_only','read_status','use_only','scoped_ops') NOT NULL DEFAULT 'read_status',
  `requested_duration_minutes` INT UNSIGNED NOT NULL DEFAULT 60,
  `approved_access_level` ENUM('metadata_only','read_status','use_only','scoped_ops') NULL,
  `approved_duration_minutes` INT UNSIGNED NULL,
  `approved_secret_ref_ids_json` JSON NULL,
  `status` ENUM('pending','approved','restricted_approved','rejected','cancelled','expired') NOT NULL DEFAULT 'pending',
  `decided_by_user_id` VARCHAR(36) NULL,
  `decision_note` TEXT NULL,
  `decided_at` DATETIME NULL,
  `created_grant_id` VARCHAR(36) NULL,
  `expires_at` DATETIME NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hcar_code` (`request_code`),
  KEY `idx_hcar_status_exp` (`status`, `expires_at`),
  KEY `idx_hcar_identity` (`requester_identity_type`, `requester_identity_id`),
  KEY `idx_hcar_category` (`category_key`, `environment`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_credential_grants` (
  `id` VARCHAR(36) NOT NULL,
  `grant_code` VARCHAR(32) NOT NULL,
  `identity_type` ENUM('human_user','ai_employee','service_identity') NOT NULL,
  `identity_id` VARCHAR(64) NOT NULL,
  `identity_label` VARCHAR(160) NOT NULL,
  `department_code` VARCHAR(32) NULL,
  `category_key` VARCHAR(64) NOT NULL,
  `secret_ref_ids_json` JSON NOT NULL,
  `environment` ENUM('local','staging','production') NOT NULL DEFAULT 'staging',
  `access_level` ENUM('metadata_only','read_status','use_only','scoped_ops') NOT NULL DEFAULT 'read_status',
  `task_reference` VARCHAR(120) NULL,
  `request_id` VARCHAR(36) NULL,
  `granted_by_user_id` VARCHAR(36) NOT NULL,
  `approved_by_ceo_user_id` VARCHAR(36) NOT NULL,
  `reason` TEXT NOT NULL,
  `status` ENUM('active','revoked','expired') NOT NULL DEFAULT 'active',
  `starts_at` DATETIME NOT NULL,
  `expires_at` DATETIME NOT NULL,
  `revoked_by_user_id` VARCHAR(36) NULL,
  `revoked_reason` VARCHAR(500) NULL,
  `revoked_at` DATETIME NULL,
  `last_used_at` DATETIME NULL,
  `use_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hcg_code` (`grant_code`),
  KEY `idx_hcg_active_lookup` (`identity_type`, `identity_id`, `category_key`, `status`, `expires_at`),
  KEY `idx_hcg_status_exp` (`status`, `expires_at`),
  KEY `idx_hcg_request` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_credential_usage_logs` (
  `id` VARCHAR(36) NOT NULL,
  `grant_id` VARCHAR(36) NULL,
  `request_id` VARCHAR(36) NULL,
  `identity_type` ENUM('human_user','ai_employee','service_identity') NOT NULL,
  `identity_id` VARCHAR(64) NOT NULL,
  `identity_label` VARCHAR(160) NOT NULL,
  `actor_user_id` VARCHAR(36) NULL,
  `approver_user_id` VARCHAR(36) NULL,
  `category_key` VARCHAR(64) NOT NULL,
  `secret_ref_id` VARCHAR(128) NULL,
  `environment` ENUM('local','staging','production') NOT NULL DEFAULT 'staging',
  `operation` VARCHAR(120) NOT NULL,
  `task_reference` VARCHAR(120) NULL,
  `outcome` ENUM('allowed','denied_unapproved','denied_expired','denied_revoked','denied_scope','denied_boundary','denied_secret_exposure') NOT NULL,
  `detail_sanitized` VARCHAR(600) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_hcul_identity_time` (`identity_type`, `identity_id`, `created_at`),
  KEY `idx_hcul_grant` (`grant_id`, `created_at`),
  KEY `idx_hcul_outcome` (`outcome`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
