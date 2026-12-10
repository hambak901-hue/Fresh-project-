-- ============================================================================
-- HAMBAK TECH — HACOS PHASE E ORGANISATION, AI WORKFORCE, PROVIDERS,
-- MODELS, TOOLS, GOVERNANCE APPROVALS & BUDGETS (ADDITIVE UPGRADE MIGRATION)
-- Target Engine: MySQL 8.0+ (InnoDB, utf8mb4_unicode_ci)
-- Safety: Strictly additive under hacos_* namespace + additive Phase E seeds.
--         Preserves all existing users, wallets, telecom, verification, NECO,
--         printing, academy, accounting, and Phase C/D hacos_* records.
-- ============================================================================

SET NAMES utf8mb4;

-- Allow 'disabled' alongside 'active' and 'paused' in hacos_departments
ALTER TABLE `hacos_departments`
    MODIFY COLUMN `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active';

-- 1. Corporate Positions (Hierarchy & Cycle-Checked Reporting Structure)
CREATE TABLE IF NOT EXISTS `hacos_positions` (
    `id` VARCHAR(36) NOT NULL,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `position_code` VARCHAR(48) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `title` VARCHAR(120) NOT NULL,
    `level_rank` INT NOT NULL DEFAULT 5,
    `reports_to_position_id` VARCHAR(36) NULL,
    `employment_type` ENUM('human', 'ai_employee', 'hybrid') NOT NULL DEFAULT 'human',
    `description` TEXT NULL,
    `is_head_position` TINYINT(1) NOT NULL DEFAULT 0,
    `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hp_position_code` (`position_code`),
    KEY `idx_hp_dept_status` (`department_code`, `status`),
    KEY `idx_hp_reports_to` (`reports_to_position_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Structured Human Employees (Linked cleanly to users.id without altering users schema)
