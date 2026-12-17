-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AB NATURAL LANGUAGE EXECUTIVE COMMUNICATION & APPROVALS (UPGRADE)
-- Strictly additive & idempotent for MySQL 8.0+
-- ============================================================================

-- 1. Extend hacos_approvals.status with 'clarification_requested' for plain-English approval Q&A
ALTER TABLE `hacos_approvals`
  MODIFY COLUMN `status` ENUM(
    'pending',
    'clarification_requested',
    'approved',
    'rejected',
    'cancelled',
    'expired',
    'executed',
    'failed'
  ) NOT NULL DEFAULT 'pending';

-- 2. Add 8-point plain-English summary & natural-language decision audit columns to hacos_approvals
SET @ha_col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_approvals' AND COLUMN_NAME = 'plain_summary_json'
);
SET @ha_ddl := IF(@ha_col_exists = 0,
  'ALTER TABLE `hacos_approvals`
     ADD COLUMN `plain_summary_json` JSON NULL AFTER `reason`,
     ADD COLUMN `decision_channel` VARCHAR(32) NOT NULL DEFAULT ''queue_ui'' AFTER `decision_note`,
     ADD COLUMN `original_phrase` TEXT NULL AFTER `decision_channel`,
     ADD COLUMN `interpreted_action` VARCHAR(64) NULL AFTER `original_phrase`,
     ADD COLUMN `decision_language` VARCHAR(24) NOT NULL DEFAULT ''en'' AFTER `interpreted_action`,
     ADD COLUMN `clarification_question` TEXT NULL AFTER `decision_language`,
     ADD COLUMN `clarification_response` TEXT NULL AFTER `clarification_question`',
  'SELECT 1'
);
PREPARE ha_stmt FROM @ha_ddl;
EXECUTE ha_stmt;
DEALLOCATE PREPARE ha_stmt;

-- 3. Add multilingual & structured plain-English action card columns to hacos_cos_messages
SET @hcm_col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_messages' AND COLUMN_NAME = 'detected_language'
);
SET @hcm_ddl := IF(@hcm_col_exists = 0,
  'ALTER TABLE `hacos_cos_messages`
     ADD COLUMN `detected_language` VARCHAR(24) NOT NULL DEFAULT ''en'' AFTER `model_invocation_status`,
     ADD COLUMN `response_language` VARCHAR(24) NOT NULL DEFAULT ''en'' AFTER `detected_language`,
     ADD COLUMN `intent_key` VARCHAR(64) NULL AFTER `response_language`,
     ADD COLUMN `action_preview_json` JSON NULL AFTER `tool_trace_json`',
  'SELECT 1'
);
PREPARE hcm_stmt FROM @hcm_ddl;
EXECUTE hcm_stmt;
DEALLOCATE PREPARE hcm_stmt;

SET @hcm_seq_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_messages' AND COLUMN_NAME = 'seq_no'
);
SET @hcm_seq_ddl := IF(@hcm_seq_exists = 0,
  'ALTER TABLE `hacos_cos_messages`
     ADD COLUMN `seq_no` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
     ADD UNIQUE KEY `uq_hcm_seq` (`seq_no`),
     ADD KEY `idx_hcm_thread_order` (`thread_id`, `created_at`, `seq_no`)',
  'SELECT 1'
);
PREPARE hcm_seq_stmt FROM @hcm_seq_ddl;
EXECUTE hcm_seq_stmt;
DEALLOCATE PREPARE hcm_seq_stmt;
