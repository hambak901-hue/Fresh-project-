-- HAMBAKTECH HACOS Phase R — Customer Developer Portal & Interactive API Docs (Upgrade)
-- MySQL 8.0+ additive migration. ZERO duplicate users/wallets/ledgers.

CREATE TABLE IF NOT EXISTS `hacos_developer_portal_profiles` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `api_account_id` VARCHAR(36) NULL,
  `organization_name` VARCHAR(160) NULL,
  `website_url` VARCHAR(255) NULL,
  `primary_use_case` VARCHAR(255) NULL,
  `technical_contact_email` VARCHAR(191) NULL,
  `webhook_default_url` VARCHAR(255) NULL,
  `terms_version` VARCHAR(32) NOT NULL DEFAULT '2026-12-v1',
  `terms_accepted_at` DATETIME NULL,
  `onboarding_step` ENUM('profile', 'terms', 'sandbox_app', 'ready') NOT NULL DEFAULT 'profile',
  `portal_status` ENUM('pending', 'sandbox_active', 'production_requested', 'suspended') NOT NULL DEFAULT 'pending',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hdpp_user` (`user_id`),
  KEY `idx_hdpp_acct` (`api_account_id`),
  KEY `idx_hdpp_status` (`portal_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_developer_doc_feedback` (
  `id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `endpoint_key` VARCHAR(120) NULL,
  `rating` TINYINT NOT NULL,
  `category` ENUM('clarity', 'accuracy', 'bug_report', 'feature_request', 'support') NOT NULL DEFAULT 'clarity',
  `comment` TEXT NULL,
  `support_ticket_id` VARCHAR(36) NULL,
  `status` ENUM('open', 'reviewed', 'resolved') NOT NULL DEFAULT 'open',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_hddf_user` (`user_id`),
  KEY `idx_hddf_endpoint` (`endpoint_key`),
  KEY `idx_hddf_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
