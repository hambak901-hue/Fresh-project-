-- Centralized Service Availability, Provider Health & Customer Visibility Schema
-- Backward-compatible, non-destructive migration (idempotent IF NOT EXISTS).
-- Target: MySQL 8.x (qfqzpeqx_hambak)

CREATE TABLE IF NOT EXISTS `service_availability_states` (
  `id` VARCHAR(64) NOT NULL,
  `service_domain` VARCHAR(40) NOT NULL,
  `service_key` VARCHAR(120) NOT NULL,
  `service_name` VARCHAR(191) NOT NULL,
  `provider_id` VARCHAR(64) NULL,
  `admin_status` ENUM('ACTIVE','UNAVAILABLE','SUSPENDED','MAINTENANCE','DISCONTINUED','PENDING_ACTIVATION') NOT NULL DEFAULT 'ACTIVE',
  `provider_status` ENUM('AVAILABLE','DEGRADED','PROVIDER_ERROR','UNSUPPORTED','INSUFFICIENT_BALANCE','DISCONTINUED','MAINTENANCE','UNKNOWN') NOT NULL DEFAULT 'AVAILABLE',
  `effective_status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  `consecutive_failures` INT NOT NULL DEFAULT 0,
  `failure_threshold` INT NOT NULL DEFAULT 3,
  `total_failures` INT NOT NULL DEFAULT 0,
  `total_successes` INT NOT NULL DEFAULT 0,
  `last_failure_at` DATETIME NULL,
  `last_failure_code` VARCHAR(64) NULL,
  `last_failure_reason` VARCHAR(500) NULL,
  `last_success_at` DATETIME NULL,
  `last_health_check_at` DATETIME NULL,
  `recovery_detected_at` DATETIME NULL,
  `admin_reason` VARCHAR(500) NULL,
  `updated_by` VARCHAR(64) NULL,
  `updated_by_name` VARCHAR(150) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sas_domain_key` (`service_domain`, `service_key`),
  KEY `idx_sas_effective` (`effective_status`),
  KEY `idx_sas_domain` (`service_domain`),
  KEY `idx_sas_provider` (`provider_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `service_availability_events` (
  `id` VARCHAR(64) NOT NULL,
  `service_domain` VARCHAR(40) NOT NULL,
  `service_key` VARCHAR(120) NOT NULL,
  `event_type` VARCHAR(40) NOT NULL,
  `previous_status` VARCHAR(32) NULL,
  `new_status` VARCHAR(32) NULL,
  `provider_id` VARCHAR(64) NULL,
  `error_code` VARCHAR(64) NULL,
  `reason` VARCHAR(500) NULL,
  `actor_id` VARCHAR(64) NULL,
  `actor_name` VARCHAR(150) NULL,
  `metadata` JSON NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sae_domain_key_time` (`service_domain`, `service_key`, `created_at`),
  KEY `idx_sae_type_time` (`event_type`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
