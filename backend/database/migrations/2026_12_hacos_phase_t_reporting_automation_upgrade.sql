-- HAMBAKTECH HACOS Phase T — Reporting, Schedules & Automation (Upgrade)
-- MySQL 8.0+ additive migration.
-- ZERO duplicate wallet, transaction, payment, customer, or task tables.

CREATE TABLE IF NOT EXISTS `hacos_report_definitions` (
  `id` VARCHAR(36) NOT NULL,
  `definition_code` VARCHAR(64) NOT NULL,
  `title` VARCHAR(160) NOT NULL,
  `audience` ENUM('executive', 'department', 'finance', 'operations', 'compliance', 'technology') NOT NULL DEFAULT 'executive',
  `cadence` ENUM('daily', 'weekly', 'monthly', 'event_driven', 'custom') NOT NULL DEFAULT 'daily',
  `department_code` VARCHAR(32) NULL,
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `selected_metrics_json` JSON NOT NULL,
  `recipients_json` JSON NULL,
  `export_formats_json` JSON NOT NULL,
  `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
  `created_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hrd_code` (`definition_code`),
  KEY `idx_hrd_dept` (`department_code`),
  KEY `idx_hrd_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_reports` (
  `id` VARCHAR(36) NOT NULL,
  `report_code` VARCHAR(64) NOT NULL,
  `definition_id` VARCHAR(36) NULL,
  `title` VARCHAR(180) NOT NULL,
  `report_type` ENUM('executive_daily', 'executive_weekly', 'executive_monthly', 'department_report', 'event_driven', 'custom_builder') NOT NULL DEFAULT 'executive_daily',
  `audience` ENUM('executive', 'department', 'finance', 'operations', 'compliance', 'technology') NOT NULL DEFAULT 'executive',
  `department_code` VARCHAR(32) NULL,
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `period_key` VARCHAR(32) NOT NULL,
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
  `summary_markdown` MEDIUMTEXT NOT NULL,
  `metrics_snapshot_json` JSON NOT NULL,
  `citations_json` JSON NOT NULL,
  `missing_data_flags_json` JSON NOT NULL,
  `schedule_id` VARCHAR(36) NULL,
  `generated_by_user_id` VARCHAR(36) NULL,
  `generated_by_name` VARCHAR(120) NULL,
  `export_count` INT NOT NULL DEFAULT 0,
  `last_exported_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hr_code` (`report_code`),
  KEY `idx_hr_def` (`definition_id`),
  KEY `idx_hr_dept_period` (`department_code`, `period_key`),
  KEY `idx_hr_type` (`report_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_automation_schedules` (
  `id` VARCHAR(36) NOT NULL,
  `schedule_code` VARCHAR(64) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `schedule_kind` ENUM('report_generation', 'workflow_trigger', 'compliance_check') NOT NULL DEFAULT 'report_generation',
  `target_id` VARCHAR(64) NOT NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `cadence` ENUM('daily', 'weekly', 'monthly', 'interval_minutes', 'event_driven') NOT NULL DEFAULT 'daily',
  `cron_expression` VARCHAR(64) NOT NULL DEFAULT '0 8 * * *',
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
  `run_hour` TINYINT UNSIGNED NOT NULL DEFAULT 8,
  `run_minute` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `day_of_week` TINYINT UNSIGNED NULL,
  `day_of_month` TINYINT UNSIGNED NULL,
  `interval_minutes` INT NULL,
  `missed_job_policy` ENUM('run_once_catchup', 'skip_to_next') NOT NULL DEFAULT 'run_once_catchup',
  `missed_runs_recovered` INT NOT NULL DEFAULT 0,
  `last_period_window_key` VARCHAR(64) NULL,
  `last_run_at_utc` DATETIME NULL,
  `next_run_at_utc` DATETIME NULL,
  `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
  `created_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_has_code` (`schedule_code`),
  KEY `idx_has_dept_status` (`department_code`, `status`),
  KEY `idx_has_next_run` (`next_run_at_utc`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_automation_workflows` (
  `id` VARCHAR(36) NOT NULL,
  `workflow_code` VARCHAR(64) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `owner_user_id` VARCHAR(36) NULL,
  `owner_role` VARCHAR(64) NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `trigger_type` ENUM('manual', 'scheduled', 'event_driven') NOT NULL DEFAULT 'manual',
  `action_type` VARCHAR(64) NOT NULL DEFAULT 'generate_brief',
  `input_schema_json` JSON NOT NULL,
  `required_permission` VARCHAR(100) NOT NULL DEFAULT 'hacos.automation.execute',
  `requires_approval` TINYINT(1) NOT NULL DEFAULT 1,
  `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
  `ai_governed` TINYINT(1) NOT NULL DEFAULT 0,
  `ai_guardrail_mode` ENUM('advisory_only', 'approval_required', 'restricted_block') NOT NULL DEFAULT 'approval_required',
  `retry_max_attempts` TINYINT UNSIGNED NOT NULL DEFAULT 3,
  `timeout_seconds` INT NOT NULL DEFAULT 30,
  `budget_cap_usd` DECIMAL(12,4) NOT NULL DEFAULT 0.2500,
  `failure_route` ENUM('dead_letter', 'escalate_cos', 'halt') NOT NULL DEFAULT 'dead_letter',
  `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_haw_code` (`workflow_code`),
  KEY `idx_haw_dept_status` (`department_code`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_automation_runs` (
  `id` VARCHAR(36) NOT NULL,
  `run_code` VARCHAR(64) NOT NULL,
  `workflow_id` VARCHAR(36) NULL,
  `schedule_id` VARCHAR(36) NULL,
  `idempotency_key` VARCHAR(140) NOT NULL,
  `trigger_source` ENUM('manual', 'schedule_catchup', 'schedule_window', 'event_trigger', 'dlq_replay') NOT NULL DEFAULT 'manual',
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `status` ENUM('pending_approval', 'queued', 'running', 'completed', 'retrying', 'dead_lettered', 'blocked', 'cancelled') NOT NULL DEFAULT 'queued',
  `attempt_count` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `max_attempts` TINYINT UNSIGNED NOT NULL DEFAULT 3,
  `approval_id` VARCHAR(36) NULL,
  `approval_status` VARCHAR(32) NULL,
  `estimated_cost_usd` DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
  `input_payload_json` JSON NOT NULL,
  `output_summary_json` JSON NULL,
  `error_message` TEXT NULL,
  `started_at` DATETIME NULL,
  `completed_at` DATETIME NULL,
  `created_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_har_code` (`run_code`),
  UNIQUE KEY `uq_har_idempotency` (`idempotency_key`),
  KEY `idx_har_wf` (`workflow_id`),
  KEY `idx_har_sched` (`schedule_id`),
  KEY `idx_har_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_job_dead_letters` (
  `id` VARCHAR(36) NOT NULL,
  `dlq_code` VARCHAR(64) NOT NULL,
  `source_type` ENUM('automation_run', 'schedule_dispatch', 'report_export') NOT NULL DEFAULT 'automation_run',
  `source_run_id` VARCHAR(36) NULL,
  `workflow_id` VARCHAR(36) NULL,
  `schedule_id` VARCHAR(36) NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `error_code` VARCHAR(64) NOT NULL,
  `error_message` TEXT NOT NULL,
  `payload_snapshot_json` JSON NOT NULL,
  `attempt_count` INT NOT NULL DEFAULT 1,
  `status` ENUM('open', 'replayed', 'resolved', 'discarded') NOT NULL DEFAULT 'open',
  `replayed_run_id` VARCHAR(36) NULL,
  `resolved_by_user_id` VARCHAR(36) NULL,
  `resolved_notes` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hjdl_code` (`dlq_code`),
  KEY `idx_hjdl_status` (`status`),
  KEY `idx_hjdl_dept` (`department_code`),
  KEY `idx_hjdl_run` (`source_run_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed 3 baseline report definitions, 2 baseline schedules, and 2 governance-safe automation workflows
INSERT IGNORE INTO `hacos_report_definitions`
(`id`, `definition_code`, `title`, `audience`, `cadence`, `department_code`, `country_code`, `selected_metrics_json`, `recipients_json`, `export_formats_json`, `status`)
VALUES
('hrd_exec_daily', 'EXEC_DAILY_DIGEST', 'Executive Daily Operations & Governance Digest', 'executive', 'daily', 'EXEC', 'NG', '["active_users","settled_revenue_ngn","open_alerts","pending_approvals","project_tasks","ai_budget_utilization"]', '["ceo","chief_of_staff"]', '["csv","pdf","json"]', 'active'),
('hrd_fin_weekly', 'FIN_WEEKLY_AUDIT', 'Weekly Treasury, Billing & Reconciliation Report', 'finance', 'weekly', 'FIN', 'NG', '["settled_revenue_ngn","pending_funding_requests","open_finance_discrepancies","commercial_invoices"]', '["ceo","finance_head","auditor"]', '["csv","pdf","json"]', 'active'),
('hrd_ops_monthly', 'OPS_MONTHLY_SLA', 'Monthly Department Fulfilment & SLA Performance', 'operations', 'monthly', 'OPS', 'NG', '["department_tasks","overdue_tasks","outbound_provider_health","knowledge_freshness"]', '["chief_of_staff","ops_head"]', '["csv","pdf","json"]', 'active');

INSERT IGNORE INTO `hacos_automation_schedules`
(`id`, `schedule_code`, `name`, `schedule_kind`, `target_id`, `department_code`, `country_code`, `cadence`, `cron_expression`, `timezone`, `run_hour`, `run_minute`, `day_of_week`, `missed_job_policy`, `status`)
VALUES
('has_exec_0800', 'SCHED_EXEC_0800_WAT', '08:00 WAT Executive Daily Digest', 'report_generation', 'hrd_exec_daily', 'EXEC', 'NG', 'daily', '0 8 * * *', 'Africa/Lagos', 8, 0, NULL, 'run_once_catchup', 'active'),
('has_fin_mon', 'SCHED_FIN_MON_0800', 'Monday 08:00 WAT Finance Audit Snapshot', 'report_generation', 'hrd_fin_weekly', 'FIN', 'NG', 'weekly', '0 8 * * 1', 'Africa/Lagos', 8, 0, 1, 'run_once_catchup', 'active');

INSERT IGNORE INTO `hacos_automation_workflows`
(`id`, `workflow_code`, `name`, `version`, `owner_role`, `department_code`, `country_code`, `trigger_type`, `action_type`, `input_schema_json`, `required_permission`, `requires_approval`, `approval_tier`, `ai_governed`, `ai_guardrail_mode`, `retry_max_attempts`, `timeout_seconds`, `budget_cap_usd`, `failure_route`, `status`)
VALUES
('haw_exec_brief', 'WF_EXEC_REPORT_PUBLISH', 'Executive Digest Snapshot & Governance Check', 1, 'chief_of_staff', 'EXEC', 'NG', 'scheduled', 'generate_executive_report', '{"required":["period_key"],"properties":{"period_key":{"type":"string"},"department_code":{"type":"string"}}}', 'hacos.automation.execute', 0, 1, 0, 'advisory_only', 3, 30, 0.0000, 'dead_letter', 'active'),
('haw_ai_ops_triage', 'WF_AI_OPS_ESCALATION', 'AI-Assisted Operations SLA Escalation Review', 1, 'dept_head', 'OPS', 'NG', 'event_driven', 'ops_sla_escalation_review', '{"required":["department_code"],"properties":{"department_code":{"type":"string"},"reason":{"type":"string"}}}', 'hacos.automation.execute', 1, 2, 1, 'approval_required', 3, 45, 0.2500, 'dead_letter', 'active');
