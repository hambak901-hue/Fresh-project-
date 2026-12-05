-- ==============================================================================
-- HAMBAK TECH & SERVICES — NECO NCEE Registration Project (Phase 4)
-- Safe Guarded Rollback Migration (Procedure-Free)
-- Refuses to drop Phase 4 columns if paid NECO payment records exist.
-- ==============================================================================

SET @paid_rows := (SELECT COUNT(*) FROM neco_batch_payments WHERE status IN ('successful', 'partially_refunded', 'refunded'));

-- Drop indexes only when safe
SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payment_items' AND INDEX_NAME = 'idx_nbpi_payment'
);
SET @sql := IF(@paid_rows = 0 AND @has_idx > 0, 'ALTER TABLE neco_batch_payment_items DROP INDEX idx_nbpi_payment', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND INDEX_NAME = 'idx_nbp_user_created'
);
SET @sql := IF(@paid_rows = 0 AND @has_idx > 0, 'ALTER TABLE neco_batch_payments DROP INDEX idx_nbp_user_created', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_idx := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND INDEX_NAME = 'idx_nc_pay_ref'
);
SET @sql := IF(@paid_rows = 0 AND @has_idx > 0, 'ALTER TABLE neco_candidates DROP INDEX idx_nc_pay_ref', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Drop additive columns on neco_batch_payments only when no paid records exist
SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'metadata');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_batch_payments DROP COLUMN metadata', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'operation_fingerprint');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_batch_payments DROP COLUMN operation_fingerprint', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'refunded_at');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_batch_payments DROP COLUMN refunded_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'refunded_amount');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_batch_payments DROP COLUMN refunded_amount', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'source_batch_id');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_batch_payments DROP COLUMN source_batch_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_batch_payments' AND COLUMN_NAME = 'registration_type');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_batch_payments DROP COLUMN registration_type', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Drop additive columns on neco_candidates only when no paid records exist
SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'cancellation_reason');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_candidates DROP COLUMN cancellation_reason', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'cancelled_by');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_candidates DROP COLUMN cancelled_by', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'cancelled_at');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_candidates DROP COLUMN cancelled_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'internal_cost');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_candidates DROP COLUMN internal_cost', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'portal_cost');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_candidates DROP COLUMN portal_cost', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'neco_candidates' AND COLUMN_NAME = 'paid_at');
SET @sql := IF(@paid_rows = 0 AND @has_col > 0, 'ALTER TABLE neco_candidates DROP COLUMN paid_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
