-- HAMBAKTECH HACOS Phase Y — Scale & Multi-Tenant Readiness (Upgrade)
-- MySQL 8.0+ strictly additive migration.
-- Zero duplicate `users`, `wallets`, `wallet_ledger`, `transactions`, `hacos_approvals`, or `hacos_audit_events`.

CREATE TABLE IF NOT EXISTS `hacos_tenants` (
  `id` VARCHAR(36) NOT NULL,
  `tenant_code` VARCHAR(64) NOT NULL,
  `display_name` VARCHAR(160) NOT NULL,
  `legal_entity_name` VARCHAR(180) NOT NULL,
  `primary_country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `default_currency` VARCHAR(8) NOT NULL DEFAULT 'NGN',
  `branding_json` JSON NOT NULL,
  `feature_overrides_json` JSON NOT NULL,
  `settings_json` JSON NOT NULL,
  `usage_limits_json` JSON NOT NULL,
  `isolation_mode` ENUM('strict_row_scoped', 'dedicated_schema_ready') NOT NULL DEFAULT 'strict_row_scoped',
  `status` ENUM('onboarding', 'active', 'suspended', 'archived') NOT NULL DEFAULT 'onboarding',
  `created_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_htnt_code` (`tenant_code`),
  KEY `idx_htnt_country_status` (`primary_country_code`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_tenant_memberships` (
  `id` VARCHAR(36) NOT NULL,
  `tenant_id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `membership_role` ENUM('tenant_owner', 'tenant_admin', 'dept_head', 'operator', 'auditor', 'viewer') NOT NULL DEFAULT 'operator',
  `is_platform_override` TINYINT(1) NOT NULL DEFAULT 0,
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `department_code` VARCHAR(32) NOT NULL DEFAULT '*',
  `status` ENUM('active', 'suspended', 'revoked') NOT NULL DEFAULT 'active',
  `granted_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_htm_tenant_user` (`tenant_id`, `user_id`),
  KEY `idx_htm_user_status` (`user_id`, `status`),
  KEY `idx_htm_tenant_status` (`tenant_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_countries` (
  `id` VARCHAR(36) NOT NULL,
  `country_code` VARCHAR(10) NOT NULL,
  `country_name` VARCHAR(120) NOT NULL,
  `currency_code` VARCHAR(8) NOT NULL,
  `currency_precision` TINYINT UNSIGNED NOT NULL DEFAULT 2,
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
  `date_format` VARCHAR(32) NOT NULL DEFAULT 'd/m/Y',
  `time_format` VARCHAR(32) NOT NULL DEFAULT 'H:i',
  `locale` VARCHAR(24) NOT NULL DEFAULT 'en_NG',
  `tax_config_json` JSON NOT NULL,
  `available_services_json` JSON NOT NULL,
  `payment_providers_json` JSON NOT NULL,
  `legal_compliance_json` JSON NOT NULL,
  `regulatory_approved` TINYINT(1) NOT NULL DEFAULT 0,
  `status` ENUM('draft', 'active', 'disabled') NOT NULL DEFAULT 'draft',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hctry_code` (`country_code`),
  KEY `idx_hctry_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_tenant_country_pricing` (
  `id` VARCHAR(36) NOT NULL,
  `pricing_code` VARCHAR(64) NOT NULL,
  `tenant_id` VARCHAR(36) NOT NULL,
  `country_code` VARCHAR(10) NOT NULL,
  `service_code` VARCHAR(64) NOT NULL,
  `service_name` VARCHAR(160) NOT NULL,
  `currency_code` VARCHAR(8) NOT NULL,
  `upstream_provider_cost` DECIMAL(18,6) NOT NULL DEFAULT 0.000000,
  `upstream_cost_currency` VARCHAR(8) NOT NULL DEFAULT 'USD',
  `customer_price` DECIMAL(18,6) NOT NULL DEFAULT 0.000000,
  `exchange_rate_ref` VARCHAR(64) NULL,
  `exchange_rate_value` DECIMAL(18,6) NULL,
  `pricing_version` INT UNSIGNED NOT NULL DEFAULT 1,
  `approval_status` ENUM('draft', 'pending_approval', 'approved', 'rejected') NOT NULL DEFAULT 'approved',
  `approval_id` VARCHAR(36) NULL,
  `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
  `created_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_htcp_code_ver` (`pricing_code`, `pricing_version`),
  KEY `idx_htcp_lookup` (`tenant_id`, `country_code`, `service_code`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_mobile_devices` (
  `id` VARCHAR(36) NOT NULL,
  `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'tnt_hambaktech',
  `user_id` VARCHAR(36) NOT NULL,
  `device_uuid` VARCHAR(128) NOT NULL,
  `platform` ENUM('android', 'ios', 'web') NOT NULL DEFAULT 'android',
  `device_label` VARCHAR(120) NOT NULL,
  `app_version` VARCHAR(32) NOT NULL DEFAULT '1.0.1',
  `min_supported_version` VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  `push_channel` ENUM('fcm', 'apns', 'webpush', 'none') NOT NULL DEFAULT 'none',
  `push_token_masked` VARCHAR(96) NULL,
  `token_version` INT UNSIGNED NOT NULL DEFAULT 1,
  `session_jti` VARCHAR(128) NULL,
  `api_version` VARCHAR(16) NOT NULL DEFAULT 'v1',
  `status` ENUM('active', 'revoked', 'upgrade_required') NOT NULL DEFAULT 'active',
  `last_seen_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hmd_tenant_user_dev` (`tenant_id`, `user_id`, `device_uuid`),
  KEY `idx_hmd_tenant_user_status` (`tenant_id`, `user_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_integration_contracts` (
  `id` VARCHAR(36) NOT NULL,
  `contract_code` VARCHAR(64) NOT NULL,
  `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'tnt_hambaktech',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `business_unit` VARCHAR(64) NOT NULL DEFAULT 'digital_services',
  `service_category` VARCHAR(64) NOT NULL,
  `adapter_class` VARCHAR(120) NOT NULL,
  `provider_key` VARCHAR(64) NOT NULL,
  `config_json` JSON NOT NULL,
  `rate_limit_rpm` INT NOT NULL DEFAULT 60,
  `pricing_config_json` JSON NOT NULL,
  `health_status` ENUM('unknown', 'healthy', 'degraded', 'unhealthy') NOT NULL DEFAULT 'unknown',
  `approval_required` TINYINT(1) NOT NULL DEFAULT 1,
  `approval_id` VARCHAR(36) NULL,
  `status` ENUM('draft', 'active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
  `created_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hic_code` (`contract_code`),
  KEY `idx_hic_tenant_country_status` (`tenant_id`, `country_code`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Idempotent baseline tenant, country, pricing, and contract seeds
INSERT IGNORE INTO `hacos_tenants`
(`id`, `tenant_code`, `display_name`, `legal_entity_name`, `primary_country_code`, `default_currency`, `branding_json`, `feature_overrides_json`, `settings_json`, `usage_limits_json`, `isolation_mode`, `status`)
VALUES
(
  'tnt_hambaktech',
  'HAMBAKTECH_NG',
  'HambakTech Nigeria (Primary)',
  'HAMBAK TECH & SERVICES LTD',
  'NG',
  'NGN',
  '{"brand_name":"HAMBAK TECH & SERVICES","primary_color":"#4f46e5","portal_domain":"hambaktech.com.ng"}',
  '{"ai_runtime_enabled":true,"commercial_api_enabled":false,"live_wallet_billing_enabled":false}',
  '{"hierarchy":"Platform -> Tenant -> Country -> Business Unit -> Department -> Human & AI Employees","strict_isolation":true}',
  '{"max_departments":25,"max_ai_employees":100,"daily_ai_requests_cap":5000,"monthly_ai_budget_usd":2500}',
  'strict_row_scoped',
  'active'
);

INSERT IGNORE INTO `hacos_countries`
(`id`, `country_code`, `country_name`, `currency_code`, `currency_precision`, `timezone`, `date_format`, `time_format`, `locale`, `tax_config_json`, `available_services_json`, `payment_providers_json`, `legal_compliance_json`, `regulatory_approved`, `status`)
VALUES
(
  'ctr_ng',
  'NG',
  'Nigeria',
  'NGN',
  2,
  'Africa/Lagos',
  'd/m/Y',
  'H:i',
  'en_NG',
  '{"vat_rate_pct":7.5,"wht_applicable":true,"tax_authority":"FIRS"}',
  '["telecom_vtu","nin_verification","bvn_verification","education_pins","printing_services","htda_academy"]',
  '["paystack","flutterwave","manual_bank_transfer"]',
  '{"framework":"NDPA_2023_CBN_NIMC","data_residency_note":"Config readiness does not by itself grant regulatory license."}',
  1,
  'active'
),
(
  'ctr_gh',
  'GH',
  'Ghana (Template — Disabled)',
  'GHS',
  2,
  'Africa/Accra',
  'd/m/Y',
  'H:i',
  'en_GH',
  '{"vat_rate_pct":15.0,"nhil_pct":2.5,"tax_authority":"GRA"}',
  '["telecom_vtu"]',
  '["paystack"]',
  '{"framework":"GH_DATA_PROTECTION_ACT_BOG","regulatory_notice":"Template only: inactive until legal/licensing sign-off."}',
  0,
  'disabled'
),
(
  'ctr_ke',
  'KE',
  'Kenya (Template — Disabled)',
  'KES',
  2,
  'Africa/Nairobi',
  'd/m/Y',
  'H:i',
  'en_KE',
  '{"vat_rate_pct":16.0,"tax_authority":"KRA"}',
  '["telecom_vtu"]',
  '["flutterwave"]',
  '{"framework":"KE_DATA_PROTECTION_ACT_CBK","regulatory_notice":"Template only: inactive until legal/licensing sign-off."}',
  0,
  'disabled'
);

INSERT IGNORE INTO `hacos_tenant_country_pricing`
(`id`, `pricing_code`, `tenant_id`, `country_code`, `service_code`, `service_name`, `currency_code`, `upstream_provider_cost`, `upstream_cost_currency`, `customer_price`, `exchange_rate_ref`, `exchange_rate_value`, `pricing_version`, `approval_status`, `status`)
VALUES
(
  'htcp_ng_nin_std',
  'PRC-NG-NIN-STD',
  'tnt_hambaktech',
  'NG',
  'nin_verification_standard',
  'NIN Verification (Nigeria Baseline)',
  'NGN',
  150.000000,
  'NGN',
  300.000000,
  'NGN-NATIVE-PAR',
  1.000000,
  1,
  'approved',
  'active'
);

INSERT IGNORE INTO `hacos_integration_contracts`
(`id`, `contract_code`, `tenant_id`, `country_code`, `business_unit`, `service_category`, `adapter_class`, `provider_key`, `config_json`, `rate_limit_rpm`, `pricing_config_json`, `health_status`, `approval_required`, `status`)
VALUES
(
  'hic_ng_telecom_vtu',
  'CTR-NG-TELECOM-VTU',
  'tnt_hambaktech',
  'NG',
  'telecom_vtu',
  'telecom',
  'HambakTech\\Services\\Hacos\\Outbound\\TelecomVtuAdapter',
  'thegreendome',
  '{"timeout_ms":15000,"retry_max":2,"supports_sandbox":true}',
  120,
  '{"upstream_cost_tracked_separately":true,"currency":"NGN"}',
  'healthy',
  1,
  'active'
);
