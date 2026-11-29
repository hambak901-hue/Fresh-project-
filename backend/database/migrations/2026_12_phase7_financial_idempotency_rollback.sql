-- ==============================================================================
-- HAMBAK TECH & SERVICES — PHASE 7B: DATABASE INTEGRITY & IDEMPOTENCY SCHEMA
-- SAFE GUARDED ROLLBACK MIGRATION (Procedure-Free)
-- Target Engine: MySQL 8.0+ / MariaDB 10.2.3+ (InnoDB, utf8mb4_unicode_ci)
--
-- SAFETY DESIGN:
--   1. Checks whether any Phase 7B additive column holds non-null operational
--      data (printing_orders.idempotency_key, printing_orders.refund_reference,
--      kyc_submissions.idempotency_key, kyc_submissions.payment_reference,
--      verification_records.provider_response, verification_records.normalized_status)
--      or whether identity_webhook_deliveries holds cross-provider duplicate
--      delivery_id rows incompatible with single-column delivery_id uniqueness.
--   2. Aborts cleanly via TEMPORARY TABLE CHECK guard BEFORE dropping any data-
--      bearing column so operational records are never silently erased.
--   3. Restores legacy non-unique idempotency indexes BEFORE dropping Phase 7B
--      uniq_* indexes, and NEVER drops Stage 3 pre-existing uq_mod_user_idemp.
--   4. NEVER drops activity_footprints or identity_webhook_deliveries (both
--      used operationally by FootprintService and Phase 4 webhook controllers).
-- ==============================================================================

SET @tbl_vr   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records');
SET @tbl_mr   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests');
SET @tbl_eo   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders');
SET @tbl_to   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders');
SET @tbl_rw   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals');
SET @tbl_po   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders');
SET @tbl_kyc  := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions');
SET @tbl_iwd  := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries');
SET @tbl_al   := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs');

-- Check operational data in Phase 7B additive columns
SET @has_vr_p7_data := 0;
SET @vr_c_pr := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND COLUMN_NAME = 'provider_response');
SET @vr_c_ns := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND COLUMN_NAME = 'normalized_status');
SET @sql := IF(@tbl_vr > 0 AND (@vr_c_pr > 0 OR @vr_c_ns > 0),
    CONCAT('SELECT COUNT(*) INTO @has_vr_p7_data FROM verification_records WHERE ',
           IF(@vr_c_pr > 0, 'provider_response IS NOT NULL', '0'),
           ' OR ',
           IF(@vr_c_ns > 0, 'normalized_status IS NOT NULL', '0')),
    'SELECT 0 INTO @has_vr_p7_data');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_po_p7_data := 0;
SET @po_c_ik := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND COLUMN_NAME = 'idempotency_key');
SET @po_c_rr := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND COLUMN_NAME = 'refund_reference');
SET @sql := IF(@tbl_po > 0 AND (@po_c_ik > 0 OR @po_c_rr > 0),
    CONCAT('SELECT COUNT(*) INTO @has_po_p7_data FROM printing_orders WHERE ',
           IF(@po_c_ik > 0, 'idempotency_key IS NOT NULL', '0'),
           ' OR ',
           IF(@po_c_rr > 0, 'refund_reference IS NOT NULL', '0')),
    'SELECT 0 INTO @has_po_p7_data');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_kyc_p7_data := 0;
SET @kyc_c_ik := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND COLUMN_NAME = 'idempotency_key');
SET @kyc_c_pr := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND COLUMN_NAME = 'payment_reference');
SET @sql := IF(@tbl_kyc > 0 AND (@kyc_c_ik > 0 OR @kyc_c_pr > 0),
    CONCAT('SELECT COUNT(*) INTO @has_kyc_p7_data FROM kyc_submissions WHERE ',
           IF(@kyc_c_ik > 0, 'idempotency_key IS NOT NULL', '0'),
           ' OR ',
           IF(@kyc_c_pr > 0, 'payment_reference IS NOT NULL', '0')),
    'SELECT 0 INTO @has_kyc_p7_data');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Check if identity_webhook_deliveries has multi-provider same-delivery_id rows
