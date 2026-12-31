-- =============================================================================
-- HAMBAK TECH & SERVICES
-- Additive Migration: Express Slip Chain, Revenue Splitting & Visibility Control
-- Strictly backward-compatible: does NOT alter or charge any historical orders.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `express_slip_fulfilments` (
    `id` CHAR(36) NOT NULL,
    `order_id` VARCHAR(64) NOT NULL,
    `request_number` VARCHAR(64) NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `execution_context` VARCHAR(24) NOT NULL DEFAULT 'CUSTOMER',
    `primary_provider_id` VARCHAR(50) NOT NULL DEFAULT 'thegreendome',
    `primary_reference` VARCHAR(120) NULL,
    `slip_provider_id` VARCHAR(50) NOT NULL DEFAULT '2sureverify',
    `slip_endpoint` VARCHAR(160) NOT NULL DEFAULT '/api/v1/nin_v1.php',
    `slip_type` VARCHAR(40) NOT NULL DEFAULT 'ninStandard',
    `slip_cost` DECIMAL(10,2) NOT NULL DEFAULT 85.00,
    `slip_status` VARCHAR(32) NOT NULL DEFAULT 'awaiting_primary',
    `slip_reference` VARCHAR(120) NULL,
    `slip_transaction_id` VARCHAR(120) NULL,
    `result_document_id` VARCHAR(64) NULL,
    `attempts` INT NOT NULL DEFAULT 0,
    `last_error` VARCHAR(500) NULL,
    `locked_at` DATETIME NULL,
    `completed_at` DATETIME NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_express_slip_order` (`order_id`),
    KEY `idx_express_slip_status` (`slip_status`),
    KEY `idx_express_slip_user` (`user_id`),
    KEY `idx_express_slip_reqno` (`request_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `provider_revenue_allocations` (
    `id` CHAR(36) NOT NULL,
    `order_id` VARCHAR(64) NOT NULL,
    `request_number` VARCHAR(64) NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `service_key` VARCHAR(80) NOT NULL,
    `execution_context` VARCHAR(24) NOT NULL DEFAULT 'CUSTOMER',
    `allocation_role` VARCHAR(32) NOT NULL,
    `provider_id` VARCHAR(50) NOT NULL,
    `provider_reference` VARCHAR(120) NULL,
    `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    `currency` CHAR(3) NOT NULL DEFAULT 'NGN',
    `funding_source` VARCHAR(48) NOT NULL DEFAULT 'customer_wallet',
    `status` VARCHAR(24) NOT NULL DEFAULT 'allocated',
    `metadata_json` JSON NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_alloc_order_prov_role` (`order_id`, `provider_id`, `allocation_role`),
    KEY `idx_alloc_provider` (`provider_id`),
    KEY `idx_alloc_service_key` (`service_key`),
    KEY `idx_alloc_status` (`status`),
    KEY `idx_alloc_reqno` (`request_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `service_visibility_rules` (
    `id` CHAR(36) NOT NULL,
    `scope_type` VARCHAR(20) NOT NULL DEFAULT 'staff',
    `target_user_id` VARCHAR(64) NULL,
    `target_group` VARCHAR(40) NULL,
    `service_domain` VARCHAR(48) NOT NULL DEFAULT 'additional_services',
    `category_key` VARCHAR(64) NULL,
    `service_key` VARCHAR(80) NULL,
    `option_key` VARCHAR(64) NULL,
    `is_enabled` TINYINT(1) NOT NULL DEFAULT 0,
    `reason` VARCHAR(500) NULL,
    `updated_by_id` VARCHAR(64) NULL,
    `updated_by_name` VARCHAR(160) NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_vis_scope_user` (`scope_type`, `target_user_id`),
    KEY `idx_vis_scope_group` (`scope_type`, `target_group`),
    KEY `idx_vis_domain_svc` (`service_domain`, `service_key`),
    KEY `idx_vis_enabled` (`is_enabled`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Enable slip type selector flag on Express Personalization WITHOUT changing provider_id or selling_price (₦500.00).
UPDATE `service_catalogue`
SET `slip_type_supported` = 1,
    `updated_at` = NOW()
WHERE `service_key` = 'nin_express_personalization'
  AND `provider_id` = 'thegreendome';
