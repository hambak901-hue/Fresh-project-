-- ==============================================================================
-- HAMBAK TECH & SERVICES — Accounting Repair & Historical Reconciliation
-- Additive Upgrade Migration (Prompt 2)
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- NON-NEGOTIABLE GUARANTEES:
--   1. Procedure-free SQL ONLY (no CREATE PROCEDURE / CREATE FUNCTION / triggers).
--   2. Zero destructive DROP/TRUNCATE on existing tables or production data.
--   3. NEVER overwrites historical transaction amounts or customer wallet balances.
--   4. Supports auditable, idempotent, row-locked controlled accounting adjustments.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS accounting_adjustments (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    adjustment_reference VARCHAR(64) NOT NULL,
    idempotency_key VARCHAR(128) NULL,
    original_reference VARCHAR(140) NOT NULL,
    original_entry_id VARCHAR(64) NULL,
    adjustment_type ENUM(
        'refund_correction',
        'cost_separation',
        'wallet_reconciliation',
        'revenue_correction',
        'provider_cost_correction',
        'fee_correction',
        'expense_correction',
        'opening_balance_note'
    ) NOT NULL,
    account_affected VARCHAR(100) NOT NULL,
    user_id VARCHAR(64) NULL,
    original_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    corrected_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    delta_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    external_provider_cost DECIMAL(15,2) NULL,
    internal_fulfilment_cost DECIMAL(15,2) NULL,
    other_direct_cost DECIMAL(15,2) NULL,
    discrepancy_classification VARCHAR(64) NULL,
    reason TEXT NOT NULL,
    supporting_evidence TEXT NOT NULL,
    approval_status ENUM('pending', 'approved', 'rejected', 'voided') NOT NULL DEFAULT 'pending',
    created_by VARCHAR(64) NOT NULL,
    created_by_name VARCHAR(160) NULL,
    approved_by VARCHAR(64) NULL,
    approved_by_name VARCHAR(160) NULL,
    approved_at DATETIME NULL,
    approval_note VARCHAR(500) NULL,
    posted_accounting_entry_id VARCHAR(64) NULL,
    metadata JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_aa_adj_ref (adjustment_reference),
    UNIQUE KEY uq_aa_idempotency (idempotency_key),
    INDEX idx_aa_orig_ref (original_reference),
    INDEX idx_aa_status_created (approval_status, created_at),
    INDEX idx_aa_type (adjustment_type),
    INDEX idx_aa_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounting_adjustment_audit_logs (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    adjustment_id VARCHAR(36) NOT NULL,
    adjustment_reference VARCHAR(64) NOT NULL,
    action ENUM('created', 'approved', 'posted', 'rejected', 'voided') NOT NULL,
    actor_id VARCHAR(64) NOT NULL,
    actor_name VARCHAR(160) NULL,
    actor_role VARCHAR(40) NULL,
    ip_address VARCHAR(64) NULL,
    note VARCHAR(500) NULL,
    before_snapshot JSON NULL,
    after_snapshot JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_aaal_adj_created (adjustment_id, created_at),
    INDEX idx_aaal_actor (actor_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