CREATE TABLE IF NOT EXISTS `hacos_human_employees` (
    `id` VARCHAR(36) NOT NULL,
    `employee_code` VARCHAR(48) NOT NULL,
    `user_id` VARCHAR(36) NULL,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `department_code` VARCHAR(24) NOT NULL,
    `position_id` VARCHAR(36) NULL,
    `manager_employee_id` VARCHAR(36) NULL,
    `full_name` VARCHAR(150) NOT NULL,
    `work_email` VARCHAR(191) NOT NULL,
    `job_title` VARCHAR(120) NOT NULL,
    `employment_status` ENUM('active', 'suspended', 'on_leave', 'archived') NOT NULL DEFAULT 'active',
    `hired_at` DATE NULL,
    `suspended_at` DATETIME NULL,
    `archived_at` DATETIME NULL,
    `notes` TEXT NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hhe_employee_code` (`employee_code`),
    UNIQUE KEY `uq_hhe_user_id` (`user_id`),
    KEY `idx_hhe_dept_status` (`department_code`, `employment_status`),
    KEY `idx_hhe_manager` (`manager_employee_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Immutable Human / AI Employee Transfer History
CREATE TABLE IF NOT EXISTS `hacos_employee_transfers` (
    `id` VARCHAR(36) NOT NULL,
    `employee_type` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'human',
    `employee_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NULL,
    `from_department_code` VARCHAR(24) NULL,
    `to_department_code` VARCHAR(24) NOT NULL,
    `from_position_id` VARCHAR(36) NULL,
    `to_position_id` VARCHAR(36) NULL,
    `from_manager_id` VARCHAR(36) NULL,
    `to_manager_id` VARCHAR(36) NULL,
    `reason` VARCHAR(500) NOT NULL,
    `authorized_by_user_id` VARCHAR(36) NULL,
    `before_snapshot_json` JSON NULL,
    `after_snapshot_json` JSON NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_het_employee_time` (`employee_type`, `employee_id`, `created_at`),
    KEY `idx_het_depts` (`from_department_code`, `to_department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Multi-Provider AI Registry (Authenticated AEAD Encrypted API Keys — Never Returned in API)
CREATE TABLE IF NOT EXISTS `hacos_ai_providers` (
    `id` VARCHAR(36) NOT NULL,
    `provider_code` VARCHAR(48) NOT NULL,
    `display_name` VARCHAR(120) NOT NULL,
    `vendor_type` VARCHAR(48) NOT NULL DEFAULT 'custom_http',
    `base_url` VARCHAR(255) NOT NULL,
    `auth_mode` ENUM('bearer', 'header_key', 'query_key', 'none') NOT NULL DEFAULT 'bearer',
    `auth_header_name` VARCHAR(64) NULL,
    `api_key_encrypted` TEXT NULL,
    `key_version` INT NOT NULL DEFAULT 1,
    `key_fingerprint` CHAR(64) NULL,
    `secret_masked` VARCHAR(64) NULL,
    `modalities_json` JSON NOT NULL,
    `rpm_limit` INT NOT NULL DEFAULT 60,
    `tpm_limit` INT NOT NULL DEFAULT 120000,
    `timeout_sec` INT NOT NULL DEFAULT 30,
    `data_retention_policy` VARCHAR(160) NOT NULL DEFAULT 'Zero training retention',
    `health_status` ENUM('unknown', 'healthy', 'degraded', 'unhealthy') NOT NULL DEFAULT 'unknown',
    `last_health_check_at` DATETIME NULL,
    `last_health_message` VARCHAR(255) NULL,
    `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hap_provider_code` (`provider_code`),
    KEY `idx_hap_status` (`status`, `health_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. DB-Backed AI Model Registry (Zero Hardcoded Model Names in Code)
CREATE TABLE IF NOT EXISTS `hacos_ai_models` (
    `id` VARCHAR(36) NOT NULL,
    `provider_id` VARCHAR(36) NOT NULL,
    `provider_model_id` VARCHAR(120) NOT NULL,
    `display_name` VARCHAR(150) NOT NULL,
    `category` ENUM('text', 'image', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text',
    `capabilities_json` JSON NOT NULL,
    `context_window_tokens` INT NOT NULL DEFAULT 128000,
    `max_input_tokens` INT NOT NULL DEFAULT 100000,
    `max_output_tokens` INT NOT NULL DEFAULT 8192,
    `supports_tool_calling` TINYINT(1) NOT NULL DEFAULT 1,
    `supports_structured_output` TINYINT(1) NOT NULL DEFAULT 1,
    `pricing_unit` VARCHAR(32) NOT NULL DEFAULT 'per_1m_tokens',
    `input_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `output_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `unit_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `is_default_for_category` TINYINT(1) NOT NULL DEFAULT 0,
    `availability_status` ENUM('available', 'degraded', 'unavailable', 'deprecated') NOT NULL DEFAULT 'available',
    `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_ham_provider_model` (`provider_id`, `provider_model_id`),
    KEY `idx_ham_cat_status` (`category`, `status`, `availability_status`),
    CONSTRAINT `fk_ham_provider` FOREIGN KEY (`provider_id`) REFERENCES `hacos_ai_providers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Department AI Model & Fallback Policies
CREATE TABLE IF NOT EXISTS `hacos_department_model_policies` (
    `id` VARCHAR(36) NOT NULL,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `department_code` VARCHAR(24) NOT NULL,
    `task_category` VARCHAR(48) NOT NULL DEFAULT 'text',
    `primary_model_id` VARCHAR(36) NULL,
    `fallback_model_id` VARCHAR(36) NULL,
    `max_tokens_cap` INT NOT NULL DEFAULT 4096,
    `temperature_cap` DECIMAL(3,2) NOT NULL DEFAULT 0.70,
    `require_human_review` TINYINT(1) NOT NULL DEFAULT 0,
    `allowed_model_ids_json` JSON NULL,
    `status` ENUM('active', 'paused') NOT NULL DEFAULT 'active',
    `updated_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdmp_dept_cat` (`tenant_id`, `country_code`, `department_code`, `task_category`),
    KEY `idx_hdmp_primary` (`primary_model_id`),
    KEY `idx_hdmp_fallback` (`fallback_model_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Managed AI Employees (Strictly Non-Human, Login Blocked, Full Governance Config)
CREATE TABLE IF NOT EXISTS `hacos_ai_employees` (
    `id` VARCHAR(36) NOT NULL,
    `employee_code` VARCHAR(48) NOT NULL,
    `identity_registry_id` VARCHAR(36) NULL,
    `display_name` VARCHAR(150) NOT NULL,
    `job_title` VARCHAR(120) NOT NULL,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `department_code` VARCHAR(24) NOT NULL,
    `position_id` VARCHAR(36) NULL,
    `supervisor_user_id` VARCHAR(36) NULL,
    `provider_id` VARCHAR(36) NULL,
    `primary_model_id` VARCHAR(36) NULL,
    `fallback_model_id` VARCHAR(36) NULL,
    `system_instructions` TEXT NULL,
    `responsibilities_json` JSON NULL,
    `data_access_scopes_json` JSON NULL,
    `permission_ceiling_json` JSON NULL,
    `budget_daily_usd` DECIMAL(12,4) NOT NULL DEFAULT 5.0000,
    `budget_monthly_usd` DECIMAL(12,4) NOT NULL DEFAULT 100.0000,
    `max_tokens_per_run` INT NOT NULL DEFAULT 8000,
    `max_steps_per_run` INT NOT NULL DEFAULT 8,
    `max_concurrent_tasks` INT NOT NULL DEFAULT 2,
    `timeout_sec` INT NOT NULL DEFAULT 45,
    `retry_limit` TINYINT NOT NULL DEFAULT 1,
    `schedule_cron` VARCHAR(64) NULL,
    `approval_required_risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `status` ENUM('draft', 'active', 'paused', 'suspended', 'disabled', 'archived') NOT NULL DEFAULT 'draft',
    `login_blocked` TINYINT(1) NOT NULL DEFAULT 1,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hae_emp_code` (`employee_code`),
    KEY `idx_hae_dept_status` (`department_code`, `status`),
    KEY `idx_hae_supervisor` (`supervisor_user_id`),
    KEY `idx_hae_model` (`primary_model_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Explicit Granular AI Employee Permissions (Deny Overrides Allow; Blocked Financial/System Mutations)
CREATE TABLE IF NOT EXISTS `hacos_ai_employee_permissions` (
    `id` VARCHAR(36) NOT NULL,
    `ai_employee_id` VARCHAR(36) NOT NULL,
    `permission_key` VARCHAR(96) NOT NULL,
    `effect` ENUM('allow', 'deny') NOT NULL DEFAULT 'allow',
    `scope_json` JSON NULL,
    `granted_by_user_id` VARCHAR(36) NULL,
    `status` ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_haep_emp_perm` (`ai_employee_id`, `permission_key`),
    KEY `idx_haep_status` (`status`, `effect`),
    CONSTRAINT `fk_haep_emp` FOREIGN KEY (`ai_employee_id`) REFERENCES `hacos_ai_employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Central AI Tool Registry
CREATE TABLE IF NOT EXISTS `hacos_ai_tools` (
    `id` VARCHAR(36) NOT NULL,
    `tool_key` VARCHAR(64) NOT NULL,
    `display_name` VARCHAR(120) NOT NULL,
    `category` VARCHAR(48) NOT NULL DEFAULT 'analysis',
    `description` TEXT NULL,
    `required_permission_key` VARCHAR(96) NOT NULL,
    `permitted_departments_json` JSON NOT NULL,
    `risk_classification` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'low',
    `requires_human_approval` TINYINT(1) NOT NULL DEFAULT 0,
    `approval_tier` TINYINT NOT NULL DEFAULT 1,
    `rate_limit_per_hour` INT NOT NULL DEFAULT 60,
    `timeout_sec` INT NOT NULL DEFAULT 30,
    `is_hard_blocked` TINYINT(1) NOT NULL DEFAULT 0,
    `availability_status` ENUM('available', 'maintenance', 'disabled') NOT NULL DEFAULT 'available',
    `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hat_tool_key` (`tool_key`),
    KEY `idx_hat_cat_risk` (`category`, `risk_classification`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. AI Employee Tool Allowlist Assignments
CREATE TABLE IF NOT EXISTS `hacos_ai_employee_tools` (
    `id` VARCHAR(36) NOT NULL,
    `ai_employee_id` VARCHAR(36) NOT NULL,
    `tool_id` VARCHAR(36) NOT NULL,
    `tool_key` VARCHAR(64) NOT NULL,
    `max_calls_per_run` INT NOT NULL DEFAULT 3,
    `requires_approval_override` TINYINT(1) NULL,
    `param_constraints_json` JSON NULL,
    `assigned_by_user_id` VARCHAR(36) NULL,
    `status` ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_haet_emp_tool` (`ai_employee_id`, `tool_id`),
    KEY `idx_haet_tool_key` (`tool_key`, `status`),
    CONSTRAINT `fk_haet_emp` FOREIGN KEY (`ai_employee_id`) REFERENCES `hacos_ai_employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `fk_haet_tool` FOREIGN KEY (`tool_id`) REFERENCES `hacos_ai_tools` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. AI Tool Execution Logs
CREATE TABLE IF NOT EXISTS `hacos_ai_tool_execution_logs` (
    `id` VARCHAR(36) NOT NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `run_id` VARCHAR(36) NULL,
    `ai_employee_id` VARCHAR(36) NOT NULL,
    `tool_id` VARCHAR(36) NULL,
    `tool_key` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `approval_id` VARCHAR(36) NULL,
    `actor_user_id` VARCHAR(36) NULL,
    `input_summary_json` JSON NULL,
    `output_summary_json` JSON NULL,
    `result_status` ENUM('success', 'denied', 'failed', 'blocked', 'pending_approval') NOT NULL DEFAULT 'denied',
    `error_code` VARCHAR(64) NULL,
    `error_message` VARCHAR(255) NULL,
    `duration_ms` INT NOT NULL DEFAULT 0,
    `executed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hatel_emp_time` (`ai_employee_id`, `executed_at`),
    KEY `idx_hatel_tool_status` (`tool_key`, `result_status`, `executed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Human / CEO Governance Approvals Queue (Payload SHA-256 Locked, Anti-Self-Approval)
CREATE TABLE IF NOT EXISTS `hacos_approvals` (
    `id` VARCHAR(36) NOT NULL,
    `approval_code` VARCHAR(48) NOT NULL,
    `tier` TINYINT NOT NULL DEFAULT 3,
    `action_type` VARCHAR(96) NOT NULL,
    `resource_type` VARCHAR(64) NOT NULL,
    `resource_id` VARCHAR(128) NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'high',
    `reason` VARCHAR(500) NOT NULL,
    `requested_by_type` ENUM('human', 'ai_employee', 'system') NOT NULL DEFAULT 'human',
    `requested_by_user_id` VARCHAR(36) NULL,
    `requested_by_ai_id` VARCHAR(36) NULL,
    `required_role` VARCHAR(48) NOT NULL DEFAULT 'ceo',
    `payload_snapshot_json` JSON NOT NULL,
    `payload_sha256` CHAR(64) NOT NULL,
    `status` ENUM('pending', 'approved', 'rejected', 'cancelled', 'expired', 'executed', 'failed') NOT NULL DEFAULT 'pending',
    `decided_by_user_id` VARCHAR(36) NULL,
    `decision_note` VARCHAR(500) NULL,
    `decided_at` DATETIME NULL,
    `expires_at` DATETIME NOT NULL,
    `executed_by_user_id` VARCHAR(36) NULL,
    `executed_at` DATETIME NULL,
    `execution_result_json` JSON NULL,
    `audit_ref` VARCHAR(120) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_happr_code` (`approval_code`),
    KEY `idx_happr_status_tier` (`status`, `tier`, `expires_at`),
    KEY `idx_happr_dept_status` (`department_code`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. Immutable Approval History Trail
CREATE TABLE IF NOT EXISTS `hacos_approval_history` (
    `id` VARCHAR(36) NOT NULL,
    `approval_id` VARCHAR(36) NOT NULL,
    `from_status` VARCHAR(32) NULL,
    `to_status` VARCHAR(32) NOT NULL,
    `actor_type` ENUM('human', 'ai_employee', 'system') NOT NULL DEFAULT 'human',
    `actor_user_id` VARCHAR(36) NULL,
    `note` VARCHAR(500) NULL,
    `audit_ref` VARCHAR(120) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hah_approval_time` (`approval_id`, `created_at`),
    CONSTRAINT `fk_hah_approval` FOREIGN KEY (`approval_id`) REFERENCES `hacos_approvals` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. AI Budgets (Global, Department, AI Employee, Provider, Model Scopes)
CREATE TABLE IF NOT EXISTS `hacos_budgets` (
    `id` VARCHAR(36) NOT NULL,
    `budget_code` VARCHAR(64) NOT NULL,
    `scope_type` ENUM('global', 'department', 'ai_employee', 'provider', 'model') NOT NULL DEFAULT 'department',
    `scope_id` VARCHAR(64) NOT NULL,
    `period_type` ENUM('daily', 'monthly') NOT NULL DEFAULT 'monthly',
    `period_key` VARCHAR(16) NOT NULL,
    `currency_code` CHAR(3) NOT NULL DEFAULT 'USD',
    `limit_usd` DECIMAL(12,4) NOT NULL DEFAULT 50.0000,
    `spent_estimated_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `spent_actual_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `warning_threshold_pct` TINYINT NOT NULL DEFAULT 80,
    `hard_stop_enabled` TINYINT(1) NOT NULL DEFAULT 1,
    `status` ENUM('active', 'paused', 'locked', 'archived') NOT NULL DEFAULT 'active',
    `last_warning_at` DATETIME NULL,
    `updated_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hb_scope_period` (`scope_type`, `scope_id`, `period_type`, `period_key`),
    UNIQUE KEY `uq_hb_budget_code` (`budget_code`),
    KEY `idx_hb_status` (`status`, `period_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. AI Usage & Cost Ledger (Explicit Estimated vs Provider-Reported Actual Tracking)
CREATE TABLE IF NOT EXISTS `hacos_ai_usage_logs` (
    `id` VARCHAR(36) NOT NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `run_id` VARCHAR(36) NULL,
    `ai_employee_id` VARCHAR(36) NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `provider_id` VARCHAR(36) NULL,
    `model_id` VARCHAR(36) NULL,
    `capability` VARCHAR(32) NOT NULL DEFAULT 'text',
    `input_tokens` INT NOT NULL DEFAULT 0,
    `output_tokens` INT NOT NULL DEFAULT 0,
    `total_tokens` INT NOT NULL DEFAULT 0,
    `media_units` INT NOT NULL DEFAULT 0,
    `estimated_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `actual_cost_usd` DECIMAL(12,6) NULL,
    `cost_basis` ENUM('estimated', 'provider_reported', 'reconciled') NOT NULL DEFAULT 'estimated',
    `currency_code` CHAR(3) NOT NULL DEFAULT 'USD',
    `latency_ms` INT NOT NULL DEFAULT 0,
    `http_status` INT NULL,
    `status` ENUM('success', 'failed', 'blocked', 'budget_blocked') NOT NULL DEFAULT 'success',
    `error_code` VARCHAR(64) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_haul_emp_time` (`ai_employee_id`, `created_at`),
    KEY `idx_haul_dept_time` (`department_code`, `created_at`),
    KEY `idx_haul_prov_mod` (`provider_id`, `model_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. AI Task Execution & Performance History
CREATE TABLE IF NOT EXISTS `hacos_ai_task_runs` (
    `id` VARCHAR(36) NOT NULL,
    `run_code` VARCHAR(48) NOT NULL,
    `ai_employee_id` VARCHAR(36) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `initiated_by_user_id` VARCHAR(36) NULL,
    `provider_id` VARCHAR(36) NULL,
    `model_id` VARCHAR(36) NULL,
    `approval_id` VARCHAR(36) NULL,
    `task_title` VARCHAR(180) NOT NULL,
    `input_summary` TEXT NULL,
    `output_summary` TEXT NULL,
    `status` ENUM('queued', 'running', 'pending_approval', 'completed', 'failed', 'cancelled', 'blocked') NOT NULL DEFAULT 'queued',
    `steps_taken` INT NOT NULL DEFAULT 0,
    `tool_calls_count` INT NOT NULL DEFAULT 0,
    `tokens_used` INT NOT NULL DEFAULT 0,
    `estimated_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `actual_cost_usd` DECIMAL(12,6) NULL,
    `duration_ms` INT NOT NULL DEFAULT 0,
    `error_code` VARCHAR(64) NULL,
    `error_message` VARCHAR(255) NULL,
    `started_at` DATETIME NULL,
    `finished_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hatr_run_code` (`run_code`),
    KEY `idx_hatr_emp_status` (`ai_employee_id`, `status`, `created_at`),
    KEY `idx_hatr_dept_time` (`department_code`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- IDEMPOTENT BASELINE PHASE E SEEDS
-- ============================================================================

-- Seed baseline corporate positions aligned with existing 12 departments
INSERT IGNORE INTO `hacos_positions`
(`id`, `tenant_id`, `country_code`, `position_code`, `department_code`, `title`, `level_rank`, `reports_to_position_id`, `employment_type`, `description`, `is_head_position`, `status`)
VALUES
('pos_ceo',       'hambak_ng', 'NG', 'POS-EXEC-CEO',  'EXEC',  'Chief Executive Officer (CEO)',      1, NULL,          'human',       'Supreme company executive governing all departments, budgets, and approvals.', 1, 'active'),
('pos_cos',       'hambak_ng', 'NG', 'POS-EXEC-COS',  'EXEC',  'Chief of Staff',                     2, 'pos_ceo',     'human',       'Executive coordinator overseeing cross-department readiness and operations.', 0, 'active'),
('pos_head_fin',  'hambak_ng', 'NG', 'POS-FIN-HEAD',  'FIN',   'Head of Finance & Reconciliation',   3, 'pos_cos',     'human',       'Owns double-entry solvency, margin protection, and vendor spend governance.', 1, 'active'),
('pos_head_ops',  'hambak_ng', 'NG', 'POS-OPS-HEAD',  'OPS',   'Head of Service Operations',         3, 'pos_cos',     'human',       'Leads VTU telecom, NIN/BVN manual desk, Printing, and NECO NCEE execution.', 1, 'active'),
('pos_head_cs',   'hambak_ng', 'NG', 'POS-CS-HEAD',   'CS',    'Head of Customer Support',           3, 'pos_cos',     'human',       'Leads customer dispute triage, SLA adherence, and escalation handling.', 1, 'active'),
('pos_head_tech', 'hambak_ng', 'NG', 'POS-TECH-HEAD', 'TECH',  'Head of Technology & Infrastructure',3, 'pos_cos',     'human',       'Leads hosting stability, database reliability, backups, and security posture.', 1, 'active'),
('pos_head_comp', 'hambak_ng', 'NG', 'POS-COMP-HEAD', 'COMP',  'Chief Compliance & Risk Officer',    3, 'pos_ceo',     'human',       'Independent compliance, auditability, NDPA/NIMC, and AI risk officer.', 1, 'active'),
('pos_ai_fin',    'hambak_ng', 'NG', 'POS-FIN-AI01',  'FIN',   'AI Reconciliation Analyst',          6, 'pos_head_fin','ai_employee', 'Read-only AI analyst drafting daily reconciliation and anomaly briefings.', 0, 'active'),
('pos_ai_cs',     'hambak_ng', 'NG', 'POS-CS-AI01',   'CS',    'AI Support Triage Specialist',       6, 'pos_head_cs', 'ai_employee', 'Assists human support agents with draft replies and ticket categorization.', 0, 'active');

-- Seed safe Central AI Tool Registry (Strictly governed, hard-blocked dangerous tools disabled)
INSERT IGNORE INTO `hacos_ai_tools`
(`id`, `tool_key`, `display_name`, `category`, `description`, `required_permission_key`, `permitted_departments_json`, `risk_classification`, `requires_human_approval`, `approval_tier`, `rate_limit_per_hour`, `timeout_sec`, `is_hard_blocked`, `availability_status`, `status`)
VALUES
('tool_read_metrics',      'read_department_kpis',        'Read Department KPI Summary',         'analytics',  'Read-only parameterized summary of department operational metrics.',                   'hacos.data.read',     JSON_ARRAY('EXEC','FIN','OPS','CS','TECH','DEV','MKT','SALES','HR','COMP','ACAD','API'), 'low',      0, 1, 120, 15, 0, 'available', 'active'),
('tool_draft_briefing',    'draft_executive_briefing',    'Draft Executive Briefing',            'reporting',  'Synthesizes structured non-financial operational status drafts for human review.',    'hacos.data.read',     JSON_ARRAY('EXEC','FIN','OPS','CS','TECH','COMP'),                                           'low',      0, 1,  60, 20, 0, 'available', 'active'),
('tool_triage_ticket',     'triage_support_ticket',       'Support Ticket Classification Draft', 'support',    'Classifies support queue tickets and suggests draft replies for human agents.',       'hacos.data.read',     JSON_ARRAY('CS','OPS','EXEC'),                                                                'medium',   0, 2,  90, 20, 0, 'available', 'active'),
('tool_recon_summary',     'reconciliation_variance_scan','Accounting Variance Read-Only Scan',  'finance_ro', 'Detects margin or ledger variances read-only without mutating accounting tables.',    'hacos.data.read',     JSON_ARRAY('FIN','COMP','EXEC'),                                                              'medium',   1, 3,  30, 25, 0, 'available', 'active'),
('tool_vendor_health',     'check_provider_health',       'Provider Availability Diagnostic',    'ops',        'Checks service availability states and non-secret latency telemetry.',                'hacos.data.read',     JSON_ARRAY('API','OPS','TECH','EXEC'),                                                        'low',      0, 1,  60, 15, 0, 'available', 'active'),
('tool_propose_budget',    'propose_budget_adjustment',   'Propose AI Budget Adjustment',        'governance', 'Creates a pending human approval request to revise an AI scope spending ceiling.',    'hacos.budgets.manage',JSON_ARRAY('FIN','EXEC'),                                                                        'high',     1, 4,  10, 15, 0, 'available', 'active'),
('tool_wallet_transfer',   'direct_wallet_mutation',      'Direct Wallet / Money Transfer',      'restricted', 'HARD-BLOCKED: AI agents may never transfer money, refund wallets, or alter ledgers.', 'hacos.ceo.governance',JSON_ARRAY(),                                                                                   'critical', 1, 4,   0,  5, 1, 'disabled',  'disabled'),
('tool_system_creds',      'modify_system_credentials',   'Modify Credentials / Deploy Code',    'restricted', 'HARD-BLOCKED: AI agents may never view/rotate keys, run DDL, or trigger prod deploys.','hacos.ceo.governance',JSON_ARRAY(),                                                                                   'critical', 1, 4,   0,  5, 1, 'disabled',  'disabled');

-- Seed initial Global monthly safety budget cap (USD) so budgets dashboard starts grounded
INSERT IGNORE INTO `hacos_budgets`
(`id`, `budget_code`, `scope_type`, `scope_id`, `period_type`, `period_key`, `currency_code`, `limit_usd`, `spent_estimated_usd`, `spent_actual_usd`, `warning_threshold_pct`, `hard_stop_enabled`, `status`)
VALUES
('bdg_global_default', 'BDG-GLOBAL-MONTHLY', 'global', 'GLOBAL', 'monthly', DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m'), 'USD', 250.0000, 0.000000, 0.000000, 80, 1, 'active');

-- Update Phase E feature flag metadata cleanly (preserves CEO master switch if customized)
UPDATE `system_settings`
SET `setting_value` = JSON_SET(
    `setting_value`,
    '$.phase', 'Phase E - Organisation, AI Workforce, Providers, Models, Tools, Approvals & Budgets',
    '$.subsections.ai_employees', COALESCE(JSON_EXTRACT(`setting_value`, '$.subsections.ai_employees'), TRUE),
    '$.subsections.ai_providers', COALESCE(JSON_EXTRACT(`setting_value`, '$.subsections.ai_providers'), TRUE),
    '$.subsections.ai_tools', COALESCE(JSON_EXTRACT(`setting_value`, '$.subsections.ai_tools'), TRUE),
    '$.subsections.approvals', COALESCE(JSON_EXTRACT(`setting_value`, '$.subsections.approvals'), TRUE),
    '$.subsections.budgets_usage', COALESCE(JSON_EXTRACT(`setting_value`, '$.subsections.budgets_usage'), TRUE),
    '$.future_phases.ai_employee_runtime', TRUE,
    '$.future_phases.ai_provider_gateway', TRUE,
    '$.future_phases.model_registry', TRUE,
    '$.future_phases.approval_workflows', TRUE
),
`description` = 'HACOS Phase E governance feature flags and master kill switch',
`updated_at` = NOW()
WHERE `setting_key` = 'hacos_feature_flags';
