-- ==============================================================================
-- HAMBAK TECH & SERVICES — SECURE DOCUMENT MANAGEMENT FOUNDATION (PHASE 6B)
-- Safe Guarded Rollback Migration (Procedure-Free)
-- Target Engine: MySQL 8.0+ / MariaDB 10.2.3+ (InnoDB, utf8mb4_unicode_ci)
--
-- SAFETY DESIGN:
--   - Refuses to drop Phase 6B columns/indexes if live Phase 6B operational
--     data exists (versioned replacements > 1, supersedes links, non-legacy
--     storage_root_key paths, relative paths, pending interrupted uploads,
--     application-linked uploaded_documents, or keyed notification events).
--   - NEVER deletes any customer records, orders, document rows, or files.
-- ==============================================================================

SET @tbl_ird := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents');
SET @tbl_ud  := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents');
SET @tbl_nf  := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications');
SET @tbl_cm  := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_messages');

SET @has_ird_live := 0;
SET @ird_c := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'version_number');
SET @sql := IF(
    @tbl_ird > 0 AND @ird_c > 0,
    "SELECT COUNT(*) INTO @has_ird_live
     FROM identity_result_documents
     WHERE version_number > 1
        OR supersedes_document_id IS NOT NULL
        OR storage_root_key <> 'legacy_abs'
        OR relative_path IS NOT NULL
        OR retrieval_status = 'pending'",
    'SELECT 0 INTO @has_ird_live'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_ud_live := 0;
SET @ud_c := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'application_id');
SET @sql := IF(
    @tbl_ud > 0 AND @ud_c > 0,
    "SELECT COUNT(*) INTO @has_ud_live
     FROM uploaded_documents
     WHERE application_id IS NOT NULL
        OR application_domain IS NOT NULL
        OR storage_root_key <> 'legacy_abs'
        OR relative_path IS NOT NULL
        OR linked_at IS NOT NULL",
    'SELECT 0 INTO @has_ud_live'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_nf_live := 0;
SET @nf_c := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'event_key');
SET @sql := IF(
    @tbl_nf > 0 AND @nf_c > 0,
    'SELECT COUNT(*) INTO @has_nf_live FROM notifications WHERE event_key IS NOT NULL',
    'SELECT 0 INTO @has_nf_live'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_cm_live := 0;
SET @cm_c := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_messages' AND COLUMN_NAME = 'event_key');
SET @sql := IF(
    @tbl_cm > 0 AND @cm_c > 0,
    'SELECT COUNT(*) INTO @has_cm_live FROM customer_messages WHERE event_key IS NOT NULL',
    'SELECT 0 INTO @has_cm_live'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

DROP TEMPORARY TABLE IF EXISTS _hambak_p6b_rb_guard;
CREATE TEMPORARY TABLE _hambak_p6b_rb_guard (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase6B_ROLLBACK_ABORTED_live_document_data_exists CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p6b_rb_guard (ok)
SELECT 0 FROM DUAL
WHERE (@has_ird_live > 0 OR @has_ud_live > 0 OR @has_nf_live > 0 OR @has_cm_live > 0);
DROP TEMPORARY TABLE IF EXISTS _hambak_p6b_rb_guard;

-- ------------------------------------------------------------------------------
-- 1. Drop Phase 6B Notification Deduplication Indexes & Columns
-- ------------------------------------------------------------------------------
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_messages' AND INDEX_NAME = 'uniq_cm_user_event');
SET @sql := IF(@tbl_cm > 0 AND @idx > 0, 'DROP INDEX uniq_cm_user_event ON customer_messages', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_messages' AND COLUMN_NAME = 'event_key');
SET @sql := IF(@tbl_cm > 0 AND @col > 0, 'ALTER TABLE customer_messages DROP COLUMN event_key', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND INDEX_NAME = 'uniq_notif_user_event');
SET @sql := IF(@tbl_nf > 0 AND @idx > 0, 'DROP INDEX uniq_notif_user_event ON notifications', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'event_key');
SET @sql := IF(@tbl_nf > 0 AND @col > 0, 'ALTER TABLE notifications DROP COLUMN event_key', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 2. Drop Phase 6B Indexes & Columns on uploaded_documents
-- ------------------------------------------------------------------------------
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND INDEX_NAME = 'idx_ud_sha256');
SET @sql := IF(@tbl_ud > 0 AND @idx > 0, 'DROP INDEX idx_ud_sha256 ON uploaded_documents', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND INDEX_NAME = 'idx_ud_app');
SET @sql := IF(@tbl_ud > 0 AND @idx > 0, 'DROP INDEX idx_ud_app ON uploaded_documents', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'linked_at');
SET @sql := IF(@tbl_ud > 0 AND @col > 0, 'ALTER TABLE uploaded_documents DROP COLUMN linked_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'relative_path');
SET @sql := IF(@tbl_ud > 0 AND @col > 0, 'ALTER TABLE uploaded_documents DROP COLUMN relative_path', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'storage_root_key');
SET @sql := IF(@tbl_ud > 0 AND @col > 0, 'ALTER TABLE uploaded_documents DROP COLUMN storage_root_key', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'sha256_hash');
SET @sql := IF(@tbl_ud > 0 AND @col > 0, 'ALTER TABLE uploaded_documents DROP COLUMN sha256_hash', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'application_id');
SET @sql := IF(@tbl_ud > 0 AND @col > 0, 'ALTER TABLE uploaded_documents DROP COLUMN application_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'application_domain');
SET @sql := IF(@tbl_ud > 0 AND @col > 0, 'ALTER TABLE uploaded_documents DROP COLUMN application_domain', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 3. Drop Phase 6B Indexes & Columns on identity_result_documents
-- ------------------------------------------------------------------------------
SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND INDEX_NAME = 'idx_ird_supersedes');
SET @sql := IF(@tbl_ird > 0 AND @idx > 0, 'DROP INDEX idx_ird_supersedes ON identity_result_documents', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND INDEX_NAME = 'idx_ird_current_release');
SET @sql := IF(@tbl_ird > 0 AND @idx > 0, 'DROP INDEX idx_ird_current_release ON identity_result_documents', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND INDEX_NAME = 'idx_ird_domain_record_ver');
SET @sql := IF(@tbl_ird > 0 AND @idx > 0, 'DROP INDEX idx_ird_domain_record_ver ON identity_result_documents', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'relative_path');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN relative_path', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'storage_root_key');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN storage_root_key', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'released_at');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN released_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'release_status');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN release_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verification_notes');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN verification_notes', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verified_at');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN verified_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verified_by');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN verified_by', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verification_status');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN verification_status', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'supersedes_document_id');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN supersedes_document_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'is_current');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN is_current', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'version_number');
SET @sql := IF(@tbl_ird > 0 AND @col > 0, 'ALTER TABLE identity_result_documents DROP COLUMN version_number', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
