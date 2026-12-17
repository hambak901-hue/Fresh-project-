-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AC-1 CONTINUOUS COMPANY LEARNING (UPGRADE)
-- Strictly additive & idempotent for MySQL 8.0+
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_learning_lessons` (
  `id` VARCHAR(64) NOT NULL,
  `lesson_code` VARCHAR(64) NOT NULL,
  `source_type` ENUM('ai_task_run','cos_feedback','cos_conversation','incident_resolution','customer_support','manual_lesson') NOT NULL DEFAULT 'manual_lesson',
  `source_ref_id` VARCHAR(80) NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
  `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
  `topic_key` VARCHAR(96) NULL,
  `title` VARCHAR(200) NOT NULL,
  `lesson_text` TEXT NOT NULL,
  `classification` ENUM('public','internal','confidential','restricted') NOT NULL DEFAULT 'internal',
  `audience_scope` ENUM('internal_staff','customer_approved','executive_only') NOT NULL DEFAULT 'internal_staff',
  `prompt_injection_flagged` TINYINT(1) NOT NULL DEFAULT 0,
  `pii_redacted` TINYINT(1) NOT NULL DEFAULT 0,
  `status` ENUM('pending_approval','approved_published','rejected','withdrawn') NOT NULL DEFAULT 'pending_approval',
  `published_document_id` VARCHAR(64) NULL,
  `distillation_mode` ENUM('deterministic','live_gateway') NOT NULL DEFAULT 'deterministic',
  `helpful_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `needs_revision_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_by_user_id` VARCHAR(64) NOT NULL,
  `reviewed_by_user_id` VARCHAR(64) NULL,
  `review_note` VARCHAR(500) NULL,
  `reviewed_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hll_code` (`lesson_code`),
  KEY `idx_hll_status_dept` (`status`, `department_code`),
  KEY `idx_hll_source` (`source_type`, `source_ref_id`),
  KEY `idx_hll_topic` (`topic_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
