-- Phase AA Rollback Migration: cleanly reverts Phase AA additive changes without affecting core tables

DROP TABLE IF EXISTS `hacos_notification_logs`;

SET @cs_col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cs_reply_drafts' AND COLUMN_NAME = 'model_id'
);
SET @cs_ddl := IF(@cs_col_exists > 0,
  'ALTER TABLE `hacos_cs_reply_drafts`
     DROP COLUMN `estimated_cost_usd`,
     DROP COLUMN `generation_mode`,
     DROP COLUMN `request_id`,
     DROP COLUMN `model_name`,
     DROP COLUMN `model_id`',
  'SELECT 1'
);
PREPARE cs_rb_stmt FROM @cs_ddl;
EXECUTE cs_rb_stmt;
DEALLOCATE PREPARE cs_rb_stmt;

SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_task_execution_runs' AND COLUMN_NAME = 'provider_id'
);
SET @ddl := IF(@col_exists > 0,
  'ALTER TABLE `hacos_task_execution_runs`
     DROP KEY `idx_hter_req`,
     DROP KEY `uq_hter_idem_key`,
     DROP COLUMN `error_message`,
     DROP COLUMN `error_code`,
     DROP COLUMN `latency_ms`,
     DROP COLUMN `cost_basis`,
     DROP COLUMN `actual_cost_usd`,
     DROP COLUMN `tokens_used`,
     DROP COLUMN `output_tokens`,
     DROP COLUMN `input_tokens`,
     DROP COLUMN `idempotency_key`,
     DROP COLUMN `request_id`,
     DROP COLUMN `provider_id`',
  'SELECT 1'
);
PREPARE rb_stmt FROM @ddl;
EXECUTE rb_stmt;
DEALLOCATE PREPARE rb_stmt;

UPDATE `hacos_project_tasks`
SET `status` = 'failed'
WHERE `status` IN ('revision_requested', 'rejected');

ALTER TABLE `hacos_project_tasks`
  MODIFY COLUMN `status` ENUM(
    'draft',
    'queued',
    'blocked',
    'assigned',
    'in_progress',
    'awaiting_approval',
    'completed_pending_verify',
    'verified',
    'failed',
    'cancelled',
    'archived'
  ) NOT NULL DEFAULT 'draft';

UPDATE `hacos_ai_identity_registry`
SET `status` = 'inactive'
WHERE `status` IN ('active', 'suspended');

ALTER TABLE `hacos_ai_identity_registry`
  MODIFY COLUMN `status` ENUM(
    'locked_phase_d',
    'inactive',
    'retired'
  ) NOT NULL DEFAULT 'locked_phase_d';
