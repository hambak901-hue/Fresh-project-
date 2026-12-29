-- =============================================================================
-- HAMBAK Private AI & LLM Development Studio — Additive Schema Upgrade
-- Version: 1.0 (2026-12-28)
-- Strictly additive: creates 10 private AI Studio tables without altering
-- any existing HAMBAK customer, wallet, payment, KYC, order, or HACOS table.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `ai_models` (
    `id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `alias` VARCHAR(120) NULL,
    `publisher` VARCHAR(120) NULL,
    `architecture` VARCHAR(120) NULL,
    `parameter_count` VARCHAR(64) NULL,
    `format` VARCHAR(32) NOT NULL DEFAULT 'gguf',
    `quantization` VARCHAR(48) NULL,
    `context_length` INT UNSIGNED NULL,
    `licence` VARCHAR(120) NULL,
    `checksum_sha256` CHAR(64) NULL,
    `storage_key` VARCHAR(191) NULL,
    `size_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    `file_count` INT UNSIGNED NOT NULL DEFAULT 1,
    `upload_owner_id` VARCHAR(64) NULL,
    `status` ENUM(
        'uploaded',
        'integrity_checked',
        'metadata_inspected',
        'compatibility_checked',
        'ready_to_configure',
        'loaded',
        'running',
        'stopped',
        'error'
    ) NOT NULL DEFAULT 'uploaded',
    `validation_notes` TEXT NULL,
    `metadata_json` JSON NULL,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_ai_models_alias` (`alias`),
    KEY `idx_ai_models_checksum` (`checksum_sha256`),
    KEY `idx_ai_models_status` (`status`),
    KEY `idx_ai_models_format` (`format`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_model_files` (
    `id` VARCHAR(64) NOT NULL,
    `model_id` VARCHAR(64) NOT NULL,
    `relative_name` VARCHAR(255) NOT NULL,
    `size_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    `checksum_sha256` CHAR(64) NULL,
    `storage_key` VARCHAR(191) NOT NULL,
    `detected_type` VARCHAR(64) NOT NULL DEFAULT 'binary',
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ai_model_files_model` (`model_id`),
    CONSTRAINT `fk_ai_model_files_model`
        FOREIGN KEY (`model_id`) REFERENCES `ai_models` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_runtime_nodes` (
    `id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `mode` ENUM('shared_hosting_management', 'local_runtime', 'vps_cpu', 'gpu') NOT NULL DEFAULT 'local_runtime',
    `endpoint_url` VARCHAR(512) NULL,
    `credential_hash` CHAR(64) NULL,
    `credential_hint` VARCHAR(24) NULL,
    `runtime_type` ENUM('llama_cpp', 'ollama', 'vllm', 'mock_test') NOT NULL DEFAULT 'llama_cpp',
    `runtime_version` VARCHAR(64) NULL,
    `hardware_json` JSON NULL,
    `loaded_models_json` JSON NULL,
    `queue_depth` INT UNSIGNED NOT NULL DEFAULT 0,
    `is_external_api` TINYINT(1) NOT NULL DEFAULT 0,
    `status` ENUM('online', 'offline', 'degraded', 'revoked') NOT NULL DEFAULT 'offline',
    `last_heartbeat_at` DATETIME NULL,
    `revoked_at` DATETIME NULL,
    `created_by_user_id` VARCHAR(64) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ai_runtime_nodes_status` (`status`),
    KEY `idx_ai_runtime_nodes_type` (`runtime_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_runtime_profiles` (
    `id` VARCHAR(64) NOT NULL,
    `model_id` VARCHAR(64) NOT NULL,
    `node_id` VARCHAR(64) NOT NULL,
    `runtime_model_id` VARCHAR(191) NOT NULL,
    `options_json` JSON NULL,
    `compatibility_status` ENUM('compatible', 'incompatible', 'inspection_required', 'no_node_connected') NOT NULL DEFAULT 'inspection_required',
    `compatibility_reason` TEXT NULL,
    `estimated_ram_mb` INT UNSIGNED NULL,
    `active_flag` TINYINT(1) NOT NULL DEFAULT 0,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_ai_profile_model_node` (`model_id`, `node_id`),
    KEY `idx_ai_profiles_active` (`active_flag`),
    CONSTRAINT `fk_ai_profiles_model`
        FOREIGN KEY (`model_id`) REFERENCES `ai_models` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_ai_profiles_node`
        FOREIGN KEY (`node_id`) REFERENCES `ai_runtime_nodes` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_conversations` (
    `id` VARCHAR(64) NOT NULL,
    `owner_user_id` VARCHAR(64) NOT NULL,
    `title` VARCHAR(191) NOT NULL DEFAULT 'New conversation',
    `mode` ENUM('chat', 'coding', 'file_analysis', 'database', 'api_dev', 'debugging') NOT NULL DEFAULT 'chat',
    `model_id` VARCHAR(64) NULL,
    `profile_id` VARCHAR(64) NULL,
    `system_prompt` TEXT NULL,
    `is_archived` TINYINT(1) NOT NULL DEFAULT 0,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ai_conv_owner` (`owner_user_id`, `updated_at`),
    KEY `idx_ai_conv_archived` (`is_archived`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_messages` (
    `id` VARCHAR(64) NOT NULL,
    `conversation_id` VARCHAR(64) NOT NULL,
    `role` ENUM('user', 'assistant', 'system', 'tool') NOT NULL,
    `content` LONGTEXT NOT NULL,
    `model_name` VARCHAR(191) NULL,
    `runtime_mode` VARCHAR(64) NULL,
    `is_mock` TINYINT(1) NOT NULL DEFAULT 0,
    `token_count` INT UNSIGNED NULL,
    `latency_ms` INT UNSIGNED NULL,
    `status` ENUM('completed', 'stopped', 'unavailable', 'error') NOT NULL DEFAULT 'completed',
    `attachments_json` JSON NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ai_msg_conv` (`conversation_id`, `created_at`),
    CONSTRAINT `fk_ai_messages_conv`
        FOREIGN KEY (`conversation_id`) REFERENCES `ai_conversations` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_tool_runs` (
    `id` VARCHAR(64) NOT NULL,
    `conversation_id` VARCHAR(64) NULL,
    `tool_name` VARCHAR(96) NOT NULL,
    `arguments_redacted_json` JSON NULL,
    `result_summary` TEXT NULL,
    `diff_payload` LONGTEXT NULL,
    `approval_status` ENUM('not_required', 'pending_approval', 'approved', 'rejected', 'executed') NOT NULL DEFAULT 'not_required',
    `actor_user_id` VARCHAR(64) NULL,
    `approved_by_user_id` VARCHAR(64) NULL,
    `approved_at` DATETIME NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ai_tool_runs_status` (`approval_status`),
    KEY `idx_ai_tool_runs_conv` (`conversation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_upload_sessions` (
    `id` VARCHAR(64) NOT NULL,
    `owner_user_id` VARCHAR(64) NOT NULL,
    `target_name` VARCHAR(255) NOT NULL,
    `model_name` VARCHAR(191) NOT NULL,
    `format` VARCHAR(32) NOT NULL DEFAULT 'gguf',
    `expected_size_bytes` BIGINT UNSIGNED NOT NULL,
    `uploaded_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    `chunk_size_bytes` INT UNSIGNED NOT NULL DEFAULT 5242880,
    `chunk_count` INT UNSIGNED NOT NULL,
    `received_chunks_json` JSON NULL,
    `expected_sha256` CHAR(64) NULL,
    `storage_key` VARCHAR(191) NOT NULL,
    `status` ENUM('initiated', 'uploading', 'assembling', 'completed', 'cancelled', 'expired', 'failed') NOT NULL DEFAULT 'initiated',
    `error_message` TEXT NULL,
    `expires_at` DATETIME NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ai_uploads_owner` (`owner_user_id`, `status`),
    KEY `idx_ai_uploads_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_audit_logs` (
    `id` VARCHAR(64) NOT NULL,
    `actor_user_id` VARCHAR(64) NULL,
    `action` VARCHAR(96) NOT NULL,
    `target_type` VARCHAR(64) NULL,
    `target_id` VARCHAR(64) NULL,
    `before_json` JSON NULL,
    `after_json` JSON NULL,
    `ip_address` VARCHAR(64) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_ai_audit_created` (`created_at`),
    KEY `idx_ai_audit_action` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_knowledge_sources` (
    `id` VARCHAR(64) NOT NULL,
    `source_type` ENUM('doc', 'backend_php', 'frontend_ts', 'db_schema', 'api_spec') NOT NULL DEFAULT 'doc',
    `source_key` VARCHAR(255) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `version_hash` CHAR(64) NULL,
    `chunk_count` INT UNSIGNED NOT NULL DEFAULT 0,
    `approval_status` ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
    `approved_by_user_id` VARCHAR(64) NULL,
    `indexed_at` DATETIME NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_ai_kb_source_key` (`source_key`),
    KEY `idx_ai_kb_approval` (`approval_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
