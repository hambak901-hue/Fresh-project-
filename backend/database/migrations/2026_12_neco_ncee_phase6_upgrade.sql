-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 6)
-- Customer Tracking, Secure Document Download Audit Log — Additive Upgrade
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- NON-NEGOTIABLE GUARANTEES:
--   1. Procedure-free SQL ONLY (no CREATE PROCEDURE / CREATE FUNCTION / triggers).
--   2. Zero destructive DROP/TRUNCATE on existing tables or production data.
--   3. Idempotent CREATE TABLE IF NOT EXISTS.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS neco_document_downloads (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    actor_id VARCHAR(36) NOT NULL,
    actor_role VARCHAR(32) NOT NULL DEFAULT 'customer',
    download_type ENUM('single_photocard', 'multi_photocard_zip', 'batch_photocard_zip', 'batch_report_csv') NOT NULL,
    batch_id VARCHAR(36) NULL,
    candidate_id VARCHAR(36) NULL,
    document_id VARCHAR(36) NULL,
    item_count INT UNSIGNED NOT NULL DEFAULT 1,
    reference VARCHAR(120) NULL,
    sha256_verified TINYINT(1) NOT NULL DEFAULT 0,
    ip_address VARCHAR(64) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ndd_user_created (user_id, created_at),
    INDEX idx_ndd_candidate (candidate_id, created_at),
    INDEX idx_ndd_batch (batch_id, created_at),
    INDEX idx_ndd_actor (actor_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
