-- Phase AA: AI Workforce Activation, Execution Telemetry, Idempotency & Notifications Upgrade
-- Strictly additive & idempotent for MySQL 8.0+

-- 1. Extend hacos_project_tasks.status with revision_requested & rejected for full human review lifecycle
ALTER TABLE `hacos_project_tasks`
  MODIFY COLUMN `status` ENUM(
    'draft',
    'queued',
    'blocked',
    'assigned',
    'in_progress',
    'awaiting_approval',
    'completed_pending_verify',
    'revision_requested',
    'rejected',
    'verified',
    'failed',
    'cancelled',
    'archived'
  ) NOT NULL DEFAULT 'draft';

-- 1b. Widen hacos_ai_identity_registry.status so AI employees can transition cleanly between active and suspended
ALTER TABLE `hacos_ai_identity_registry`
  MODIFY COLUMN `status` ENUM(
    'locked_phase_d',
    'inactive',
    'active',
    'suspended',
    'retired'
  ) NOT NULL DEFAULT 'locked_phase_d';

-- 2. Extend hacos_task_execution_runs with provider, request, idempotency & token/cost accounting columns
SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_task_execution_runs' AND COLUMN_NAME = 'provider_id'
);
SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `hacos_task_execution_runs`
     ADD COLUMN `provider_id` VARCHAR(36) NULL AFTER `ai_employee_id`,
     ADD COLUMN `request_id` VARCHAR(120) NULL AFTER `model_name`,
     ADD COLUMN `idempotency_key` VARCHAR(120) NULL AFTER `request_id`,
     ADD COLUMN `input_tokens` INT NOT NULL DEFAULT 0 AFTER `citations_json`,
     ADD COLUMN `output_tokens` INT NOT NULL DEFAULT 0 AFTER `input_tokens`,
     ADD COLUMN `tokens_used` INT NOT NULL DEFAULT 0 AFTER `output_tokens`,
     ADD COLUMN `actual_cost_usd` DECIMAL(12, 6) NULL AFTER `estimated_cost_usd`,
     ADD COLUMN `cost_basis` VARCHAR(32) NOT NULL DEFAULT ''estimated'' AFTER `actual_cost_usd`,
     ADD COLUMN `latency_ms` INT NOT NULL DEFAULT 0 AFTER `cost_basis`,
     ADD COLUMN `error_code` VARCHAR(64) NULL AFTER `status`,
     ADD COLUMN `error_message` VARCHAR(255) NULL AFTER `error_code`,
     ADD UNIQUE KEY `uq_hter_idem_key` (`idempotency_key`),
     ADD KEY `idx_hter_req` (`request_id`)',
  'SELECT 1'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3. Extend hacos_cs_reply_drafts with AI generation provenance & cost tracking
SET @cs_col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cs_reply_drafts' AND COLUMN_NAME = 'model_id'
);
SET @cs_ddl := IF(@cs_col_exists = 0,
  'ALTER TABLE `hacos_cs_reply_drafts`
     ADD COLUMN `model_id` VARCHAR(36) NULL AFTER `citations_json`,
     ADD COLUMN `model_name` VARCHAR(160) NULL AFTER `model_id`,
     ADD COLUMN `request_id` VARCHAR(120) NULL AFTER `model_name`,
     ADD COLUMN `generation_mode` ENUM(''ai_gateway'', ''grounded_template'', ''human_written'') NOT NULL DEFAULT ''grounded_template'' AFTER `request_id`,
     ADD COLUMN `estimated_cost_usd` DECIMAL(12, 6) NOT NULL DEFAULT 0.000000 AFTER `generation_mode`',
  'SELECT 1'
);
PREPARE cs_stmt FROM @cs_ddl;
EXECUTE cs_stmt;
DEALLOCATE PREPARE cs_stmt;

-- 4. Create hacos_notification_logs for Email/SMS/WebPush/In-App governance notification auditing
CREATE TABLE IF NOT EXISTS `hacos_notification_logs` (
  `id` VARCHAR(36) NOT NULL,
  `event_type` VARCHAR(64) NOT NULL,
  `channel` ENUM('in_app', 'email', 'sms', 'web_push') NOT NULL,
  `recipient_user_id` VARCHAR(36) NULL,
  `recipient_contact_masked` VARCHAR(120) NULL,
  `department_code` VARCHAR(24) NULL,
  `severity` ENUM('info', 'warning', 'high', 'critical') NOT NULL DEFAULT 'info',
  `title` VARCHAR(180) NOT NULL,
  `status` ENUM('sent', 'skipped', 'failed') NOT NULL DEFAULT 'sent',
  `error_message` VARCHAR(240) NULL,
  `resource_type` VARCHAR(64) NULL,
  `resource_id` VARCHAR(64) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_hnl_event_time` (`event_type`, `created_at`),
  KEY `idx_hnl_user` (`recipient_user_id`, `created_at`),
  KEY `idx_hnl_channel_status` (`channel`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
