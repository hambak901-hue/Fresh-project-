-- ==============================================================================
-- HAMBAK TECH & SERVICES — PHASE 7B: DATABASE INTEGRITY, IDEMPOTENCY SCHEMA
-- AND SAFE ADDITIVE MIGRATIONS (UPGRADE)
-- Target Engine: MySQL 8.0+ / MariaDB 10.2.3+ (InnoDB, utf8mb4_unicode_ci)
--
-- DESIGN PRINCIPLES:
--   1. Procedure-free SQL (cPanel shared hosting compatible; no CREATE PROCEDURE).
--   2. Idempotent: checks INFORMATION_SCHEMA.TABLES / COLUMNS / STATISTICS
--      before every DDL operation.
--   3. Read-only diagnostics run FIRST for all audited tables, reporting NULL vs
--      empty-string ('') vs duplicate non-empty key counts and affected IDs.
--   4. NEVER deletes, merges, suffixes, or rewrites historical financial/order
--      records and NEVER invents synthetic idempotency keys.
--   5. Aborts cleanly via TEMPORARY TABLE CHECK constraint guard before adding
--      a UNIQUE index if empty-string or duplicate non-empty keys exist.
--   6. Preserves existing UNIQUE indexes (e.g., Stage3Migration uq_mod_user_idemp)
--      and drops redundant non-unique indexes ONLY after target UNIQUE exists.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- SECTION 0: Ensure Footprint Audit Table Exists Early & Additive Columns First
-- (Purely additive NULLable columns & CREATE TABLE IF NOT EXISTS; never alters data)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS activity_footprints (
    id VARCHAR(50) PRIMARY KEY,
    user_id VARCHAR(50) NULL,
    user_email VARCHAR(191) NULL,
    user_name VARCHAR(191) NULL,
    category ENUM('auth', 'wallet', 'service', 'admin', 'security', 'visitor') NOT NULL,
    action VARCHAR(100) NOT NULL,
    service_type VARCHAR(100) NULL,
    reference VARCHAR(100) NULL,
    provider VARCHAR(100) NULL,
    status ENUM('pending', 'processing', 'successful', 'failed') NOT NULL DEFAULT 'successful',
    amount DECIMAL(16, 2) NULL,
    error_message TEXT NULL,
    metadata JSON NULL,
    ip_address VARCHAR(50) NULL,
    user_agent VARCHAR(500) NULL,
    device_info VARCHAR(100) NULL,
    browser_info VARCHAR(100) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_fp_created (created_at),
    INDEX idx_fp_category (category),
    INDEX idx_fp_user (user_id),
    INDEX idx_fp_status (status),
    INDEX idx_fp_ref (reference)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @tbl_vr   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records');
SET @tbl_mr   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests');
SET @tbl_eo   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders');
SET @tbl_to   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders');
SET @tbl_rw   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals');
SET @tbl_po   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders');
SET @tbl_kyc  := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions');
SET @tbl_iwd  := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries');
SET @tbl_al   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs');

-- Ensure idempotency_key exists on core audited tables if upgrading from older snapshots
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@tbl_vr > 0 AND @col = 0, 'ALTER TABLE verification_records ADD COLUMN idempotency_key VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@tbl_mr > 0 AND @col = 0, 'ALTER TABLE modification_requests ADD COLUMN idempotency_key VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@tbl_eo > 0 AND @col = 0, 'ALTER TABLE enrolment_orders ADD COLUMN idempotency_key VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@tbl_to > 0 AND @col = 0, 'ALTER TABLE telecom_orders ADD COLUMN idempotency_key VARCHAR(100) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@tbl_rw > 0 AND @col = 0, 'ALTER TABLE referral_withdrawals ADD COLUMN idempotency_key VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Additive columns on verification_records (status parity & raw response audit)
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND COLUMN_NAME = 'provider_response');
SET @sql := IF(@tbl_vr > 0 AND @col = 0, 'ALTER TABLE verification_records ADD COLUMN provider_response JSON NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND COLUMN_NAME = 'normalized_status');
SET @sql := IF(@tbl_vr > 0 AND @col = 0, 'ALTER TABLE verification_records ADD COLUMN normalized_status VARCHAR(32) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND INDEX_NAME = 'idx_vr_norm_status');
SET @sql := IF(@tbl_vr > 0 AND @idx = 0, 'CREATE INDEX idx_vr_norm_status ON verification_records (normalized_status)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Additive columns on printing_orders (idempotency & refund correlation)
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@tbl_po > 0 AND @col = 0, 'ALTER TABLE printing_orders ADD COLUMN idempotency_key VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND COLUMN_NAME = 'refund_reference');
SET @sql := IF(@tbl_po > 0 AND @col = 0, 'ALTER TABLE printing_orders ADD COLUMN refund_reference VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Additive columns on kyc_submissions (idempotency & wallet fee correlation)
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND COLUMN_NAME = 'idempotency_key');
SET @sql := IF(@tbl_kyc > 0 AND @col = 0, 'ALTER TABLE kyc_submissions ADD COLUMN idempotency_key VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND COLUMN_NAME = 'payment_reference');
SET @sql := IF(@tbl_kyc > 0 AND @col = 0, 'ALTER TABLE kyc_submissions ADD COLUMN payment_reference VARCHAR(120) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Additive user lookup index on audit_logs
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs' AND INDEX_NAME = 'idx_audit_user');
SET @sql := IF(@tbl_al > 0 AND @idx = 0, 'CREATE INDEX idx_audit_user ON audit_logs (user_id, created_at)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- SECTION 1: READ-ONLY PREFLIGHT DIAGNOSTICS (EMPTY-STRING VS NULL VS DUPLICATES)
-- Runs before any UNIQUE constraint creation so operators always receive exact
-- counts and record IDs without any automatic mutation of historical data.
-- ------------------------------------------------------------------------------

-- 1A. verification_records (user_id, idempotency_key)
SET @vr_total := 0, @vr_null := 0, @vr_empty := 0, @vr_nonempty := 0, @vr_dup_groups := 0, @vr_dup_rows := 0;
SET @vr_empty_ids := '', @vr_dup_ids := '';
SET @sql := IF(@tbl_vr > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN idempotency_key IS NULL THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), '''') INTO @vr_total, @vr_null, @vr_empty, @vr_nonempty, @vr_empty_ids FROM verification_records',
    'SELECT 0, 0, 0, 0, '''' INTO @vr_total, @vr_null, @vr_empty, @vr_nonempty, @vr_empty_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_vr > 0,
    'SELECT COUNT(*), COALESCE(SUM(cnt), 0), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @vr_dup_groups, @vr_dup_rows, @vr_dup_ids FROM (SELECT COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM verification_records WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1) d',
    'SELECT 0, 0, '''' INTO @vr_dup_groups, @vr_dup_rows, @vr_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 1B. modification_requests (user_id, idempotency_key)
SET @mr_total := 0, @mr_null := 0, @mr_empty := 0, @mr_nonempty := 0, @mr_dup_groups := 0, @mr_dup_rows := 0;
SET @mr_empty_ids := '', @mr_dup_ids := '';
SET @sql := IF(@tbl_mr > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN idempotency_key IS NULL THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), '''') INTO @mr_total, @mr_null, @mr_empty, @mr_nonempty, @mr_empty_ids FROM modification_requests',
    'SELECT 0, 0, 0, 0, '''' INTO @mr_total, @mr_null, @mr_empty, @mr_nonempty, @mr_empty_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_mr > 0,
    'SELECT COUNT(*), COALESCE(SUM(cnt), 0), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @mr_dup_groups, @mr_dup_rows, @mr_dup_ids FROM (SELECT COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM modification_requests WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1) d',
    'SELECT 0, 0, '''' INTO @mr_dup_groups, @mr_dup_rows, @mr_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 1C. enrolment_orders (user_id, idempotency_key)
SET @eo_total := 0, @eo_null := 0, @eo_empty := 0, @eo_nonempty := 0, @eo_dup_groups := 0, @eo_dup_rows := 0;
SET @eo_empty_ids := '', @eo_dup_ids := '';
SET @sql := IF(@tbl_eo > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN idempotency_key IS NULL THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), '''') INTO @eo_total, @eo_null, @eo_empty, @eo_nonempty, @eo_empty_ids FROM enrolment_orders',
    'SELECT 0, 0, 0, 0, '''' INTO @eo_total, @eo_null, @eo_empty, @eo_nonempty, @eo_empty_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_eo > 0,
    'SELECT COUNT(*), COALESCE(SUM(cnt), 0), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @eo_dup_groups, @eo_dup_rows, @eo_dup_ids FROM (SELECT COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM enrolment_orders WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1) d',
    'SELECT 0, 0, '''' INTO @eo_dup_groups, @eo_dup_rows, @eo_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 1D. telecom_orders (user_id, idempotency_key)
SET @to_total := 0, @to_null := 0, @to_empty := 0, @to_nonempty := 0, @to_dup_groups := 0, @to_dup_rows := 0;
SET @to_empty_ids := '', @to_dup_ids := '';
SET @sql := IF(@tbl_to > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN idempotency_key IS NULL THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), '''') INTO @to_total, @to_null, @to_empty, @to_nonempty, @to_empty_ids FROM telecom_orders',
    'SELECT 0, 0, 0, 0, '''' INTO @to_total, @to_null, @to_empty, @to_nonempty, @to_empty_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_to > 0,
    'SELECT COUNT(*), COALESCE(SUM(cnt), 0), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @to_dup_groups, @to_dup_rows, @to_dup_ids FROM (SELECT COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM telecom_orders WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1) d',
    'SELECT 0, 0, '''' INTO @to_dup_groups, @to_dup_rows, @to_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 1E. referral_withdrawals (user_id, idempotency_key)
SET @rw_total := 0, @rw_null := 0, @rw_empty := 0, @rw_nonempty := 0, @rw_dup_groups := 0, @rw_dup_rows := 0;
SET @rw_empty_ids := '', @rw_dup_ids := '';
SET @sql := IF(@tbl_rw > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN idempotency_key IS NULL THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), '''') INTO @rw_total, @rw_null, @rw_empty, @rw_nonempty, @rw_empty_ids FROM referral_withdrawals',
    'SELECT 0, 0, 0, 0, '''' INTO @rw_total, @rw_null, @rw_empty, @rw_nonempty, @rw_empty_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_rw > 0,
    'SELECT COUNT(*), COALESCE(SUM(cnt), 0), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @rw_dup_groups, @rw_dup_rows, @rw_dup_ids FROM (SELECT COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM referral_withdrawals WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1) d',
    'SELECT 0, 0, '''' INTO @rw_dup_groups, @rw_dup_rows, @rw_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 1F. printing_orders (user_id, idempotency_key) and (refund_reference)
SET @po_total := 0, @po_null := 0, @po_empty := 0, @po_nonempty := 0, @po_dup_groups := 0, @po_dup_rows := 0;
SET @po_empty_ids := '', @po_dup_ids := '';
SET @po_ref_empty := 0, @po_ref_dup_groups := 0, @po_ref_dup_ids := '';
SET @sql := IF(@tbl_po > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN idempotency_key IS NULL THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), ''''), COALESCE(SUM(CASE WHEN refund_reference IS NOT NULL AND TRIM(refund_reference) = '''' THEN 1 ELSE 0 END), 0) INTO @po_total, @po_null, @po_empty, @po_nonempty, @po_empty_ids, @po_ref_empty FROM printing_orders',
    'SELECT 0, 0, 0, 0, '''', 0 INTO @po_total, @po_null, @po_empty, @po_nonempty, @po_empty_ids, @po_ref_empty');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_po > 0,
    'SELECT COUNT(*), COALESCE(SUM(cnt), 0), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @po_dup_groups, @po_dup_rows, @po_dup_ids FROM (SELECT COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM printing_orders WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1) d',
    'SELECT 0, 0, '''' INTO @po_dup_groups, @po_dup_rows, @po_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_po > 0,
    'SELECT COUNT(*), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @po_ref_dup_groups, @po_ref_dup_ids FROM (SELECT GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM printing_orders WHERE refund_reference IS NOT NULL AND TRIM(refund_reference) <> '''' GROUP BY refund_reference HAVING COUNT(*) > 1) d',
    'SELECT 0, '''' INTO @po_ref_dup_groups, @po_ref_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 1G. kyc_submissions (user_id, idempotency_key) and (payment_reference)
SET @kyc_total := 0, @kyc_null := 0, @kyc_empty := 0, @kyc_nonempty := 0, @kyc_dup_groups := 0, @kyc_dup_rows := 0;
SET @kyc_empty_ids := '', @kyc_dup_ids := '';
SET @kyc_pref_empty := 0, @kyc_pref_dup_groups := 0, @kyc_pref_dup_ids := '';
SET @sql := IF(@tbl_kyc > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN idempotency_key IS NULL THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN idempotency_key IS NOT NULL AND TRIM(idempotency_key) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), ''''), COALESCE(SUM(CASE WHEN payment_reference IS NOT NULL AND TRIM(payment_reference) = '''' THEN 1 ELSE 0 END), 0) INTO @kyc_total, @kyc_null, @kyc_empty, @kyc_nonempty, @kyc_empty_ids, @kyc_pref_empty FROM kyc_submissions',
    'SELECT 0, 0, 0, 0, '''', 0 INTO @kyc_total, @kyc_null, @kyc_empty, @kyc_nonempty, @kyc_empty_ids, @kyc_pref_empty');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_kyc > 0,
    'SELECT COUNT(*), COALESCE(SUM(cnt), 0), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @kyc_dup_groups, @kyc_dup_rows, @kyc_dup_ids FROM (SELECT COUNT(*) AS cnt, GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM kyc_submissions WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> '''' GROUP BY user_id, idempotency_key HAVING COUNT(*) > 1) d',
    'SELECT 0, 0, '''' INTO @kyc_dup_groups, @kyc_dup_rows, @kyc_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_kyc > 0,
    'SELECT COUNT(*), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @kyc_pref_dup_groups, @kyc_pref_dup_ids FROM (SELECT GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM kyc_submissions WHERE payment_reference IS NOT NULL AND TRIM(payment_reference) <> '''' GROUP BY payment_reference HAVING COUNT(*) > 1) d',
    'SELECT 0, '''' INTO @kyc_pref_dup_groups, @kyc_pref_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 1H. identity_webhook_deliveries (provider_id, delivery_id)
SET @iwd_total := 0, @iwd_empty := 0, @iwd_dup_groups := 0;
SET @iwd_empty_ids := '', @iwd_dup_ids := '';
SET @sql := IF(@tbl_iwd > 0,
    'SELECT COUNT(*), COALESCE(SUM(CASE WHEN delivery_id IS NULL OR TRIM(delivery_id) = '''' THEN 1 ELSE 0 END), 0), COALESCE(SUBSTRING(GROUP_CONCAT(CASE WHEN delivery_id IS NULL OR TRIM(delivery_id) = '''' THEN id END ORDER BY created_at ASC SEPARATOR '',''), 1, 1000), '''') INTO @iwd_total, @iwd_empty, @iwd_empty_ids FROM identity_webhook_deliveries',
    'SELECT 0, 0, '''' INTO @iwd_total, @iwd_empty, @iwd_empty_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_iwd > 0,
    'SELECT COUNT(*), COALESCE(SUBSTRING(GROUP_CONCAT(ids SEPARATOR '' | ''), 1, 1000), '''') INTO @iwd_dup_groups, @iwd_dup_ids FROM (SELECT GROUP_CONCAT(id ORDER BY created_at ASC SEPARATOR '','') AS ids FROM identity_webhook_deliveries WHERE delivery_id IS NOT NULL AND TRIM(delivery_id) <> '''' GROUP BY provider_id, delivery_id HAVING COUNT(*) > 1) d',
    'SELECT 0, '''' INTO @iwd_dup_groups, @iwd_dup_ids');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Emit Preflight Diagnostic Summary Report
SELECT 'verification_records' AS table_name, @tbl_vr AS table_exists, @vr_total AS total_rows, @vr_null AS null_keys, @vr_empty AS empty_string_keys, @vr_nonempty AS non_empty_keys, @vr_dup_groups AS duplicate_key_groups, @vr_dup_rows AS duplicate_row_count, @vr_empty_ids AS sample_empty_ids, @vr_dup_ids AS sample_duplicate_ids
UNION ALL
SELECT 'modification_requests', @tbl_mr, @mr_total, @mr_null, @mr_empty, @mr_nonempty, @mr_dup_groups, @mr_dup_rows, @mr_empty_ids, @mr_dup_ids
UNION ALL
SELECT 'enrolment_orders', @tbl_eo, @eo_total, @eo_null, @eo_empty, @eo_nonempty, @eo_dup_groups, @eo_dup_rows, @eo_empty_ids, @eo_dup_ids
UNION ALL
SELECT 'telecom_orders', @tbl_to, @to_total, @to_null, @to_empty, @to_nonempty, @to_dup_groups, @to_dup_rows, @to_empty_ids, @to_dup_ids
UNION ALL
SELECT 'referral_withdrawals', @tbl_rw, @rw_total, @rw_null, @rw_empty, @rw_nonempty, @rw_dup_groups, @rw_dup_rows, @rw_empty_ids, @rw_dup_ids
UNION ALL
SELECT 'printing_orders', @tbl_po, @po_total, @po_null, @po_empty, @po_nonempty, @po_dup_groups, @po_dup_rows, @po_empty_ids, @po_dup_ids
UNION ALL
SELECT 'kyc_submissions', @tbl_kyc, @kyc_total, @kyc_null, @kyc_empty, @kyc_nonempty, @kyc_dup_groups, @kyc_dup_rows, @kyc_empty_ids, @kyc_dup_ids
UNION ALL
SELECT 'identity_webhook_deliveries', @tbl_iwd, @iwd_total, 0, @iwd_empty, @iwd_total - @iwd_empty, @iwd_dup_groups, 0, @iwd_empty_ids, @iwd_dup_ids;

-- ------------------------------------------------------------------------------
-- SECTION 2: GUARDED UNIQUE-INDEX UPGRADES
-- Each table is checked for an existing UNIQUE index on the target key tuple.
-- If none exists AND preflight found empty-string or duplicate non-empty keys,
-- a table-specific CHECK guard aborts cleanly BEFORE touching any index.
-- Legacy non-unique indexes are dropped ONLY AFTER target UNIQUE exists.
-- ------------------------------------------------------------------------------

-- 2A. verification_records -> uniq_vr_user_idemp (user_id, idempotency_key)
SET @vr_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_vr;
CREATE TEMPORARY TABLE _hambak_p7_guard_vr (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_verification_records_duplicate_or_empty_idempotency_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_vr (ok)
SELECT 0 FROM DUAL
WHERE @tbl_vr > 0 AND @vr_has_uniq = 0 AND (@vr_empty > 0 OR @vr_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_vr;

SET @sql := IF(@tbl_vr > 0 AND @vr_has_uniq = 0,
    'ALTER TABLE verification_records ADD UNIQUE KEY uniq_vr_user_idemp (user_id, idempotency_key)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @vr_has_uniq_now := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
SET @vr_old_idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND INDEX_NAME = 'idx_vr_idemp' AND NON_UNIQUE = 1);
SET @sql := IF(@tbl_vr > 0 AND @vr_has_uniq_now > 0 AND @vr_old_idx > 0, 'DROP INDEX idx_vr_idemp ON verification_records', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2B. modification_requests -> preserve Stage3 uq_mod_user_idemp OR add uniq_mr_user_idemp
SET @mr_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_mr;
CREATE TEMPORARY TABLE _hambak_p7_guard_mr (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_modification_requests_duplicate_or_empty_idempotency_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_mr (ok)
SELECT 0 FROM DUAL
WHERE @tbl_mr > 0 AND @mr_has_uniq = 0 AND (@mr_empty > 0 OR @mr_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_mr;

SET @sql := IF(@tbl_mr > 0 AND @mr_has_uniq = 0,
    'ALTER TABLE modification_requests ADD UNIQUE KEY uniq_mr_user_idemp (user_id, idempotency_key)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @mr_has_uniq_now := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
SET @mr_old_idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests' AND INDEX_NAME = 'idx_mr_idemp' AND NON_UNIQUE = 1);
SET @sql := IF(@tbl_mr > 0 AND @mr_has_uniq_now > 0 AND @mr_old_idx > 0, 'DROP INDEX idx_mr_idemp ON modification_requests', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2C. enrolment_orders -> uniq_eo_user_idemp (user_id, idempotency_key)
SET @eo_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_eo;
CREATE TEMPORARY TABLE _hambak_p7_guard_eo (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_enrolment_orders_duplicate_or_empty_idempotency_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_eo (ok)
SELECT 0 FROM DUAL
WHERE @tbl_eo > 0 AND @eo_has_uniq = 0 AND (@eo_empty > 0 OR @eo_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_eo;

SET @sql := IF(@tbl_eo > 0 AND @eo_has_uniq = 0,
    'ALTER TABLE enrolment_orders ADD UNIQUE KEY uniq_eo_user_idemp (user_id, idempotency_key)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @eo_has_uniq_now := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
SET @eo_old_idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders' AND INDEX_NAME = 'idx_eo_idemp' AND NON_UNIQUE = 1);
SET @sql := IF(@tbl_eo > 0 AND @eo_has_uniq_now > 0 AND @eo_old_idx > 0, 'DROP INDEX idx_eo_idemp ON enrolment_orders', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2D. telecom_orders -> uniq_to_user_idemp (user_id, idempotency_key)
SET @to_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_to;
CREATE TEMPORARY TABLE _hambak_p7_guard_to (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_telecom_orders_duplicate_or_empty_idempotency_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_to (ok)
SELECT 0 FROM DUAL
WHERE @tbl_to > 0 AND @to_has_uniq = 0 AND (@to_empty > 0 OR @to_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_to;

SET @sql := IF(@tbl_to > 0 AND @to_has_uniq = 0,
    'ALTER TABLE telecom_orders ADD UNIQUE KEY uniq_to_user_idemp (user_id, idempotency_key)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @to_has_uniq_now := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
SET @to_old_idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders' AND INDEX_NAME = 'idx_to_idem' AND NON_UNIQUE = 1);
SET @sql := IF(@tbl_to > 0 AND @to_has_uniq_now > 0 AND @to_old_idx > 0, 'DROP INDEX idx_to_idem ON telecom_orders', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2E. referral_withdrawals -> uniq_rw_user_idemp (user_id, idempotency_key)
SET @rw_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_rw;
CREATE TEMPORARY TABLE _hambak_p7_guard_rw (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_referral_withdrawals_duplicate_or_empty_idempotency_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_rw (ok)
SELECT 0 FROM DUAL
WHERE @tbl_rw > 0 AND @rw_has_uniq = 0 AND (@rw_empty > 0 OR @rw_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_rw;

SET @sql := IF(@tbl_rw > 0 AND @rw_has_uniq = 0,
    'ALTER TABLE referral_withdrawals ADD UNIQUE KEY uniq_rw_user_idemp (user_id, idempotency_key)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @rw_has_uniq_now := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
SET @rw_old_idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals' AND INDEX_NAME = 'idx_rw_idemp' AND NON_UNIQUE = 1);
SET @sql := IF(@tbl_rw > 0 AND @rw_has_uniq_now > 0 AND @rw_old_idx > 0, 'DROP INDEX idx_rw_idemp ON referral_withdrawals', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2F. printing_orders -> uniq_po_user_idemp & uniq_po_refund_ref
SET @po_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_po;
CREATE TEMPORARY TABLE _hambak_p7_guard_po (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_printing_orders_duplicate_or_empty_idempotency_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_po (ok)
SELECT 0 FROM DUAL
WHERE @tbl_po > 0 AND @po_has_uniq = 0 AND (@po_empty > 0 OR @po_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_po;

SET @sql := IF(@tbl_po > 0 AND @po_has_uniq = 0,
    'ALTER TABLE printing_orders ADD UNIQUE KEY uniq_po_user_idemp (user_id, idempotency_key)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @po_ref_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'refund_reference'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_po_ref;
CREATE TEMPORARY TABLE _hambak_p7_guard_po_ref (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_printing_orders_duplicate_or_empty_refund_reference CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_po_ref (ok)
SELECT 0 FROM DUAL
WHERE @tbl_po > 0 AND @po_ref_has_uniq = 0 AND (@po_ref_empty > 0 OR @po_ref_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_po_ref;

SET @sql := IF(@tbl_po > 0 AND @po_ref_has_uniq = 0,
    'ALTER TABLE printing_orders ADD UNIQUE KEY uniq_po_refund_ref (refund_reference)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2G. kyc_submissions -> uniq_kyc_user_idemp & uniq_kyc_pay_ref
SET @kyc_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'user_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'idempotency_key'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_kyc;
CREATE TEMPORARY TABLE _hambak_p7_guard_kyc (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_kyc_submissions_duplicate_or_empty_idempotency_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_kyc (ok)
SELECT 0 FROM DUAL
WHERE @tbl_kyc > 0 AND @kyc_has_uniq = 0 AND (@kyc_empty > 0 OR @kyc_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_kyc;

SET @sql := IF(@tbl_kyc > 0 AND @kyc_has_uniq = 0,
    'ALTER TABLE kyc_submissions ADD UNIQUE KEY uniq_kyc_user_idemp (user_id, idempotency_key)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @kyc_pref_has_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'payment_reference'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_kyc_pref;
CREATE TEMPORARY TABLE _hambak_p7_guard_kyc_pref (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_kyc_submissions_duplicate_or_empty_payment_reference CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_kyc_pref (ok)
SELECT 0 FROM DUAL
WHERE @tbl_kyc > 0 AND @kyc_pref_has_uniq = 0 AND (@kyc_pref_empty > 0 OR @kyc_pref_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_kyc_pref;

SET @sql := IF(@tbl_kyc > 0 AND @kyc_pref_has_uniq = 0,
    'ALTER TABLE kyc_submissions ADD UNIQUE KEY uniq_kyc_pay_ref (payment_reference)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2H. identity_webhook_deliveries -> provider-scoped uniqueness (provider_id, delivery_id)
-- Allows multi-provider webhook replay protection (2sureverify, ulamadata, vtpass)
-- while retaining fast non-unique idx_iwd_delivery for legacy delivery_id lookups.
SET @iwd_has_comp_uniq := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'provider_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'delivery_id'
    ) t
);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_iwd;
CREATE TEMPORARY TABLE _hambak_p7_guard_iwd (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ABORTED_identity_webhook_deliveries_duplicate_or_empty_key CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_guard_iwd (ok)
SELECT 0 FROM DUAL
WHERE @tbl_iwd > 0 AND @iwd_has_comp_uniq = 0 AND (@iwd_empty > 0 OR @iwd_dup_groups > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_guard_iwd;

SET @sql := IF(@tbl_iwd > 0 AND @iwd_has_comp_uniq = 0,
    'ALTER TABLE identity_webhook_deliveries ADD UNIQUE KEY uniq_iwd_prov_delivery (provider_id, delivery_id)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @iwd_has_nonuniq_deliv := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND INDEX_NAME = 'idx_iwd_delivery'
);
SET @sql := IF(@tbl_iwd > 0 AND @iwd_has_nonuniq_deliv = 0,
    'CREATE INDEX idx_iwd_delivery ON identity_webhook_deliveries (delivery_id)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @iwd_has_prov_hash := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND INDEX_NAME = 'idx_iwd_prov_hash'
);
SET @sql := IF(@tbl_iwd > 0 AND @iwd_has_prov_hash = 0,
    'CREATE INDEX idx_iwd_prov_hash ON identity_webhook_deliveries (provider_id, payload_hash)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @iwd_has_comp_now := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 2
           AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = 'provider_id'
           AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = 'delivery_id'
    ) t
);
SET @iwd_old_single_uniq := (
    SELECT INDEX_NAME FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'delivery_id'
    ) t LIMIT 1
);
SET @sql := IF(@tbl_iwd > 0 AND @iwd_has_comp_now > 0 AND @iwd_old_single_uniq IS NOT NULL AND @iwd_old_single_uniq <> '',
    CONCAT('ALTER TABLE identity_webhook_deliveries DROP INDEX `', REPLACE(@iwd_old_single_uniq, '`', ''), '`'),
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- SECTION 3: POST-MIGRATION DIAGNOSTIC VERIFICATION
-- ------------------------------------------------------------------------------
SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ',') AS columns_seq
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN (
      'verification_records',
      'modification_requests',
      'enrolment_orders',
      'telecom_orders',
      'referral_withdrawals',
      'printing_orders',
      'kyc_submissions',
      'identity_webhook_deliveries',
      'activity_footprints',
      'audit_logs'
  )
  AND (
      INDEX_NAME LIKE '%idemp%'
      OR INDEX_NAME LIKE '%idem%'
      OR INDEX_NAME LIKE '%iwd%'
      OR INDEX_NAME LIKE '%pay_ref%'
      OR INDEX_NAME LIKE '%refund_ref%'
      OR INDEX_NAME = 'idx_vr_norm_status'
      OR INDEX_NAME = 'idx_audit_user'
      OR INDEX_NAME = 'delivery_id'
  )
GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE
ORDER BY TABLE_NAME, INDEX_NAME;
