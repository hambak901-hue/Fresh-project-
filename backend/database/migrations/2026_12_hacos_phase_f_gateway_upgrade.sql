-- ============================================================================
-- HAMBAKTECH HACOS — PHASE F AI PROVIDER GATEWAY & RUNWARE INTEGRATION (UPGRADE)
-- ============================================================================
-- Non-destructive, idempotent upgrade for staging/production MySQL 8.0+ / MariaDB.
-- Adds:
--   1. 'video' modality to hacos_ai_models.category
--   2. hacos_ai_provider_circuits (per-provider circuit breaker & RPM health telemetry)
--   3. hacos_ai_gateway_jobs (normalized request/async polling state for video/image/text)
-- ============================================================================

ALTER TABLE `hacos_ai_models`
    MODIFY COLUMN `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text';

CREATE TABLE IF NOT EXISTS `hacos_ai_provider_circuits` (
    `provider_id` VARCHAR(36) NOT NULL,
    `circuit_state` ENUM('closed', 'open', 'half_open') NOT NULL DEFAULT 'closed',
    `consecutive_failures` INT NOT NULL DEFAULT 0,
    `failure_threshold` INT NOT NULL DEFAULT 5,
    `open_until` DATETIME NULL,
    `last_error_code` VARCHAR(64) NULL,
    `last_error_message` VARCHAR(255) NULL,
    `last_latency_ms` INT NOT NULL DEFAULT 0,
    `total_requests` INT NOT NULL DEFAULT 0,
    `total_failures` INT NOT NULL DEFAULT 0,
    `rpm_window_start` DATETIME NULL,
    `rpm_window_count` INT NOT NULL DEFAULT 0,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`provider_id`),
    KEY `idx_hapc_state` (`circuit_state`, `open_until`),
    CONSTRAINT `fk_hapc_provider` FOREIGN KEY (`provider_id`) REFERENCES `hacos_ai_providers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_ai_gateway_jobs` (
    `id` VARCHAR(36) NOT NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `task_uuid` VARCHAR(64) NOT NULL,
    `provider_id` VARCHAR(36) NOT NULL,
    `model_id` VARCHAR(36) NOT NULL,
    `ai_employee_id` VARCHAR(36) NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
    `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text',
    `status` ENUM('queued', 'processing', 'completed', 'failed') NOT NULL DEFAULT 'queued',
    `retry_count` TINYINT NOT NULL DEFAULT 0,
    `finish_reason` VARCHAR(64) NULL,
    `input_tokens` INT NOT NULL DEFAULT 0,
    `output_tokens` INT NOT NULL DEFAULT 0,
    `media_units` INT NOT NULL DEFAULT 0,
    `estimated_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
    `actual_cost_usd` DECIMAL(12,6) NULL,
    `cost_basis` ENUM('estimated', 'provider_reported', 'reconciled', 'unknown') NOT NULL DEFAULT 'estimated',
    `latency_ms` INT NOT NULL DEFAULT 0,
    `http_status` INT NULL,
    `output_preview` TEXT NULL,
    `media_metadata_json` JSON NULL,
    `error_code` VARCHAR(64) NULL,
    `error_message` VARCHAR(255) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hagj_task_uuid` (`task_uuid`),
    KEY `idx_hagj_req` (`request_id`),
    KEY `idx_hagj_prov_status` (`provider_id`, `status`, `created_at`),
    CONSTRAINT `fk_hagj_provider` FOREIGN KEY (`provider_id`) REFERENCES `hacos_ai_providers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `fk_hagj_model` FOREIGN KEY (`model_id`) REFERENCES `hacos_ai_models` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
