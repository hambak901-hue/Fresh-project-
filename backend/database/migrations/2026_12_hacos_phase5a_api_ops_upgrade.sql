-- ============================================================================
-- HAMBAKTECH HACOS — PHASE 5A PUBLIC API, PRICING, WEBHOOKS & AI OPS (UPGRADE)
-- ============================================================================
-- Additive, idempotent MySQL 8.0+ migration.
-- Guarantees:
--   - Zero destructive changes to retail tables, customer wallets, or history.
--   - Preserves the 7 loss-protected Ulamadata plans untouched.
--   - Keeps customer_api_access_enabled = 0 and live_wallet_billing_enabled = 0.
--   - Zero Runware standalone API resale endpoints.
--   - Strict tenant isolation on webhooks, deliveries, and developer incidents.
-- ============================================================================

-- 1. Extend `hacos_commercial_services.category` ENUM to include `cable`
ALTER TABLE `hacos_commercial_services`
    MODIFY COLUMN `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal', 'telecom', 'bills', 'cable', 'education', 'identity', 'printing') NOT NULL DEFAULT 'text';

-- 2. Separate Developer API Pricing (distinct from retail customer pricing)
CREATE TABLE IF NOT EXISTS `hacos_developer_api_pricing` (
    `id` VARCHAR(36) NOT NULL,
    `service_domain` VARCHAR(32) NOT NULL,
    `service_key` VARCHAR(80) NOT NULL,
    `service_name` VARCHAR(160) NOT NULL,
    `endpoint_key` VARCHAR(64) NULL,
    `linked_retail_table` VARCHAR(64) NULL,
    `linked_retail_id` VARCHAR(64) NULL,
    `wholesale_cost_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `retail_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `developer_unit_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `developer_fee_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    `min_margin_pct` DECIMAL(6,2) NOT NULL DEFAULT 2.00,
    `loss_protected` TINYINT(1) NOT NULL DEFAULT 0,
    `loss_reason` VARCHAR(255) NULL,
    `ceo_approved` TINYINT(1) NOT NULL DEFAULT 0,
    `approved_by_user_id` VARCHAR(36) NULL,
    `approved_at` DATETIME NULL,
    `status` ENUM('draft', 'pending_ceo_review', 'approved', 'paused', 'blocked_loss') NOT NULL DEFAULT 'pending_ceo_review',
    `notes` VARCHAR(500) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdap_domain_key` (`service_domain`, `service_key`),
    KEY `idx_hdap_status` (`status`),
    KEY `idx_hdap_loss` (`loss_protected`, `ceo_approved`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Outbound Developer Webhooks (AEAD-encrypted HMAC secret, SSRF-validated HTTPS URL)
CREATE TABLE IF NOT EXISTS `hacos_developer_webhooks` (
    `id` VARCHAR(36) NOT NULL,
    `api_account_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `app_id` VARCHAR(36) NULL,
    `webhook_url` VARCHAR(255) NOT NULL,
    `signing_secret_encrypted` TEXT NOT NULL,
    `signing_secret_masked` VARCHAR(48) NOT NULL,
    `subscribed_events_json` JSON NOT NULL,
    `environment` ENUM('sandbox', 'production') NOT NULL DEFAULT 'sandbox',
    `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
    `consecutive_failures` INT NOT NULL DEFAULT 0,
    `last_delivery_at` DATETIME NULL,
    `last_http_status` INT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hdw_user_status` (`user_id`, `status`),
    KEY `idx_hdw_acct_env` (`api_account_id`, `environment`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Outbound Developer Webhook Delivery Logs & Retry Queue
CREATE TABLE IF NOT EXISTS `hacos_developer_webhook_deliveries` (
    `id` VARCHAR(36) NOT NULL,
    `webhook_id` VARCHAR(36) NOT NULL,
    `api_account_id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `event_type` VARCHAR(80) NOT NULL,
    `event_id` VARCHAR(64) NOT NULL,
    `idempotency_key` VARCHAR(120) NOT NULL,
    `request_id` VARCHAR(64) NULL,
    `payload_json` JSON NOT NULL,
    `signature_header` VARCHAR(160) NULL,
    `attempt_count` INT NOT NULL DEFAULT 0,
    `max_attempts` INT NOT NULL DEFAULT 5,
    `http_status` INT NULL,
    `latency_ms` INT NOT NULL DEFAULT 0,
    `status` ENUM('pending', 'delivered', 'retrying', 'failed', 'dead_letter') NOT NULL DEFAULT 'pending',
    `last_error` VARCHAR(500) NULL,
    `next_retry_at` DATETIME NULL,
    `delivered_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdwd_wh_idem` (`webhook_id`, `idempotency_key`),
    KEY `idx_hdwd_user_time` (`user_id`, `created_at`),
    KEY `idx_hdwd_status_retry` (`status`, `next_retry_at`),
    KEY `idx_hdwd_req` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. AI-Operated API Incidents & Developer Support Cases
CREATE TABLE IF NOT EXISTS `hacos_api_incidents` (
    `id` VARCHAR(36) NOT NULL,
    `incident_code` VARCHAR(48) NOT NULL,
    `dedupe_fingerprint` CHAR(64) NOT NULL,
    `source` ENUM('automated_scan', 'developer_support', 'ceo_command', 'webhook_monitor', 'reconciliation') NOT NULL DEFAULT 'automated_scan',
    `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
    `category` VARCHAR(64) NOT NULL DEFAULT 'api_error',
    `service_domain` VARCHAR(48) NOT NULL DEFAULT 'gateway',
    `endpoint_key` VARCHAR(64) NULL,
    `request_id` VARCHAR(64) NULL,
    `api_account_id` VARCHAR(36) NULL,
    `user_id` VARCHAR(36) NULL,
    `title` VARCHAR(180) NOT NULL,
    `description` TEXT NOT NULL,
    `sanitised_trace_json` JSON NULL,
    `error_frequency` INT NOT NULL DEFAULT 1,
    `business_impact` VARCHAR(255) NULL,
    `root_cause` TEXT NULL,
    `recommended_fix` TEXT NULL,
    `assigned_to_type` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'ai_employee',
    `assigned_to_id` VARCHAR(64) NULL,
    `assigned_to_code` VARCHAR(48) NOT NULL DEFAULT 'AIDEV',
    `repair_classification` ENUM('low_risk_auto_eligible', 'ceo_approval_required', 'manual_only') NOT NULL DEFAULT 'ceo_approval_required',
    `requires_ceo_approval` TINYINT(1) NOT NULL DEFAULT 1,
    `approval_id` VARCHAR(36) NULL,
    `status` ENUM('open', 'investigating', 'awaiting_approval', 'repairing', 'verifying', 'resolved', 'closed', 'blocked') NOT NULL DEFAULT 'open',
    `resolution_summary` TEXT NULL,
    `regression_verified` TINYINT(1) NOT NULL DEFAULT 0,
    `live_verified` TINYINT(1) NOT NULL DEFAULT 0,
    `developer_notified_at` DATETIME NULL,
    `resolved_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hai_code` (`incident_code`),
    KEY `idx_hai_dedupe` (`dedupe_fingerprint`, `status`),
    KEY `idx_hai_status_sev` (`status`, `severity`),
    KEY `idx_hai_user` (`user_id`, `created_at`),
    KEY `idx_hai_endpoint` (`endpoint_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Immutable 12-Step AI Diagnosis & Resolution Evidence Timeline
CREATE TABLE IF NOT EXISTS `hacos_api_incident_events` (
    `id` VARCHAR(36) NOT NULL,
    `incident_id` VARCHAR(36) NOT NULL,
    `step_number` INT NOT NULL DEFAULT 1,
    `step_name` VARCHAR(64) NOT NULL,
    `actor_type` VARCHAR(32) NOT NULL DEFAULT 'system',
    `actor_id` VARCHAR(64) NULL,
    `actor_code` VARCHAR(48) NULL,
    `event_type` VARCHAR(64) NOT NULL,
    `message` TEXT NOT NULL,
    `evidence_json` JSON NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_haie_incident_time` (`incident_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Seed Cable TV Commercial Tariff (Paused by Default)
INSERT IGNORE INTO `hacos_commercial_services`
    (`id`, `service_code`, `service_name`, `description`, `category`, `plan_tier`, `pricing_unit`, `internal_provider_cost_usd`, `customer_price_usd`, `customer_price_ngn`, `min_charge_usd`, `usage_allowance`, `currency_code`, `availability_status`, `current_version`, `effective_date`)
VALUES
    ('csrv_pub_cable', 'PUB-CABLE', 'Public API Cable TV Subscription', 'Approved partner DSTV/GOtv/Startimes subscription tariff via live cable fulfilment.', 'cable', 'payg', 'per_request', 0.015000, 0.045000, 75.00, 0.015000, 0, 'NGN', 'paused', 1, '2026-12-01');