SET @has_iwd_cross_prov := 0;
SET @sql := IF(@tbl_iwd > 0,
    'SELECT COUNT(*) INTO @has_iwd_cross_prov FROM (SELECT delivery_id FROM identity_webhook_deliveries GROUP BY delivery_id HAVING COUNT(*) > 1) d',
    'SELECT 0 INTO @has_iwd_cross_prov');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Abort safely if live Phase 7B operational data exists
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_rb_guard;
CREATE TEMPORARY TABLE _hambak_p7_rb_guard (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7_ROLLBACK_ABORTED_live_phase7_operational_data_exists CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7_rb_guard (ok)
SELECT 0 FROM DUAL
WHERE (@has_vr_p7_data > 0 OR @has_po_p7_data > 0 OR @has_kyc_p7_data > 0 OR @has_iwd_cross_prov > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_rb_guard;

-- ------------------------------------------------------------------------------
-- 1. Restore legacy non-unique idempotency indexes BEFORE dropping uniq_* keys
-- ------------------------------------------------------------------------------
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND INDEX_NAME = 'idx_vr_idemp');
SET @sql := IF(@tbl_vr > 0 AND @idx = 0, 'CREATE INDEX idx_vr_idemp ON verification_records (user_id, idempotency_key)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND INDEX_NAME = 'uniq_vr_user_idemp');
SET @sql := IF(@tbl_vr > 0 AND @idx > 0, 'DROP INDEX uniq_vr_user_idemp ON verification_records', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Only restore idx_mr_idemp and drop uniq_mr_user_idemp if Phase 7B created uniq_mr_user_idemp (preserve Stage3 uq_mod_user_idemp)
SET @has_p7_mr := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests' AND INDEX_NAME = 'uniq_mr_user_idemp');
SET @has_s3_mr := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests' AND INDEX_NAME = 'uq_mod_user_idemp');
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests' AND INDEX_NAME = 'idx_mr_idemp');
SET @sql := IF(@tbl_mr > 0 AND @has_p7_mr > 0 AND @has_s3_mr = 0 AND @idx = 0, 'CREATE INDEX idx_mr_idemp ON modification_requests (user_id, idempotency_key)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@tbl_mr > 0 AND @has_p7_mr > 0, 'DROP INDEX uniq_mr_user_idemp ON modification_requests', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders' AND INDEX_NAME = 'idx_eo_idemp');
SET @sql := IF(@tbl_eo > 0 AND @idx = 0, 'CREATE INDEX idx_eo_idemp ON enrolment_orders (user_id, idempotency_key)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders' AND INDEX_NAME = 'uniq_eo_user_idemp');
SET @sql := IF(@tbl_eo > 0 AND @idx > 0, 'DROP INDEX uniq_eo_user_idemp ON enrolment_orders', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders' AND INDEX_NAME = 'idx_to_idem');
SET @sql := IF(@tbl_to > 0 AND @idx = 0, 'CREATE INDEX idx_to_idem ON telecom_orders (user_id, idempotency_key)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telecom_orders' AND INDEX_NAME = 'uniq_to_user_idemp');
SET @sql := IF(@tbl_to > 0 AND @idx > 0, 'DROP INDEX uniq_to_user_idemp ON telecom_orders', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals' AND INDEX_NAME = 'idx_rw_idemp');
SET @sql := IF(@tbl_rw > 0 AND @idx = 0, 'CREATE INDEX idx_rw_idemp ON referral_withdrawals (user_id, idempotency_key)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referral_withdrawals' AND INDEX_NAME = 'uniq_rw_user_idemp');
SET @sql := IF(@tbl_rw > 0 AND @idx > 0, 'DROP INDEX uniq_rw_user_idemp ON referral_withdrawals', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 2. Revert identity_webhook_deliveries composite unique index -> legacy unique(delivery_id)
-- ------------------------------------------------------------------------------
SET @iwd_has_single := (
    SELECT COUNT(*) FROM (
        SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'delivery_id'
    ) t
);
SET @sql := IF(@tbl_iwd > 0 AND @iwd_has_single = 0,
    'ALTER TABLE identity_webhook_deliveries ADD UNIQUE KEY delivery_id (delivery_id)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND INDEX_NAME = 'uniq_iwd_prov_delivery');
SET @sql := IF(@tbl_iwd > 0 AND @idx > 0, 'DROP INDEX uniq_iwd_prov_delivery ON identity_webhook_deliveries', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND INDEX_NAME = 'idx_iwd_delivery');
SET @sql := IF(@tbl_iwd > 0 AND @idx > 0, 'DROP INDEX idx_iwd_delivery ON identity_webhook_deliveries', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_webhook_deliveries' AND INDEX_NAME = 'idx_iwd_prov_hash');
SET @sql := IF(@tbl_iwd > 0 AND @idx > 0, 'DROP INDEX idx_iwd_prov_hash ON identity_webhook_deliveries', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 3. Drop Phase 7B indexes & empty additive columns on printing_orders,
--    kyc_submissions, verification_records, and audit_logs
-- ------------------------------------------------------------------------------
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND INDEX_NAME = 'uniq_po_refund_ref');
SET @sql := IF(@tbl_po > 0 AND @idx > 0, 'DROP INDEX uniq_po_refund_ref ON printing_orders', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printing_orders' AND INDEX_NAME = 'uniq_po_user_idemp');
SET @sql := IF(@tbl_po > 0 AND @idx > 0, 'DROP INDEX uniq_po_user_idemp ON printing_orders', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@tbl_po > 0 AND @po_c_rr > 0, 'ALTER TABLE printing_orders DROP COLUMN refund_reference', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@tbl_po > 0 AND @po_c_ik > 0, 'ALTER TABLE printing_orders DROP COLUMN idempotency_key', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND INDEX_NAME = 'uniq_kyc_pay_ref');
SET @sql := IF(@tbl_kyc > 0 AND @idx > 0, 'DROP INDEX uniq_kyc_pay_ref ON kyc_submissions', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kyc_submissions' AND INDEX_NAME = 'uniq_kyc_user_idemp');
SET @sql := IF(@tbl_kyc > 0 AND @idx > 0, 'DROP INDEX uniq_kyc_user_idemp ON kyc_submissions', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@tbl_kyc > 0 AND @kyc_c_pr > 0, 'ALTER TABLE kyc_submissions DROP COLUMN payment_reference', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@tbl_kyc > 0 AND @kyc_c_ik > 0, 'ALTER TABLE kyc_submissions DROP COLUMN idempotency_key', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records' AND INDEX_NAME = 'idx_vr_norm_status');
SET @sql := IF(@tbl_vr > 0 AND @idx > 0, 'DROP INDEX idx_vr_norm_status ON verification_records', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@tbl_vr > 0 AND @vr_c_ns > 0, 'ALTER TABLE verification_records DROP COLUMN normalized_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(@tbl_vr > 0 AND @vr_c_pr > 0, 'ALTER TABLE verification_records DROP COLUMN provider_response', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs' AND INDEX_NAME = 'idx_audit_user');
SET @sql := IF(@tbl_al > 0 AND @idx > 0, 'DROP INDEX idx_audit_user ON audit_logs', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- activity_footprints is intentionally preserved (pre-existing operational table managed by FootprintService)
DROP TEMPORARY TABLE IF EXISTS _hambak_p7_rb_guard;
