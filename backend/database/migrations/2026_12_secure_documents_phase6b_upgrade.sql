-- ==============================================================================
-- HAMBAK TECH & SERVICES — SECURE DOCUMENT MANAGEMENT FOUNDATION (PHASE 6B)
-- Idempotent, Non-Destructive, Procedure-Free Upgrade Migration
-- Target Engine: MySQL 8.0+ / MariaDB 10.2.3+ (InnoDB, utf8mb4_unicode_ci)
--
-- SAFETY GUARANTEES:
--   1. Does NOT require CREATE PROCEDURE / CREATE ROUTINE privileges on cPanel.
--   2. Safe to execute repeatedly (100% idempotent INFORMATION_SCHEMA checks).
--   3. Preserves all existing rows, file_path references, orders, and balances.
--   4. Applies conservative historical release_status backfill ONLY on initial
--      addition: pending, rejected, failed, incomplete, or unverified manual
--      results remain strictly 'locked'. Never invents verification history.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 0. Ensure Base Document Tables Exist (Non-Destructive)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS uploaded_documents (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    document_type VARCHAR(64) NOT NULL DEFAULT 'kyc_document',
    original_name VARCHAR(255) NOT NULL,
    stored_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size INT NOT NULL DEFAULT 0,
    file_path VARCHAR(500) NOT NULL,
    file_url VARCHAR(500) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ud_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS identity_result_documents (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    domain ENUM('modification', 'enrolment', 'verification') NOT NULL,
    record_id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NOT NULL,
    document_source ENUM('provider_base64', 'provider_url', 'provider_binary', 'admin_uploaded') NOT NULL,
    is_provider_issued TINYINT(1) NOT NULL DEFAULT 1,
    original_name VARCHAR(255) NOT NULL,
    stored_name VARCHAR(255) NOT NULL,
    file_path VARCHAR(500) NOT NULL,
    mime_type VARCHAR(100) NOT NULL DEFAULT 'application/pdf',
    file_size INT NOT NULL DEFAULT 0,
    sha256_hash VARCHAR(64) NOT NULL,
    provider_document_ref VARCHAR(150) NULL,
    provider_reference VARCHAR(150) NULL,
    tracking_id VARCHAR(150) NULL,
    uploaded_by VARCHAR(36) NULL,
    retrieval_status ENUM('ready', 'pending', 'failed', 'unavailable') NOT NULL DEFAULT 'ready',
    retrieval_error TEXT NULL,
    retrieved_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_ird_domain_record (domain, record_id),
    INDEX idx_ird_user (user_id),
    INDEX idx_ird_sha256 (sha256_hash),
    INDEX idx_ird_tracking (tracking_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 0B. Pre-Migration Diagnostic Counts (Read-Only Inventory Snapshot)
-- ------------------------------------------------------------------------------
SELECT 'pre_migration_identity_result_documents_total' AS metric, COUNT(*) AS row_count
FROM identity_result_documents
UNION ALL
SELECT 'pre_migration_uploaded_documents_total' AS metric, COUNT(*) AS row_count
FROM uploaded_documents;

-- Detect whether Phase 6B columns already existed on identity_result_documents
SET @had_ird_p6b := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'identity_result_documents'
      AND COLUMN_NAME = 'release_status'
);

-- ------------------------------------------------------------------------------
-- 1. Extend identity_result_documents with Versioning, Verification & Storage Meta
-- ------------------------------------------------------------------------------
SET @tbl_ird := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents');

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'version_number');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN version_number INT UNSIGNED NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'is_current');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN is_current TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'supersedes_document_id');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN supersedes_document_id VARCHAR(36) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verification_status');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, "ALTER TABLE identity_result_documents ADD COLUMN verification_status ENUM('pending_verification', 'verified', 'rejected', 'superseded', 'provider_ready') NOT NULL DEFAULT 'provider_ready'", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verified_by');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN verified_by VARCHAR(36) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verified_at');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN verified_at DATETIME NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'verification_notes');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN verification_notes TEXT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'release_status');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, "ALTER TABLE identity_result_documents ADD COLUMN release_status ENUM('locked', 'released', 'revoked') NOT NULL DEFAULT 'locked'", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'released_at');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN released_at DATETIME NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'storage_root_key');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, "ALTER TABLE identity_result_documents ADD COLUMN storage_root_key VARCHAR(40) NOT NULL DEFAULT 'legacy_abs'", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND COLUMN_NAME = 'relative_path');
SET @sql := IF(@tbl_ird > 0 AND @col = 0, 'ALTER TABLE identity_result_documents ADD COLUMN relative_path VARCHAR(500) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND INDEX_NAME = 'idx_ird_domain_record_ver');
SET @sql := IF(@tbl_ird > 0 AND @idx = 0, 'CREATE INDEX idx_ird_domain_record_ver ON identity_result_documents (domain, record_id, version_number)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND INDEX_NAME = 'idx_ird_current_release');
SET @sql := IF(@tbl_ird > 0 AND @idx = 0, 'CREATE INDEX idx_ird_current_release ON identity_result_documents (domain, record_id, is_current, release_status)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'identity_result_documents' AND INDEX_NAME = 'idx_ird_supersedes');
SET @sql := IF(@tbl_ird > 0 AND @idx = 0, 'CREATE INDEX idx_ird_supersedes ON identity_result_documents (supersedes_document_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 2. Extend uploaded_documents with Application Link, Checksum & Storage Meta
-- ------------------------------------------------------------------------------
SET @tbl_ud := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents');

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'application_domain');
SET @sql := IF(@tbl_ud > 0 AND @col = 0, 'ALTER TABLE uploaded_documents ADD COLUMN application_domain VARCHAR(40) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'application_id');
SET @sql := IF(@tbl_ud > 0 AND @col = 0, 'ALTER TABLE uploaded_documents ADD COLUMN application_id VARCHAR(36) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'sha256_hash');
SET @sql := IF(@tbl_ud > 0 AND @col = 0, 'ALTER TABLE uploaded_documents ADD COLUMN sha256_hash VARCHAR(64) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'storage_root_key');
SET @sql := IF(@tbl_ud > 0 AND @col = 0, "ALTER TABLE uploaded_documents ADD COLUMN storage_root_key VARCHAR(40) NOT NULL DEFAULT 'legacy_abs'", 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'relative_path');
SET @sql := IF(@tbl_ud > 0 AND @col = 0, 'ALTER TABLE uploaded_documents ADD COLUMN relative_path VARCHAR(500) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND COLUMN_NAME = 'linked_at');
SET @sql := IF(@tbl_ud > 0 AND @col = 0, 'ALTER TABLE uploaded_documents ADD COLUMN linked_at DATETIME NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND INDEX_NAME = 'idx_ud_app');
SET @sql := IF(@tbl_ud > 0 AND @idx = 0, 'CREATE INDEX idx_ud_app ON uploaded_documents (application_domain, application_id)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'uploaded_documents' AND INDEX_NAME = 'idx_ud_sha256');
SET @sql := IF(@tbl_ud > 0 AND @idx = 0, 'CREATE INDEX idx_ud_sha256 ON uploaded_documents (sha256_hash)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 3. Additive Notification Deduplication Event Key (Notifications & Messages)
-- ------------------------------------------------------------------------------
SET @tbl_nf := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications');
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'event_key');
SET @sql := IF(@tbl_nf > 0 AND @col = 0, 'ALTER TABLE notifications ADD COLUMN event_key VARCHAR(160) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND INDEX_NAME = 'uniq_notif_user_event');
SET @sql := IF(@tbl_nf > 0 AND @idx = 0, 'CREATE UNIQUE INDEX uniq_notif_user_event ON notifications (user_id, event_key)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @tbl_cm := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_messages');
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_messages' AND COLUMN_NAME = 'event_key');
SET @sql := IF(@tbl_cm > 0 AND @col = 0, 'ALTER TABLE customer_messages ADD COLUMN event_key VARCHAR(160) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_messages' AND INDEX_NAME = 'uniq_cm_user_event');
SET @sql := IF(@tbl_cm > 0 AND @idx = 0, 'CREATE UNIQUE INDEX uniq_cm_user_event ON customer_messages (user_id, event_key)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 4. Conservative Historical Backfill (Runs ONLY on initial Phase 6B upgrade)
--    Pending, rejected, failed, incomplete, superseded, or unverified manual
--    results remain strictly 'locked'. Verification sign-offs are NEVER invented.
-- ------------------------------------------------------------------------------
SET @tbl_mr := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'modification_requests');
SET @tbl_eo := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'enrolment_orders');
SET @tbl_vr := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verification_records');

-- 4A. Mark unlinked/admin-uploaded rows conservatively pending & locked by default
SET @sql := IF(
    @had_ird_p6b = 0 AND @tbl_ird > 0,
    "UPDATE identity_result_documents
     SET verification_status = CASE
             WHEN document_source = 'admin_uploaded' THEN 'pending_verification'
             WHEN retrieval_status = 'ready' THEN 'provider_ready'
             ELSE 'pending_verification'
         END,
         release_status = 'locked',
         released_at = NULL,
         storage_root_key = 'legacy_abs'
     WHERE 1 = 1",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4B. Backfill modification_requests linked result documents
SET @sql := IF(
    @had_ird_p6b = 0 AND @tbl_ird > 0 AND @tbl_mr > 0,
    "UPDATE identity_result_documents ird
     INNER JOIN modification_requests mr ON mr.id = ird.record_id AND ird.domain = 'modification'
     SET
         ird.is_current = CASE
             WHEN mr.result_document_id IS NOT NULL AND ird.id = mr.result_document_id THEN 1
             WHEN mr.result_payload IS NOT NULL AND JSON_VALID(mr.result_payload)
                  AND ird.id = JSON_UNQUOTE(JSON_EXTRACT(mr.result_payload, '$.secondary_document_id')) THEN 1
             WHEN mr.result_document_id IS NULL THEN 1
             ELSE 0
         END,
         ird.verification_status = CASE
             WHEN mr.result_document_id IS NOT NULL AND ird.id <> mr.result_document_id
                  AND NOT (mr.result_payload IS NOT NULL AND JSON_VALID(mr.result_payload)
                           AND ird.id = JSON_UNQUOTE(JSON_EXTRACT(mr.result_payload, '$.secondary_document_id'))) THEN 'superseded'
             WHEN mr.result_verification_status = 'verified' THEN 'verified'
             WHEN mr.result_verification_status = 'rejected' THEN 'rejected'
             WHEN mr.result_verification_status = 'pending_verification' THEN 'pending_verification'
             WHEN ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary')
                  AND ird.retrieval_status = 'ready' THEN 'provider_ready'
             ELSE 'pending_verification'
         END,
         ird.verified_by = CASE
             WHEN mr.result_verification_status IN ('verified', 'rejected')
                  AND (mr.result_document_id IS NULL OR ird.id = mr.result_document_id) THEN mr.result_verified_by
             ELSE NULL
         END,
         ird.verified_at = CASE
             WHEN mr.result_verification_status IN ('verified', 'rejected')
                  AND (mr.result_document_id IS NULL OR ird.id = mr.result_document_id) THEN mr.result_verified_at
             ELSE NULL
         END,
         ird.verification_notes = CASE
             WHEN mr.result_verification_status IN ('verified', 'rejected')
                  AND (mr.result_document_id IS NULL OR ird.id = mr.result_document_id) THEN mr.result_verification_notes
             ELSE NULL
         END,
         ird.release_status = CASE
             WHEN mr.status = 'completed'
                  AND ird.retrieval_status = 'ready'
                  AND (
                      ird.id = mr.result_document_id
                      OR (mr.result_payload IS NOT NULL AND JSON_VALID(mr.result_payload)
                          AND ird.id = JSON_UNQUOTE(JSON_EXTRACT(mr.result_payload, '$.secondary_document_id')))
                  )
                  AND (
                      (
                          (COALESCE(mr.fulfilment_mode, '') = 'internal_manual' OR COALESCE(mr.provider_id, '') IN ('hambak_manual', 'internal_manual'))
                          AND mr.result_verification_status = 'verified'
                      )
                      OR (
                          COALESCE(mr.fulfilment_mode, '') <> 'internal_manual'
                          AND COALESCE(mr.provider_id, '') NOT IN ('hambak_manual', 'internal_manual')
                          AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary')
                          AND COALESCE(mr.result_verification_status, 'none') IN ('none', 'verified')
                      )
                      OR (
                          COALESCE(mr.fulfilment_mode, '') <> 'internal_manual'
                          AND COALESCE(mr.provider_id, '') NOT IN ('hambak_manual', 'internal_manual')
                          AND ird.document_source = 'admin_uploaded'
                          AND mr.result_verification_status = 'verified'
                      )
                  ) THEN 'released'
             ELSE 'locked'
         END,
         ird.released_at = CASE
             WHEN mr.status = 'completed'
                  AND ird.retrieval_status = 'ready'
                  AND (
                      ird.id = mr.result_document_id
                      OR (mr.result_payload IS NOT NULL AND JSON_VALID(mr.result_payload)
                          AND ird.id = JSON_UNQUOTE(JSON_EXTRACT(mr.result_payload, '$.secondary_document_id')))
                  )
                  AND (
                      ((COALESCE(mr.fulfilment_mode, '') = 'internal_manual' OR COALESCE(mr.provider_id, '') IN ('hambak_manual', 'internal_manual')) AND mr.result_verification_status = 'verified')
                      OR (COALESCE(mr.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(mr.provider_id, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary') AND COALESCE(mr.result_verification_status, 'none') IN ('none', 'verified'))
                      OR (COALESCE(mr.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(mr.provider_id, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source = 'admin_uploaded' AND mr.result_verification_status = 'verified')
                  ) THEN COALESCE(mr.completed_at, mr.result_verified_at, mr.updated_at, ird.created_at)
             ELSE NULL
         END",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4C. Backfill enrolment_orders linked result documents
SET @sql := IF(
    @had_ird_p6b = 0 AND @tbl_ird > 0 AND @tbl_eo > 0,
    "UPDATE identity_result_documents ird
     INNER JOIN enrolment_orders eo ON eo.id = ird.record_id AND ird.domain = 'enrolment'
     SET
         ird.is_current = CASE
             WHEN eo.result_document_id IS NOT NULL AND ird.id = eo.result_document_id THEN 1
             WHEN eo.result_document_id IS NULL THEN 1
             ELSE 0
         END,
         ird.verification_status = CASE
             WHEN eo.result_document_id IS NOT NULL AND ird.id <> eo.result_document_id THEN 'superseded'
             WHEN eo.result_verification_status = 'verified' THEN 'verified'
             WHEN eo.result_verification_status = 'rejected' THEN 'rejected'
             WHEN eo.result_verification_status = 'pending_verification' THEN 'pending_verification'
             WHEN ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary')
                  AND ird.retrieval_status = 'ready' THEN 'provider_ready'
             ELSE 'pending_verification'
         END,
         ird.verified_by = CASE
             WHEN eo.result_verification_status IN ('verified', 'rejected')
                  AND (eo.result_document_id IS NULL OR ird.id = eo.result_document_id) THEN eo.result_verified_by
             ELSE NULL
         END,
         ird.verified_at = CASE
             WHEN eo.result_verification_status IN ('verified', 'rejected')
                  AND (eo.result_document_id IS NULL OR ird.id = eo.result_document_id) THEN eo.result_verified_at
             ELSE NULL
         END,
         ird.verification_notes = CASE
             WHEN eo.result_verification_status IN ('verified', 'rejected')
                  AND (eo.result_document_id IS NULL OR ird.id = eo.result_document_id) THEN eo.result_verification_notes
             ELSE NULL
         END,
         ird.release_status = CASE
             WHEN eo.status = 'completed'
                  AND ird.retrieval_status = 'ready'
                  AND ird.id = eo.result_document_id
                  AND (
                      (
                          (COALESCE(eo.fulfilment_mode, '') = 'internal_manual' OR COALESCE(eo.provider_id, '') IN ('hambak_manual', 'internal_manual'))
                          AND eo.result_verification_status = 'verified'
                      )
                      OR (
                          COALESCE(eo.fulfilment_mode, '') <> 'internal_manual'
                          AND COALESCE(eo.provider_id, '') NOT IN ('hambak_manual', 'internal_manual')
                          AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary')
                          AND COALESCE(eo.result_verification_status, 'none') IN ('none', 'verified')
                      )
                      OR (
                          COALESCE(eo.fulfilment_mode, '') <> 'internal_manual'
                          AND COALESCE(eo.provider_id, '') NOT IN ('hambak_manual', 'internal_manual')
                          AND ird.document_source = 'admin_uploaded'
                          AND eo.result_verification_status = 'verified'
                      )
                  ) THEN 'released'
             ELSE 'locked'
         END,
         ird.released_at = CASE
             WHEN eo.status = 'completed'
                  AND ird.retrieval_status = 'ready'
                  AND ird.id = eo.result_document_id
                  AND (
                      ((COALESCE(eo.fulfilment_mode, '') = 'internal_manual' OR COALESCE(eo.provider_id, '') IN ('hambak_manual', 'internal_manual')) AND eo.result_verification_status = 'verified')
                      OR (COALESCE(eo.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(eo.provider_id, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary') AND COALESCE(eo.result_verification_status, 'none') IN ('none', 'verified'))
                      OR (COALESCE(eo.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(eo.provider_id, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source = 'admin_uploaded' AND eo.result_verification_status = 'verified')
                  ) THEN COALESCE(eo.completed_at, eo.result_verified_at, eo.updated_at, ird.created_at)
             ELSE NULL
         END",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4D. Backfill verification_records linked result documents
SET @sql := IF(
    @had_ird_p6b = 0 AND @tbl_ird > 0 AND @tbl_vr > 0,
    "UPDATE identity_result_documents ird
     INNER JOIN verification_records vr ON vr.id = ird.record_id AND ird.domain = 'verification'
     SET
         ird.is_current = CASE
             WHEN vr.result_document_id IS NOT NULL AND ird.id = vr.result_document_id THEN 1
             WHEN vr.result_document_id IS NULL THEN 1
             ELSE 0
         END,
         ird.verification_status = CASE
             WHEN vr.result_document_id IS NOT NULL AND ird.id <> vr.result_document_id THEN 'superseded'
             WHEN vr.result_verification_status = 'verified' THEN 'verified'
             WHEN vr.result_verification_status = 'rejected' THEN 'rejected'
             WHEN vr.result_verification_status = 'pending_verification' THEN 'pending_verification'
             WHEN ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary')
                  AND ird.retrieval_status = 'ready' THEN 'provider_ready'
             ELSE 'pending_verification'
         END,
         ird.verified_by = CASE
             WHEN vr.result_verification_status IN ('verified', 'rejected')
                  AND (vr.result_document_id IS NULL OR ird.id = vr.result_document_id) THEN vr.result_verified_by
             ELSE NULL
         END,
         ird.verified_at = CASE
             WHEN vr.result_verification_status IN ('verified', 'rejected')
                  AND (vr.result_document_id IS NULL OR ird.id = vr.result_document_id) THEN vr.result_verified_at
             ELSE NULL
         END,
         ird.verification_notes = CASE
             WHEN vr.result_verification_status IN ('verified', 'rejected')
                  AND (vr.result_document_id IS NULL OR ird.id = vr.result_document_id) THEN vr.result_verification_notes
             ELSE NULL
         END,
         ird.release_status = CASE
             WHEN vr.status IN ('completed', 'verified', 'successful')
                  AND ird.retrieval_status = 'ready'
                  AND ird.id = vr.result_document_id
                  AND (
                      (
                          (COALESCE(vr.fulfilment_mode, '') = 'internal_manual' OR COALESCE(vr.provider, '') IN ('hambak_manual', 'internal_manual'))
                          AND vr.result_verification_status = 'verified'
                      )
                      OR (
                          COALESCE(vr.fulfilment_mode, '') <> 'internal_manual'
                          AND COALESCE(vr.provider, '') NOT IN ('hambak_manual', 'internal_manual')
                          AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary')
                          AND COALESCE(vr.result_verification_status, 'none') IN ('none', 'verified')
                      )
                      OR (
                          COALESCE(vr.fulfilment_mode, '') <> 'internal_manual'
                          AND COALESCE(vr.provider, '') NOT IN ('hambak_manual', 'internal_manual')
                          AND ird.document_source = 'admin_uploaded'
                          AND vr.result_verification_status = 'verified'
                      )
                  ) THEN 'released'
             ELSE 'locked'
         END,
         ird.released_at = CASE
             WHEN vr.status IN ('completed', 'verified', 'successful')
                  AND ird.retrieval_status = 'ready'
                  AND ird.id = vr.result_document_id
                  AND (
                      ((COALESCE(vr.fulfilment_mode, '') = 'internal_manual' OR COALESCE(vr.provider, '') IN ('hambak_manual', 'internal_manual')) AND vr.result_verification_status = 'verified')
                      OR (COALESCE(vr.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(vr.provider, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary') AND COALESCE(vr.result_verification_status, 'none') IN ('none', 'verified'))
                      OR (COALESCE(vr.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(vr.provider, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source = 'admin_uploaded' AND vr.result_verification_status = 'verified')
                  ) THEN COALESCE(vr.completed_at, vr.result_verified_at, vr.updated_at, ird.created_at)
             ELSE NULL
         END",
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 5. Post-Migration Verification Queries (Counts Per Category)
-- ------------------------------------------------------------------------------
SELECT
    release_status,
    verification_status,
    is_current,
    retrieval_status,
    COUNT(*) AS record_count
FROM identity_result_documents
GROUP BY release_status, verification_status, is_current, retrieval_status
ORDER BY release_status, verification_status, is_current;

SELECT
    storage_root_key,
    COUNT(*) AS uploaded_docs_count
FROM uploaded_documents
GROUP BY storage_root_key;
