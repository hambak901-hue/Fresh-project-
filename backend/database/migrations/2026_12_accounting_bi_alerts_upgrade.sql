-- ==============================================================================
-- HAMBAK TECH & SERVICES — Business Intelligence, Financial Alerts & Periodic Reports
-- Additive Upgrade Migration (Prompt 3)
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- NON-NEGOTIABLE GUARANTEES:
--   1. Procedure-free SQL ONLY (no CREATE PROCEDURE / CREATE FUNCTION / triggers).
--   2. Zero destructive DROP/TRUNCATE on existing tables or production data.
--   3. Deduplicated alerts & deduplicated weekly/monthly/yearly email logs.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS financial_alerts (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    dedupe_key VARCHAR(160) NOT NULL,
    alert_type VARCHAR(64) NOT NULL,
    severity ENUM('critical', 'high', 'medium', 'info') NOT NULL DEFAULT 'medium',
    title VARCHAR(200) NOT NULL,
    explanation TEXT NOT NULL,
    transaction_reference VARCHAR(140) NULL,
    service_domain VARCHAR(64) NULL,
    provider_id VARCHAR(64) NULL,
    expected_amount DECIMAL(15,2) NULL,
    recorded_amount DECIMAL(15,2) NULL,
    difference_amount DECIMAL(15,2) NULL,
    status ENUM('open', 'acknowledged', 'investigating', 'resolved', 'dismissed') NOT NULL DEFAULT 'open',
    assigned_to VARCHAR(64) NULL,
    assigned_to_name VARCHAR(160) NULL,
    acknowledged_by VARCHAR(64) NULL,
    acknowledged_at DATETIME NULL,
    investigation_notes TEXT NULL,
    resolved_by VARCHAR(64) NULL,
    resolved_at DATETIME NULL,
    resolution_note VARCHAR(500) NULL,
    first_detected_at DATETIME NOT NULL,
    last_detected_at DATETIME NOT NULL,
    detection_count INT UNSIGNED NOT NULL DEFAULT 1,
    email_notified_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_fa_dedupe_status (dedupe_key, status),
    INDEX idx_fa_severity_status (severity, status, last_detected_at),
    INDEX idx_fa_type (alert_type),
    INDEX idx_fa_ref (transaction_reference)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounting_periodic_report_logs (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    report_key VARCHAR(80) NOT NULL,
    period_type ENUM('daily', 'weekly', 'monthly', 'yearly') NOT NULL,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    timezone VARCHAR(40) NOT NULL DEFAULT 'Africa/Lagos',
    triggered_by VARCHAR(64) NOT NULL DEFAULT 'cron',
    recipients TEXT NULL,
    status ENUM('sent', 'skipped', 'failed') NOT NULL DEFAULT 'sent',
    summary_snapshot JSON NULL,
    error_message VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_aprl_report_key (report_key),
    INDEX idx_aprl_type_created (period_type, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
