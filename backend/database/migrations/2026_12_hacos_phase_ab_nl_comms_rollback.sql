-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AB NATURAL LANGUAGE EXECUTIVE COMMUNICATION & APPROVALS (ROLLBACK)
-- Cleanly reverts Phase AB additive columns and status enum without dropping core tables
-- ============================================================================

SET @hcm_seq_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_messages' AND COLUMN_NAME = 'seq_no'
);
SET @hcm_seq_rb_ddl := IF(@hcm_seq_exists > 0,
  'ALTER TABLE `hacos_cos_messages`
     DROP INDEX `idx_hcm_thread_order`,
     DROP INDEX `uq_hcm_seq`,
     DROP COLUMN `seq_no`',
  'SELECT 1'
);
PREPARE hcm_seq_rb_stmt FROM @hcm_seq_rb_ddl;
EXECUTE hcm_seq_rb_stmt;
DEALLOCATE PREPARE hcm_seq_rb_stmt;

SET @hcm_col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_messages' AND COLUMN_NAME = 'detected_language'
);
SET @hcm_ddl := IF(@hcm_col_exists > 0,
  'ALTER TABLE `hacos_cos_messages`
     DROP COLUMN `action_preview_json`,
     DROP COLUMN `intent_key`,
     DROP COLUMN `response_language`,
     DROP COLUMN `detected_language`',
  'SELECT 1'
);
PREPARE hcm_rb_stmt FROM @hcm_ddl;
EXECUTE hcm_rb_stmt;
DEALLOCATE PREPARE hcm_rb_stmt;

SET @ha_col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_approvals' AND COLUMN_NAME = 'plain_summary_json'
);
SET @ha_ddl := IF(@ha_col_exists > 0,
  'ALTER TABLE `hacos_approvals`
     DROP COLUMN `clarification_response`,
     DROP COLUMN `clarification_question`,
     DROP COLUMN `decision_language`,
     DROP COLUMN `interpreted_action`,
     DROP COLUMN `original_phrase`,
     DROP COLUMN `decision_channel`,
     DROP COLUMN `plain_summary_json`',
  'SELECT 1'
);
PREPARE ha_rb_stmt FROM @ha_ddl;
EXECUTE ha_rb_stmt;
DEALLOCATE PREPARE ha_rb_stmt;

UPDATE `hacos_approvals`
SET `status` = 'pending'
WHERE `status` = 'clarification_requested';

ALTER TABLE `hacos_approvals`
  MODIFY COLUMN `status` ENUM(
    'pending',
    'approved',
    'rejected',
    'cancelled',
    'expired',
    'executed',
    'failed'
  ) NOT NULL DEFAULT 'pending';
