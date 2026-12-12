-- ============================================================================
-- HAMBAKTECH HACOS — PHASE Q INBOUND PUBLIC API GATEWAY (UPGRADE)
-- ============================================================================
-- Additive, idempotent MySQL 8.0+ migration.
-- Strict Boundary:
--   - Phase P connects outbound to external providers.
--   - Phase Q exposes ONLY approved public endpoints under /api/v1/public/*.
--   - Internal /api/v1/hacos/* and /api/admin/* endpoints are NEVER exposed.
--   - Customer API access & live wallet billing remain FAIL-CLOSED by default.
--   - Standalone Runware API resale remains HARD-BLOCKED.
-- ============================================================================

-- 1. Extend `hacos_customer_api_keys` with app binding, environment, scopes, IP allowlist & rotation lineage
SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `app_id` VARCHAR(36) NULL AFTER `api_account_id`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_customer_api_keys' AND COLUMN_NAME = 'app_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `environment` ENUM(\'sandbox\', \'production\') NOT NULL DEFAULT \'sandbox\' AFTER `secret_masked`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_customer_api_keys' AND COLUMN_NAME = 'environment');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `scopes_json` JSON NULL AFTER `allowed_service_codes_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_customer_api_keys' AND COLUMN_NAME = 'scopes_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `ip_allowlist_json` JSON NULL AFTER `scopes_json`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_customer_api_keys' AND COLUMN_NAME = 'ip_allowlist_json');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `rotated_from_key_id` VARCHAR(36) NULL AFTER `revoked_at`', 'SELECT 1')
    FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_customer_api_keys' AND COLUMN_NAME = 'rotated_from_key_id');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Ensure `hacos_commercial_services.category` supports non-AI business API domains cleanly
ALTER TABLE `hacos_commercial_services`
    MODIFY COLUMN `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal', 'telecom', 'bills', 'education', 'identity', 'printing') NOT NULL DEFAULT 'text';

-- 2. Partner / Customer Public API Applications
CREATE TABLE IF NOT EXISTS `hacos_public_api_apps` (
    `id` VARCHAR(36) NOT NULL,
    `api_account_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `app_code` VARCHAR(48) NOT NULL,
    `app_name` VARCHAR(120) NOT NULL,
    `description` VARCHAR(500) NULL,
    `environment` ENUM('sandbox', 'production') NOT NULL DEFAULT 'sandbox',
    `allowed_scopes_json` JSON NOT NULL,
    `ip_allowlist_json` JSON NOT NULL,
    `webhook_url` VARCHAR(255) NULL,
    `max_payload_bytes` INT NOT NULL DEFAULT 65536,
    `status` ENUM('pending_approval', 'active', 'suspended', 'revoked') NOT NULL DEFAULT 'pending_approval',
    `approval_id` VARCHAR(36) NULL,
    `terms_accepted_at` DATETIME NULL,
    `approved_by_user_id` VARCHAR(36) NULL,
    `approved_at` DATETIME NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hpaa_code` (`app_code`),
    KEY `idx_hpaa_acct_status` (`api_account_id`, `status`),
    KEY `idx_hpaa_user_status` (`user_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Approved Inbound Public API Endpoints Catalogue
CREATE TABLE IF NOT EXISTS `hacos_public_api_endpoints` (
    `id` VARCHAR(36) NOT NULL,
    `endpoint_key` VARCHAR(64) NOT NULL,
    `http_method` ENUM('GET', 'POST') NOT NULL DEFAULT 'GET',
    `path_pattern` VARCHAR(120) NOT NULL,
    `service_category` VARCHAR(32) NOT NULL DEFAULT 'system',
    `summary` VARCHAR(150) NOT NULL,
    `description` TEXT NULL,
    `required_scope` VARCHAR(64) NOT NULL,
    `outbound_service_code` VARCHAR(64) NULL,
    `linked_commercial_service_code` VARCHAR(64) NULL,
    `requires_wallet_billing` TINYINT(1) NOT NULL DEFAULT 0,
    `is_runware_derived` TINYINT(1) NOT NULL DEFAULT 0,
    `sandbox_supported` TINYINT(1) NOT NULL DEFAULT 1,
    `production_supported` TINYINT(1) NOT NULL DEFAULT 0,
    `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
    `rate_limit_rpm` INT NOT NULL DEFAULT 30,
    `max_payload_bytes` INT NOT NULL DEFAULT 65536,
    `request_schema_json` JSON NULL,
    `response_example_json` JSON NULL,
    `error_codes_json` JSON NULL,
    `updated_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hpae_key` (`endpoint_key`),
    UNIQUE KEY `uq_hpae_method_path` (`http_method`, `path_pattern`),
    KEY `idx_hpae_cat_enabled` (`service_category`, `is_enabled`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Inbound Public API Request, Correlation & Idempotency Audit Log
CREATE TABLE IF NOT EXISTS `hacos_public_api_requests` (
    `id` VARCHAR(36) NOT NULL,
    `request_id` VARCHAR(64) NOT NULL,
    `idempotency_key` VARCHAR(120) NULL,
    `payload_sha256` CHAR(64) NULL,
    `api_account_id` VARCHAR(36) NULL,
    `api_key_id` VARCHAR(36) NULL,
    `app_id` VARCHAR(36) NULL,
    `user_id` VARCHAR(36) NULL,
    `endpoint_key` VARCHAR(64) NULL,
    `http_method` VARCHAR(12) NOT NULL,
    `request_path` VARCHAR(191) NOT NULL,
    `environment` ENUM('sandbox', 'production') NOT NULL DEFAULT 'sandbox',
    `billing_mode` ENUM('none', 'sandbox_dry_run', 'live_wallet') NOT NULL DEFAULT 'none',
    `sandbox_simulated` TINYINT(1) NOT NULL DEFAULT 1,
    `status` ENUM('success', 'blocked', 'failed', 'rate_limited') NOT NULL DEFAULT 'blocked',
    `http_status` INT NOT NULL DEFAULT 403,
    `latency_ms` INT NOT NULL DEFAULT 0,
    `request_bytes` INT NOT NULL DEFAULT 0,
    `error_code` VARCHAR(80) NULL,
    `client_ip_hash` CHAR(64) NOT NULL,
    `units_consumed` INT NOT NULL DEFAULT 1,
    `charged_amount_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `wallet_transaction_id` VARCHAR(36) NULL,
    `response_snapshot_json` JSON NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hpar_req` (`request_id`),
    UNIQUE KEY `uq_hpar_acct_idem` (`api_account_id`, `idempotency_key`),
    KEY `idx_hpar_acct_time` (`api_account_id`, `created_at`),
    KEY `idx_hpar_key_time` (`api_key_id`, `created_at`),
    KEY `idx_hpar_status_time` (`status`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Inbound Public API Abuse / Brute-Force Lockout Counters
CREATE TABLE IF NOT EXISTS `hacos_public_api_abuse_counters` (
    `id` VARCHAR(36) NOT NULL,
    `subject_key` VARCHAR(128) NOT NULL,
    `failure_count` INT NOT NULL DEFAULT 0,
    `window_started_at` DATETIME NOT NULL,
    `blocked_until` DATETIME NULL,
    `last_error_code` VARCHAR(80) NULL,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hpaac_subject` (`subject_key`),
    KEY `idx_hpaac_blocked` (`blocked_until`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Idempotent Seed: Approved Commercial Service Tariffs (Paused by Default)
INSERT IGNORE INTO `hacos_commercial_services`
    (`id`, `service_code`, `service_name`, `description`, `category`, `plan_tier`, `pricing_unit`, `internal_provider_cost_usd`, `customer_price_usd`, `customer_price_ngn`, `min_charge_usd`, `usage_allowance`, `currency_code`, `availability_status`, `current_version`, `effective_date`)
VALUES
    ('csrv_pub_airtime', 'PUB-AIRTIME', 'Public API Telecom Airtime Vend', 'Approved partner airtime top-up tariff via Phase P telecom failover.', 'telecom', 'payg', 'per_request', 0.005000, 0.015000, 25.00, 0.010000, 0, 'NGN', 'paused', 1, '2026-12-01'),
    ('csrv_pub_data', 'PUB-DATA', 'Public API Mobile Data Vend', 'Approved partner data bundle tariff via Phase P telecom failover.', 'telecom', 'payg', 'per_request', 0.010000, 0.030000, 50.00, 0.010000, 0, 'NGN', 'paused', 1, '2026-12-01'),
    ('csrv_pub_elec', 'PUB-ELECTRICITY', 'Public API Electricity Bill Payment', 'Approved electricity meter vend tariff via VTpass outbound adapter.', 'bills', 'payg', 'per_request', 0.020000, 0.062500, 100.00, 0.020000, 0, 'NGN', 'paused', 1, '2026-12-01'),
    ('csrv_pub_exam', 'PUB-EXAM-PIN', 'Public API Education Exam PIN', 'Approved WAEC/NECO/JAMB exam PIN purchase tariff.', 'education', 'payg', 'per_request', 0.050000, 0.125000, 200.00, 0.050000, 0, 'NGN', 'paused', 1, '2026-12-01'),
    ('csrv_pub_nin', 'PUB-NIN-VERIFY', 'Public API Masked NIN Verification', 'Approved NIMC NIN verification tariff with mandatory PII masking.', 'identity', 'payg', 'per_request', 0.060000, 0.150000, 250.00, 0.060000, 0, 'NGN', 'paused', 1, '2026-12-01'),
    ('csrv_pub_bvn', 'PUB-BVN-VERIFY', 'Public API Masked BVN Verification', 'Approved BVN verification tariff with mandatory PII masking.', 'identity', 'payg', 'per_request', 0.050000, 0.125000, 200.00, 0.050000, 0, 'NGN', 'paused', 1, '2026-12-01');

-- 7. Idempotent Seed: Approved Public API Endpoint Catalogue (Zero Internal / Admin / Runware Endpoints)
INSERT IGNORE INTO `hacos_public_api_endpoints`
    (`id`, `endpoint_key`, `http_method`, `path_pattern`, `service_category`, `summary`, `description`, `required_scope`, `outbound_service_code`, `linked_commercial_service_code`, `requires_wallet_billing`, `is_runware_derived`, `sandbox_supported`, `production_supported`, `is_enabled`, `rate_limit_rpm`, `max_payload_bytes`, `request_schema_json`, `response_example_json`, `error_codes_json`)
VALUES
    ('hpae_health', 'public.health', 'GET', '/api/v1/public/health', 'system', 'Public API Gateway Health & Gate Status', 'Unauthenticated gateway availability check disclosing coarse gate posture without internal infrastructure details.', 'public:read', NULL, NULL, 0, 0, 1, 1, 1, 120, 8192,
     '{"type":"object","properties":{}}',
     '{"success":true,"status":"ok","version":"v1","gateway_access":"disabled_by_ceo_gate"}',
     '["RATE_LIMIT_EXCEEDED"]'),
    ('hpae_services', 'public.services.list', 'GET', '/api/v1/public/services', 'catalog', 'List Approved Public Services & Tariffs', 'Lists active partner-callable endpoints and published non-wholesale customer tariffs.', 'catalog:read', NULL, NULL, 0, 0, 1, 1, 1, 60, 16384,
     '{"type":"object","properties":{"category":{"type":"string"}}}',
     '{"success":true,"services":[{"endpoint_key":"public.telecom.airtime","method":"POST","path":"/api/v1/public/telecom/airtime"}]}',
     '["PUBLIC_API_DISABLED","PUBLIC_API_KEY_REQUIRED","INVALID_API_KEY"]'),
    ('hpae_account', 'public.account.summary', 'GET', '/api/v1/public/account', 'account', 'Developer API Account & Quota Summary', 'Returns authenticated partner account quota, spend cap, allowed scopes, and recent call counters.', 'account:read', NULL, NULL, 0, 0, 1, 1, 1, 60, 16384,
     '{"type":"object","properties":{}}',
     '{"success":true,"account":{"account_code":"API-DEMO01","environment":"sandbox","rpm_limit":30}}',
     '["PUBLIC_API_DISABLED","PUBLIC_API_KEY_REQUIRED","INSUFFICIENT_API_SCOPE"]'),
    ('hpae_tplans', 'public.telecom.plans', 'GET', '/api/v1/public/telecom/plans', 'telecom', 'Query Available Telecom Data & Bill Plans', 'Returns public data plans and network service codes without exposing wholesale margins.', 'telecom:read', NULL, NULL, 0, 0, 1, 1, 1, 60, 16384,
     '{"type":"object","properties":{"network":{"type":"string","enum":["MTN","AIRTEL","GLO","9MOBILE"]}}}',
     '{"success":true,"network":"MTN","plans":[{"plan_code":"MTN-1GB-30D","amount_ngn":350}]}',
     '["PUBLIC_API_DISABLED","INSUFFICIENT_API_SCOPE","RATE_LIMIT_EXCEEDED"]'),
    ('hpae_airtime', 'public.telecom.airtime', 'POST', '/api/v1/public/telecom/airtime', 'telecom', 'Vend Telecom Airtime Top-Up', 'Idempotent airtime purchase routed through Phase P outbound telecom failover.', 'telecom:write', 'airtime', 'PUB-AIRTIME', 1, 0, 1, 0, 1, 30, 32768,
     '{"type":"object","required":["network","phone","amount_ngn"],"properties":{"network":{"type":"string"},"phone":{"type":"string"},"amount_ngn":{"type":"number","minimum":50,"maximum":50000}}}',
     '{"success":true,"reference":"PUB-AIR-001","status":"sandbox_simulated","charged_amount_ngn":0}',
     '["IDEMPOTENCY_KEY_REQUIRED","IDEMPOTENCY_CONFLICT","LIVE_WALLET_BILLING_DISABLED","INSUFFICIENT_API_SCOPE"]'),
    ('hpae_data', 'public.telecom.data', 'POST', '/api/v1/public/telecom/data', 'telecom', 'Vend Mobile Data Bundle', 'Idempotent mobile data bundle purchase routed through Phase P outbound failover.', 'telecom:write', 'data', 'PUB-DATA', 1, 0, 1, 0, 1, 30, 32768,
     '{"type":"object","required":["network","phone","plan_code"],"properties":{"network":{"type":"string"},"phone":{"type":"string"},"plan_code":{"type":"string"},"amount_ngn":{"type":"number"}}}',
     '{"success":true,"reference":"PUB-DAT-001","status":"sandbox_simulated","charged_amount_ngn":0}',
     '["IDEMPOTENCY_KEY_REQUIRED","IDEMPOTENCY_CONFLICT","LIVE_WALLET_BILLING_DISABLED","INSUFFICIENT_API_SCOPE"]'),
    ('hpae_elec', 'public.bills.electricity', 'POST', '/api/v1/public/bills/electricity', 'bills', 'Pay Electricity Utility Bill', 'Idempotent electricity meter vend routed through approved Phase P utilities provider.', 'bills:write', 'electricity', 'PUB-ELECTRICITY', 1, 0, 1, 0, 1, 20, 32768,
     '{"type":"object","required":["disco","meter_number","meter_type","amount_ngn"],"properties":{"disco":{"type":"string"},"meter_number":{"type":"string"},"meter_type":{"type":"string","enum":["prepaid","postpaid"]},"amount_ngn":{"type":"number","minimum":500}}}',
     '{"success":true,"reference":"PUB-ELC-001","status":"sandbox_simulated","charged_amount_ngn":0}',
     '["IDEMPOTENCY_KEY_REQUIRED","IDEMPOTENCY_CONFLICT","LIVE_WALLET_BILLING_DISABLED","INSUFFICIENT_API_SCOPE"]'),
    ('hpae_exam', 'public.education.exam_pin', 'POST', '/api/v1/public/education/exam-pin', 'education', 'Purchase Education Exam PIN', 'Idempotent WAEC/NECO/JAMB PIN fulfillment via approved Phase P provider.', 'education:write', 'exam_pin', 'PUB-EXAM-PIN', 1, 0, 1, 0, 1, 20, 32768,
     '{"type":"object","required":["exam_body","quantity"],"properties":{"exam_body":{"type":"string","enum":["WAEC","NECO","JAMB"]},"quantity":{"type":"integer","minimum":1,"maximum":10}}}',
     '{"success":true,"reference":"PUB-EXM-001","status":"sandbox_simulated","charged_amount_ngn":0}',
     '["IDEMPOTENCY_KEY_REQUIRED","IDEMPOTENCY_CONFLICT","LIVE_WALLET_BILLING_DISABLED"]'),
    ('hpae_nin', 'public.identity.nin_verify', 'POST', '/api/v1/public/identity/nin-verify', 'identity', 'Verify NIN (Masked Output)', 'Idempotent NIN verification via Phase P failover with strict PII masking.', 'identity:verify', 'nin_verify', 'PUB-NIN-VERIFY', 1, 0, 1, 0, 1, 20, 32768,
     '{"type":"object","required":["nin"],"properties":{"nin":{"type":"string","pattern":"^[0-9]{11}$"}}}',
     '{"success":true,"verified":true,"nin_masked":"123*******1","full_name":"SANDBOX DEMO USER"}',
     '["IDEMPOTENCY_KEY_REQUIRED","INVALID_INPUT","INSUFFICIENT_API_SCOPE","LIVE_WALLET_BILLING_DISABLED"]'),
    ('hpae_bvn', 'public.identity.bvn_verify', 'POST', '/api/v1/public/identity/bvn-verify', 'identity', 'Verify BVN (Masked Output)', 'Idempotent BVN verification via Phase P failover with strict PII masking.', 'identity:verify', 'bvn_verify', 'PUB-BVN-VERIFY', 1, 0, 1, 0, 1, 20, 32768,
     '{"type":"object","required":["bvn"],"properties":{"bvn":{"type":"string","pattern":"^[0-9]{11}$"}}}',
     '{"success":true,"verified":true,"bvn_masked":"222*******2","full_name":"SANDBOX DEMO USER"}',
     '["IDEMPOTENCY_KEY_REQUIRED","INVALID_INPUT","INSUFFICIENT_API_SCOPE","LIVE_WALLET_BILLING_DISABLED"]'),
    ('hpae_print', 'public.printing.catalog', 'GET', '/api/v1/public/printing/catalog', 'printing', 'List Approved Printing Categories & Turnaround Tiers', 'Read-only public catalogue of approved HambakTech printing specifications.', 'printing:read', NULL, NULL, 0, 0, 1, 1, 1, 60, 16384,
     '{"type":"object","properties":{}}',
     '{"success":true,"categories":[{"code":"A4_DOC_PRINT","name":"Document Printing (A4)"},{"code":"ID_CARD_PVC","name":"PVC Identity Cards"}]}',
     '["PUBLIC_API_DISABLED","INSUFFICIENT_API_SCOPE"]');
