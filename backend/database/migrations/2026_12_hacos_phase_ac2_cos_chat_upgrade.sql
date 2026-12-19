-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AC-2 CEO–CHIEF OF STAFF CHAT UPGRADE (ADDITIVE)
-- Adds CEO-only thread privacy flag, idempotent client_message_id dedupe,
-- attachment/link metadata columns on messages, and hacos_cos_attachments table.
-- Strictly additive & idempotent for MySQL 8.0+ / MariaDB 10.6+
-- Preserves all existing threads, messages, users, and permissions.
-- ============================================================================

-- 1. Add is_private column to hacos_cos_threads (defaults to 1 = CEO/owner private)
SET @col_priv_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_threads' AND COLUMN_NAME = 'is_private'
);
SET @ddl_priv := IF(@col_priv_exists = 0,
  'ALTER TABLE `hacos_cos_threads`
     ADD COLUMN `is_private` TINYINT(1) NOT NULL DEFAULT 1 AFTER `brief_mode`,
     ADD KEY `idx_hct_private_creator` (`is_private`, `created_by_user_id`)',
  'SELECT 1'
);
PREPARE stmt_priv FROM @ddl_priv;
EXECUTE stmt_priv;
DEALLOCATE PREPARE stmt_priv;

-- 2. Add client_message_id, attachments_json, and submitted_urls_json to hacos_cos_messages
SET @col_cmid_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_messages' AND COLUMN_NAME = 'client_message_id'
);
SET @ddl_cmid := IF(@col_cmid_exists = 0,
  'ALTER TABLE `hacos_cos_messages`
     ADD COLUMN `client_message_id` VARCHAR(80) NULL AFTER `sender_user_id`,
     ADD COLUMN `attachments_json` JSON NULL AFTER `action_preview_json`,
     ADD COLUMN `submitted_urls_json` JSON NULL AFTER `attachments_json`,
     ADD UNIQUE KEY `uq_hcm_thread_client_msg` (`thread_id`, `client_message_id`)',
  'SELECT 1'
);
PREPARE stmt_cmid FROM @ddl_cmid;
EXECUTE stmt_cmid;
DEALLOCATE PREPARE stmt_cmid;

-- 3. Create hacos_cos_attachments table (files stored outside webroot via private_storage_v1)
CREATE TABLE IF NOT EXISTS `hacos_cos_attachments` (
  `id` VARCHAR(36) NOT NULL,
  `thread_id` VARCHAR(36) NOT NULL,
  `message_id` VARCHAR(36) NULL,
  `uploaded_by_user_id` VARCHAR(36) NOT NULL,
  `original_filename` VARCHAR(255) NOT NULL,
  `storage_root_key` VARCHAR(48) NOT NULL DEFAULT 'private_storage_v1',
  `relative_path` VARCHAR(255) NOT NULL,
  `mime_type` VARCHAR(120) NOT NULL,
  `extension` VARCHAR(24) NOT NULL,
  `file_category` ENUM('image','pdf','document','spreadsheet','text','audio','video','archive') NOT NULL,
  `size_bytes` BIGINT UNSIGNED NOT NULL,
  `sha256_hash` CHAR(64) NOT NULL,
  `extraction_status` ENUM('processing','ready','partial','unsupported','failed') NOT NULL DEFAULT 'processing',
  `extracted_text` LONGTEXT NULL,
  `metadata_json` JSON NULL,
  `error_message` VARCHAR(500) NULL,
  `is_deleted` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_hca_thread_msg` (`thread_id`, `message_id`, `is_deleted`),
  KEY `idx_hca_uploader` (`uploaded_by_user_id`, `created_at`),
  KEY `idx_hca_sha` (`sha256_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
