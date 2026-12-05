-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 4)
-- Wallet Checkout, Atomic Payment Receipts, Centre Locking & Safe Refund Columns
-- Additive, Idempotent, 100% Procedure-Free Upgrade Migration
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
-- ==============================================================================

-- 1. neco_candidates.paid_at
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'paid_at'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN paid_at DATETIME NULL AFTER payment_status",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. neco_candidates.portal_cost (confidential internal snapshot)
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'portal_cost'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN portal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER unit_price",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. neco_candidates.internal_cost (confidential internal snapshot)
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'internal_cost'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN internal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER portal_cost",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. neco_candidates.cancelled_at
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'cancelled_at'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN cancelled_at DATETIME NULL AFTER refunded_at",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. neco_candidates.cancelled_by
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'cancelled_by'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN cancelled_by VARCHAR(36) NULL AFTER cancelled_at",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6. neco_candidates.cancellation_reason
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'cancellation_reason'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_candidates ADD COLUMN cancellation_reason TEXT NULL AFTER cancelled_by",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 7. neco_batch_payments.registration_type
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'registration_type'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_batch_payments ADD COLUMN registration_type ENUM('individual', 'school_bulk') NOT NULL DEFAULT 'school_bulk' AFTER user_id",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 8. neco_batch_payments.source_batch_id (tracks source draft batch for partial splits)
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'source_batch_id'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_batch_payments ADD COLUMN source_batch_id VARCHAR(36) NULL AFTER batch_id",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 9. neco_batch_payments.refunded_amount
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'refunded_amount'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_batch_payments ADD COLUMN refunded_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER total_amount",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 10. neco_batch_payments.refunded_at
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'refunded_at'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_batch_payments ADD COLUMN refunded_at DATETIME NULL AFTER paid_at",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 11. neco_batch_payments.operation_fingerprint (prevents reusing idempotency key for a different checkout scope)
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'operation_fingerprint'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_batch_payments ADD COLUMN operation_fingerprint VARCHAR(64) NULL AFTER idempotency_key",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 12. neco_batch_payments.metadata
SET @has_col := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'metadata'
);
SET @sql := IF(
    @has_col = 0,
    "ALTER TABLE neco_batch_payments ADD COLUMN metadata JSON NULL AFTER status",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 13. Index on neco_candidates.payment_reference
SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'idx_nc_pay_ref'
);
SET @sql := IF(
    @has_idx = 0,
    "ALTER TABLE neco_candidates ADD INDEX idx_nc_pay_ref (payment_reference)",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 14. Index on neco_batch_payments (user_id, created_at)
SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND INDEX_NAME = 'idx_nbp_user_created'
);
SET @sql := IF(
    @has_idx = 0,
    "ALTER TABLE neco_batch_payments ADD INDEX idx_nbp_user_created (user_id, created_at)",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 15. Index on neco_batch_payment_items (payment_id)
SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payment_items' AND INDEX_NAME = 'idx_nbpi_payment'
);
SET @sql := IF(
    @has_idx = 0,
    "ALTER TABLE neco_batch_payment_items ADD INDEX idx_nbpi_payment (payment_id)",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
