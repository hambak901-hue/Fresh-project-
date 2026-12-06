-- ==============================================================================
-- HAMBAK TECH & SERVICES — Financial Loss Prevention & Pricing Safeguard
-- Additive Upgrade Migration (Prompt 1)
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- NON-NEGOTIABLE GUARANTEES:
--   1. Procedure-free SQL ONLY (no CREATE PROCEDURE / CREATE FUNCTION / triggers).
--   2. Zero destructive DROP/TRUNCATE on existing tables or production data.
--   3. Preserves all historical transaction amounts, costs, and profits.
--   4. Does NOT invent provider discounts (seeds 0.00% only if absent).
-- ==============================================================================

CREATE TABLE IF NOT EXISTS pricing_subsidy_exceptions (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    service_domain VARCHAR(40) NOT NULL,
    service_key VARCHAR(120) NOT NULL,
    service_name VARCHAR(180) NULL,
    approved_selling_price DECIMAL(15,2) NULL,
    approved_discount_percent DECIMAL(6,2) NULL,
    max_expected_loss_per_txn DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    reason TEXT NOT NULL,
    status ENUM('active', 'revoked', 'expired') NOT NULL DEFAULT 'active',
    approved_by VARCHAR(64) NOT NULL,
    approved_by_name VARCHAR(160) NULL,
    approved_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NULL,
    revoked_by VARCHAR(64) NULL,
    revoked_at DATETIME NULL,
    revoke_reason VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_pse_domain_key_status (service_domain, service_key, status),
    INDEX idx_pse_status_expires (status, expires_at),
    INDEX idx_pse_approved_by (approved_by, approved_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pricing_exception_usage_logs (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    exception_id VARCHAR(36) NOT NULL,
    admin_id VARCHAR(64) NOT NULL,
    service_domain VARCHAR(40) NOT NULL,
    service_key VARCHAR(120) NOT NULL,
    service_name VARCHAR(180) NULL,
    transaction_reference VARCHAR(120) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    approved_selling_price DECIMAL(15,2) NOT NULL,
    expected_cost DECIMAL(15,2) NOT NULL,
    fees_and_commission DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    expected_loss DECIMAL(15,2) NOT NULL,
    reason TEXT NOT NULL,
    approved_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_peul_exception (exception_id, created_at),
    INDEX idx_peul_service (service_domain, service_key, created_at),
    INDEX idx_peul_txn_ref (transaction_reference),
    INDEX idx_peul_admin (admin_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pricing_cost_verifications (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    service_domain VARCHAR(40) NOT NULL,
    service_key VARCHAR(120) NOT NULL,
    provider_id VARCHAR(64) NULL,
    verified_provider_cost DECIMAL(15,2) NULL,
    verified_internal_cost DECIMAL(15,2) NULL,
    verified_selling_price DECIMAL(15,2) NULL,
    evidence_note VARCHAR(500) NULL,
    verified_by VARCHAR(64) NOT NULL,
    verified_by_name VARCHAR(160) NULL,
    verified_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_pcv_domain_key (service_domain, service_key),
    INDEX idx_pcv_verified_at (verified_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed verified 0.00% UlamaData wholesale airtime discount ONLY if not already configured.
-- Never invent an unverified provider discount.
INSERT IGNORE INTO system_settings (setting_key, setting_value, updated_at)
VALUES ('airtime_wholesale_discount_percent', '0.00', NOW());
