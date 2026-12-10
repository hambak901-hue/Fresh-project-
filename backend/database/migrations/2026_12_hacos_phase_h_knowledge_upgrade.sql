-- ============================================================================
-- HAMBAKTECH HACOS — PHASE H CORPORATE KNOWLEDGE REPOSITORY (UPGRADE)
-- ============================================================================
-- Non-destructive, idempotent upgrade strictly compatible with MySQL 8.0+.
-- Implements the Corporate Knowledge Repository without unlocking Phase I/J.
--
-- Scope:
--   1. `hacos_knowledge_documents` (metadata, classification, ownership, approval, expiry)
--   2. `hacos_knowledge_versions` (immutable document version history)
--   3. `hacos_knowledge_chunks` (heading-aware chunks, MySQL FULLTEXT + embedding vectors)
--   4. `hacos_knowledge_ingestion_jobs` (validation -> extraction -> chunking -> indexing pipeline)
--   5. `hacos_knowledge_conflicts` (overlapping/contradictory policy & topic conflict registry)
--   6. `hacos_knowledge_retrieval_logs` (hybrid retrieval, routing class & injection audit log)
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_knowledge_documents` (
    `id` VARCHAR(36) NOT NULL,
    `doc_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `summary` TEXT NULL,
    `source_type` ENUM('upload', 'markdown', 'text', 'csv', 'json', 'html', 'pdf', 'docx', 'policy', 'manual') NOT NULL DEFAULT 'upload',
    `original_filename` VARCHAR(255) NULL,
    `mime_type` VARCHAR(120) NULL,
    `file_size_bytes` INT UNSIGNED NOT NULL DEFAULT 0,
    `storage_ref` VARCHAR(255) NULL,
    `source_checksum` CHAR(64) NOT NULL,
    `topic_key` VARCHAR(96) NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `shared_departments_json` JSON NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `classification` ENUM('public', 'internal', 'confidential', 'restricted') NOT NULL DEFAULT 'internal',
    `audience_scope` ENUM('internal_staff', 'customer_approved', 'executive_only') NOT NULL DEFAULT 'internal_staff',
    `owner_user_id` VARCHAR(36) NULL,
    `approved_by_user_id` VARCHAR(36) NULL,
    `approved_at` DATETIME NULL,
    `published_at` DATETIME NULL,
    `review_due_at` DATETIME NULL,
    `expires_at` DATETIME NULL,
    `current_version` INT NOT NULL DEFAULT 1,
    `processing_status` ENUM('uploaded', 'validating', 'extracting', 'chunking', 'indexed', 'failed') NOT NULL DEFAULT 'uploaded',
    `lifecycle_status` ENUM('draft', 'pending_approval', 'published', 'stale', 'archived', 'rejected') NOT NULL DEFAULT 'draft',
    `prompt_injection_flagged` TINYINT(1) NOT NULL DEFAULT 0,
    `injection_findings_json` JSON NULL,
    `conflict_count` INT NOT NULL DEFAULT 0,
    `tags_json` JSON NULL,
    `extraction_error` TEXT NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `updated_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hkd_doc_code` (`doc_code`),
    KEY `idx_hkd_scope_status` (`department_code`, `country_code`, `classification`, `lifecycle_status`),
    KEY `idx_hkd_audience_pub` (`audience_scope`, `lifecycle_status`, `expires_at`),
    KEY `idx_hkd_topic` (`topic_key`, `lifecycle_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_knowledge_versions` (
    `id` VARCHAR(36) NOT NULL,
    `document_id` VARCHAR(36) NOT NULL,
    `version_number` INT NOT NULL DEFAULT 1,
    `extracted_text` LONGTEXT NOT NULL,
    `content_checksum` CHAR(64) NOT NULL,
    `chunk_count` INT NOT NULL DEFAULT 0,
    `change_notes` VARCHAR(255) NULL,
    `created_by_user_id` VARCHAR(36) NULL,
    `approved_by_user_id` VARCHAR(36) NULL,
    `approved_at` DATETIME NULL,
    `status` ENUM('draft', 'pending_approval', 'published', 'superseded', 'archived') NOT NULL DEFAULT 'draft',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hkv_doc_ver` (`document_id`, `version_number`),
    KEY `idx_hkv_status` (`document_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_knowledge_chunks` (
    `id` VARCHAR(36) NOT NULL,
    `document_id` VARCHAR(36) NOT NULL,
    `version_number` INT NOT NULL DEFAULT 1,
    `chunk_index` INT NOT NULL DEFAULT 0,
    `heading_path` VARCHAR(255) NULL,
    `content_text` LONGTEXT NOT NULL,
    `token_count` INT NOT NULL DEFAULT 0,
    `keywords_json` JSON NULL,
    `embedding_vector_json` JSON NULL,
    `embedding_model_id` VARCHAR(36) NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `classification` ENUM('public', 'internal', 'confidential', 'restricted') NOT NULL DEFAULT 'internal',
    `audience_scope` ENUM('internal_staff', 'customer_approved', 'executive_only') NOT NULL DEFAULT 'internal_staff',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hkc_doc_ver` (`document_id`, `version_number`, `chunk_index`),
    KEY `idx_hkc_scope` (`department_code`, `country_code`, `classification`, `audience_scope`),
    FULLTEXT KEY `idx_hkc_text` (`content_text`, `heading_path`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_knowledge_ingestion_jobs` (
    `id` VARCHAR(36) NOT NULL,
    `document_id` VARCHAR(36) NOT NULL,
    `version_number` INT NOT NULL DEFAULT 1,
    `stage` ENUM('uploaded', 'validated', 'extracted', 'classified', 'chunked', 'indexed', 'completed', 'failed') NOT NULL DEFAULT 'uploaded',
    `status` ENUM('running', 'completed', 'failed') NOT NULL DEFAULT 'running',
    `extracted_chars` INT NOT NULL DEFAULT 0,
    `chunks_created` INT NOT NULL DEFAULT 0,
    `injection_flagged` TINYINT(1) NOT NULL DEFAULT 0,
    `duration_ms` INT NOT NULL DEFAULT 0,
    `error_message` TEXT NULL,
    `triggered_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hkij_doc_time` (`document_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_knowledge_conflicts` (
    `id` VARCHAR(36) NOT NULL,
    `document_id` VARCHAR(36) NOT NULL,
    `conflicting_document_id` VARCHAR(36) NOT NULL,
    `conflict_type` VARCHAR(64) NOT NULL DEFAULT 'overlapping_topic',
    `severity` ENUM('low', 'medium', 'high') NOT NULL DEFAULT 'medium',
    `summary` VARCHAR(255) NOT NULL,
    `status` ENUM('open', 'resolved', 'dismissed') NOT NULL DEFAULT 'open',
    `resolution_notes` VARCHAR(255) NULL,
    `resolved_by_user_id` VARCHAR(36) NULL,
    `resolved_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hkcf_status` (`status`, `created_at`),
    KEY `idx_hkcf_doc` (`document_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_knowledge_retrieval_logs` (
    `id` VARCHAR(36) NOT NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `actor_type` ENUM('human', 'ai_employee', 'customer') NOT NULL DEFAULT 'human',
    `actor_id` VARCHAR(36) NULL,
    `department_code` VARCHAR(24) NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `routing_class` ENUM('structured_db', 'live_api', 'knowledge_rag') NOT NULL DEFAULT 'knowledge_rag',
    `query_text` VARCHAR(500) NOT NULL,
    `matched_doc_ids_json` JSON NULL,
    `citations_json` JSON NULL,
    `result_count` INT NOT NULL DEFAULT 0,
    `injection_blocked_count` INT NOT NULL DEFAULT 0,
    `latency_ms` INT NOT NULL DEFAULT 0,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hkrl_time` (`created_at`),
    KEY `idx_hkrl_actor_route` (`actor_type`, `routing_class`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
