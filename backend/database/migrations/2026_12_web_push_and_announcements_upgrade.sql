-- HAMBAK: Web Push Subscriptions, Push Delivery Logs & Announcement Upgrades (Non-Destructive)

CREATE TABLE IF NOT EXISTS `push_subscriptions` (
    `id` VARCHAR(64) NOT NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `endpoint_hash` CHAR(64) NOT NULL,
    `endpoint` TEXT NOT NULL,
    `p256dh` VARCHAR(255) NOT NULL,
    `auth_token` VARCHAR(255) NOT NULL,
    `content_encoding` VARCHAR(32) NOT NULL DEFAULT 'aes128gcm',
    `platform` VARCHAR(40) NOT NULL DEFAULT 'web',
    `device_label` VARCHAR(160) NULL,
    `user_agent` VARCHAR(300) NULL,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `failure_count` INT NOT NULL DEFAULT 0,
    `last_error` VARCHAR(400) NULL,
    `last_success_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_ps_endpoint_hash` (`endpoint_hash`),
    KEY `idx_ps_user_active` (`user_id`, `is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `push_delivery_logs` (
    `id` VARCHAR(64) NOT NULL,
    `subscription_id` VARCHAR(64) NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `event_key` VARCHAR(180) NULL,
    `title` VARCHAR(191) NOT NULL,
    `body` TEXT NULL,
    `category` VARCHAR(40) NOT NULL DEFAULT 'general',
    `action_link` VARCHAR(255) NULL,
    `http_status` INT NULL,
    `status` ENUM('sent','failed','expired','pending','skipped') NOT NULL DEFAULT 'pending',
    `attempts` INT NOT NULL DEFAULT 1,
    `error_message` VARCHAR(400) NULL,
    `sent_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_pdl_user_time` (`user_id`, `created_at`),
    KEY `idx_pdl_status` (`status`, `created_at`),
    KEY `idx_pdl_event_key` (`event_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Note: Non-destructive column widening/additions for `announcements` and `notifications`
-- are applied idempotently by SchemaSync::syncWebPushAndAnnouncementsSchema().
