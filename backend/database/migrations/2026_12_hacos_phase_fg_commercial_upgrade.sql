-- ============================================================================
-- HAMBAKTECH HACOS — PHASE F/G COMMERCIAL AI ADMINISTRATION & CATALOGUE (UPGRADE)
-- ============================================================================
-- Non-destructive, idempotent upgrade strictly compatible with MySQL 8.0+.
-- Uses INFORMATION_SCHEMA + dynamic SQL guards instead of ADD COLUMN IF NOT EXISTS.
--
-- Scope (Phase F/G Commercial Closeout — NOT Phase H):
--   1. Model Catalogue & Provider Cost metadata on `hacos_ai_models`
--   2. Immutable `hacos_provider_cost_snapshots` + snapshot ref on `hacos_ai_usage_logs`
--   3. Guided Internal Staff / Department / Role / AI Employee Assignments (`hacos_staff_model_assignments`)
--   4. Commercial Customer Services, Immutable Pricing Versions & Customer Overrides
--   5. Owner / CEO Commercialization Safeguard Gate (`hacos_commercial_authorizations`)
--      - Customer API access disabled by default (`customer_api_access_enabled = 0`)
--      - Runware standalone API resale hard-blocked by default (`runware_standalone_api_blocked = 1`)
--   6. Customer API Accounts, SHA-256 Hashed Keys & 5-Way Usage/Billing Logs
-- ============================================================================

-- 1. Optional Design & Media department baseline (additive, preserves existing 12 departments)
INSERT IGNORE INTO `hacos_departments`
    (`id`, `tenant_id`, `country_code`, `dept_code`, `name`, `mission`, `reporting_line`, `is_independent_oversight`, `kpi_summary_json`, `display_order`, `status`)
VALUES
    ('dept_des', 'hambak_ng', 'NG', 'DES', 'Design & Media', 'Produce compliant brand visuals, video explainers, product UI assets, and Academy media within approved model budgets.', 'Chief of Staff -> CEO', 0, '["Asset turnaround SLA", "Brand compliance", "Media cost efficiency"]', 13, 'active');

-- 2. Extend `hacos_ai_models` with catalogue metadata, schemas, parameters, and provider cost governance
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `description` TEXT NULL AFTER `display_name`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'description');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `model_schema_json` JSON NULL AFTER `output_modalities_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'model_schema_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `supported_parameters_json` JSON NULL AFTER `model_schema_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'supported_parameters_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `cost_currency` CHAR(3) NOT NULL DEFAULT \'USD\' AFTER `pricing_unit`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'cost_currency');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `pricing_basis` VARCHAR(48) NOT NULL DEFAULT \'per_1m_tokens\' AFTER `cost_currency`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_basis');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `pricing_source` VARCHAR(64) NOT NULL DEFAULT \'manual_verified\' AFTER `pricing_basis`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `pricing_version` INT NOT NULL DEFAULT 1 AFTER `pricing_verified`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_version');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `pricing_effective_date` DATE NULL AFTER `pricing_version`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'pricing_effective_date');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `schema_pricing_rules_json` JSON NULL AFTER `pricing_effective_date`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'schema_pricing_rules_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `last_synced_at` DATETIME NULL AFTER `total_failures`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'last_synced_at');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_models` ADD COLUMN `provider_sync_source` VARCHAR(64) NULL AFTER `last_synced_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'provider_sync_source');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Immutable Provider Cost Snapshots & Usage Log Linkage
CREATE TABLE IF NOT EXISTS `hacos_provider_cost_snapshots` (
    `id` VARCHAR(36) NOT NULL,
    `model_id` VARCHAR(36) NOT NULL,
    `provider_id` VARCHAR(36) NOT NULL,
    `version_number` INT NOT NULL DEFAULT 1,
    `cost_currency` CHAR(3) NOT NULL DEFAULT 'USD',
    `pricing_unit` VARCHAR(32) NOT NULL DEFAULT 'per_1m_tokens',
    `pricing_basis` VARCHAR(48) NOT NULL DEFAULT 'per_1m_tokens',
    `input_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `output_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `unit_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `schema_pricing_rules_json` JSON NULL,
    `pricing_source` VARCHAR(64) NOT NULL DEFAULT 'manual_verified',
    `pricing_notes` VARCHAR(255) NULL,
    `pricing_verified` TINYINT(1) NOT NULL DEFAULT 0,
    `effective_date` DATE NOT NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hpcs_model_ver` (`model_id`, `version_number`),
    KEY `idx_hpcs_provider_time` (`provider_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `cost_snapshot_id` VARCHAR(36) NULL AFTER `model_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'cost_snapshot_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_ai_usage_logs` ADD COLUMN `pricing_basis` VARCHAR(48) NULL AFTER `cost_basis`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = 'pricing_basis');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Internal Staff / Department / Role / AI Employee Model Assignment Workflow
CREATE TABLE IF NOT EXISTS `hacos_staff_model_assignments` (
    `id` VARCHAR(36) NOT NULL,
    `assignment_code` VARCHAR(48) NOT NULL,
    `assignment_scope` ENUM('department', 'role', 'human_user', 'ai_employee') NOT NULL DEFAULT 'department',
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `role_slug` VARCHAR(48) NULL,
    `user_id` VARCHAR(36) NULL,
    `ai_employee_id` VARCHAR(36) NULL,
    `task_category` VARCHAR(32) NOT NULL DEFAULT 'text',
    `provider_id` VARCHAR(36) NULL,
    `primary_model_id` VARCHAR(36) NOT NULL,
    `fallback_model_ids_json` JSON NULL,
    `required_capabilities_json` JSON NULL,
    `max_tokens_cap` INT NOT NULL DEFAULT 8192,
    `temperature_cap` DECIMAL(3,2) NOT NULL DEFAULT 0.70,
    `budget_daily_usd` DECIMAL(12,4) NULL,
    `budget_monthly_usd` DECIMAL(12,4) NULL,
    `daily_request_limit` INT NULL,
    `require_human_review` TINYINT(1) NOT NULL DEFAULT 0,
    `workflow_step` ENUM('catalogue', 'model_selected', 'department_assigned', 'employee_assigned', 'budget_configured', 'activated') NOT NULL DEFAULT 'activated',
    `status` ENUM('draft', 'active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
    `notes` VARCHAR(500) NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `updated_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hsma_code` (`assignment_code`),
    KEY `idx_hsma_scope_dept` (`assignment_scope`, `department_code`, `task_category`, `status`),
    KEY `idx_hsma_user` (`user_id`, `status`),
    KEY `idx_hsma_ai_emp` (`ai_employee_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Commercial Customer Pricing Engine (Separated from Provider Cost)
CREATE TABLE IF NOT EXISTS `hacos_commercial_services` (
    `id` VARCHAR(36) NOT NULL,
    `service_code` VARCHAR(64) NOT NULL,
    `service_name` VARCHAR(150) NOT NULL,
    `description` TEXT NULL,
    `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text',
    `provider_id` VARCHAR(36) NULL,
    `model_id` VARCHAR(36) NULL,
    `plan_tier` VARCHAR(48) NOT NULL DEFAULT 'payg',
    `package_name` VARCHAR(100) NULL,
    `pricing_unit` VARCHAR(32) NOT NULL DEFAULT 'per_request',
    `internal_provider_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `customer_price_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `customer_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `min_charge_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `usage_allowance` INT NOT NULL DEFAULT 0,
    `usage_limit` INT NULL,
    `currency_code` CHAR(3) NOT NULL DEFAULT 'USD',
    `availability_status` ENUM('available', 'paused', 'disabled') NOT NULL DEFAULT 'paused',
    `current_version` INT NOT NULL DEFAULT 1,
    `effective_date` DATE NOT NULL,
    `updated_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcs_code` (`service_code`),
    KEY `idx_hcs_cat_avail` (`category`, `availability_status`, `plan_tier`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_commercial_pricing_versions` (
    `id` VARCHAR(36) NOT NULL,
    `service_id` VARCHAR(36) NOT NULL,
    `version_number` INT NOT NULL DEFAULT 1,
    `pricing_unit` VARCHAR(32) NOT NULL,
    `internal_provider_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `customer_price_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `customer_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `min_charge_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `usage_allowance` INT NOT NULL DEFAULT 0,
    `usage_limit` INT NULL,
    `effective_date` DATE NOT NULL,
    `change_reason` VARCHAR(255) NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcpv_srv_ver` (`service_id`, `version_number`),
    KEY `idx_hcpv_srv_time` (`service_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_commercial_customer_overrides` (
    `id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `service_id` VARCHAR(36) NOT NULL,
    `custom_price_usd` DECIMAL(12,6) NULL,
    `custom_price_ngn` DECIMAL(14,2) NULL,
    `custom_min_charge_usd` DECIMAL(12,6) NULL,
    `custom_usage_allowance` INT NULL,
    `custom_usage_limit` INT NULL,
    `discount_pct` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    `effective_date` DATE NOT NULL,
    `expires_at` DATETIME NULL,
    `status` ENUM('active', 'paused', 'revoked') NOT NULL DEFAULT 'active',
    `notes` VARCHAR(255) NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcco_user_srv` (`user_id`, `service_id`),
    KEY `idx_hcco_srv_status` (`service_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Owner / CEO Commercialization Safeguard Gate (Default Disabled + Runware Resale Prohibited)
CREATE TABLE IF NOT EXISTS `hacos_commercial_authorizations` (
    `id` VARCHAR(36) NOT NULL,
    `policy_key` VARCHAR(64) NOT NULL,
    `customer_api_access_enabled` TINYINT(1) NOT NULL DEFAULT 0,
    `live_wallet_billing_enabled` TINYINT(1) NOT NULL DEFAULT 0,
    `runware_standalone_api_blocked` TINYINT(1) NOT NULL DEFAULT 1,
    `runware_written_permission_verified` TINYINT(1) NOT NULL DEFAULT 0,
    `written_permission_reference` VARCHAR(160) NULL,
    `terms_review_notes` TEXT NULL,
    `approved_by_ceo_user_id` VARCHAR(36) NULL,
    `approved_at` DATETIME NULL,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hca_policy_key` (`policy_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `hacos_commercial_authorizations`
    (`id`, `policy_key`, `customer_api_access_enabled`, `live_wallet_billing_enabled`, `runware_standalone_api_blocked`, `runware_written_permission_verified`, `terms_review_notes`)
VALUES
    ('hcauth_default_gate', 'commercial_api_gate', 0, 0, 1, 0, 'Provider-backed customer API commercialization disabled by default pending explicit CEO/Owner authorization. Standalone Runware API resale permanently prohibited without written Runware owner consent.');

-- 7. Customer API Administration (Accounts linked to existing users/wallets, Hashed Keys, 5-Way Usage Ledger)
CREATE TABLE IF NOT EXISTS `hacos_customer_api_accounts` (
    `id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `account_code` VARCHAR(48) NOT NULL,
    `plan_tier` VARCHAR(48) NOT NULL DEFAULT 'payg',
    `allowed_service_codes_json` JSON NOT NULL,
    `rpm_limit` INT NOT NULL DEFAULT 30,
    `daily_request_limit` INT NOT NULL DEFAULT 500,
    `monthly_request_limit` INT NOT NULL DEFAULT 10000,
    `monthly_spend_cap_ngn` DECIMAL(14,2) NOT NULL DEFAULT 50000.00,
    `status` ENUM('disabled', 'active', 'suspended', 'revoked') NOT NULL DEFAULT 'disabled',
    `notes` VARCHAR(255) NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcaa_user` (`user_id`),
    UNIQUE KEY `uq_hcaa_code` (`account_code`),
    KEY `idx_hcaa_status` (`status`, `plan_tier`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_customer_api_keys` (
    `id` VARCHAR(36) NOT NULL,
    `api_account_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `key_label` VARCHAR(100) NOT NULL,
    `key_prefix` VARCHAR(24) NOT NULL,
    `key_hash` CHAR(64) NOT NULL,
    `secret_masked` VARCHAR(48) NOT NULL,
    `allowed_service_codes_json` JSON NULL,
    `rpm_limit_override` INT NULL,
    `status` ENUM('active', 'revoked', 'expired') NOT NULL DEFAULT 'active',
    `last_used_at` DATETIME NULL,
    `expires_at` DATETIME NULL,
    `revoked_by_user_id` VARCHAR(36) NULL,
    `revoked_at` DATETIME NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcak_hash` (`key_hash`),
    KEY `idx_hcak_acct_status` (`api_account_id`, `status`),
    KEY `idx_hcak_user` (`user_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_customer_api_usage_logs` (
    `id` VARCHAR(36) NOT NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `idempotency_key` VARCHAR(120) NULL,
    `api_account_id` VARCHAR(36) NOT NULL,
    `api_key_id` VARCHAR(36) NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `service_id` VARCHAR(36) NOT NULL,
    `pricing_version_id` VARCHAR(36) NULL,
    `provider_id` VARCHAR(36) NULL,
    `model_id` VARCHAR(36) NULL,
    `cost_snapshot_id` VARCHAR(36) NULL,
    `units_consumed` INT NOT NULL DEFAULT 1,
    `internal_provider_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `customer_selling_price_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `customer_charged_amount_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `actual_provider_cost_usd` DECIMAL(12,6) NULL,
    `gross_margin_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `wallet_transaction_id` VARCHAR(36) NULL,
    `status` ENUM('success', 'blocked', 'failed', 'dry_run') NOT NULL DEFAULT 'blocked',
    `block_reason` VARCHAR(160) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcaul_req` (`request_id`),
    UNIQUE KEY `uq_hcaul_idem` (`idempotency_key`),
    KEY `idx_hcaul_user_time` (`user_id`, `created_at`),
    KEY `idx_hcaul_srv_status` (`service_id`, `status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
