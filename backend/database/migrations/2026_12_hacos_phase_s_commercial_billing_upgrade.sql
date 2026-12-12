-- HAMBAKTECH HACOS Phase S — Billing, Usage & Commercial Management (Upgrade)
-- MySQL 8.0+ additive migration.
-- ZERO competing wallet or ledger: all live settlements reference authoritative `transactions` & `wallet_ledger`.

CREATE TABLE IF NOT EXISTS `hacos_commercial_plans` (
  `id` VARCHAR(36) NOT NULL,
  `plan_code` VARCHAR(64) NOT NULL,
  `plan_name` VARCHAR(120) NOT NULL,
  `description` VARCHAR(255) NULL,
  `billing_cycle` ENUM('monthly', 'quarterly', 'annual', 'payg') NOT NULL DEFAULT 'monthly',
  `base_fee_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `included_requests` INT NOT NULL DEFAULT 0,
  `overage_unit_ngn` DECIMAL(12,2) NOT NULL DEFAULT 25.00,
  `default_discount_pct` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `rpm_limit` INT NOT NULL DEFAULT 30,
  `status` ENUM('draft', 'active', 'paused', 'archived') NOT NULL DEFAULT 'paused',
  `effective_date` DATE NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hcpl_code` (`plan_code`),
  KEY `idx_hcpl_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_commercial_subscriptions` (
  `id` VARCHAR(36) NOT NULL,
  `api_account_id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `plan_id` VARCHAR(36) NOT NULL,
  `plan_code` VARCHAR(64) NOT NULL,
  `period_key` VARCHAR(16) NOT NULL,
  `included_requests_snapshot` INT NOT NULL DEFAULT 0,
  `requests_consumed` INT NOT NULL DEFAULT 0,
  `overage_requests` INT NOT NULL DEFAULT 0,
  `custom_discount_pct` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('active', 'paused', 'cancelled', 'expired') NOT NULL DEFAULT 'active',
  `started_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hcs_acct_period` (`api_account_id`, `period_key`),
  KEY `idx_hcs_user` (`user_id`),
  KEY `idx_hcs_plan` (`plan_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_billing_usage_records` (
  `id` VARCHAR(36) NOT NULL,
  `api_account_id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `source_request_id` VARCHAR(64) NOT NULL,
  `service_code` VARCHAR(80) NOT NULL,
  `period_key` VARCHAR(16) NOT NULL,
  `units_consumed` INT NOT NULL DEFAULT 1,
  `covered_by_allowance` TINYINT(1) NOT NULL DEFAULT 0,
  `billing_mode` ENUM('sandbox_dry_run', 'live_wallet', 'statement_only') NOT NULL DEFAULT 'sandbox_dry_run',
  `external_provider_cost_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `internal_operational_cost_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `gross_list_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `discount_amount_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `net_billable_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `gross_margin_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `wallet_transaction_id` VARCHAR(64) NULL,
  `invoice_id` VARCHAR(36) NULL,
  `reconciliation_status` ENUM('unbilled', 'sandbox_exempt', 'invoiced', 'reconciled', 'variance_flagged') NOT NULL DEFAULT 'unbilled',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hbur_acct_req` (`api_account_id`, `source_request_id`),
  KEY `idx_hbur_user_period` (`user_id`, `period_key`),
  KEY `idx_hbur_invoice` (`invoice_id`),
  KEY `idx_hbur_tx` (`wallet_transaction_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_commercial_invoices` (
  `id` VARCHAR(36) NOT NULL,
  `invoice_number` VARCHAR(64) NOT NULL,
  `api_account_id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `period_key` VARCHAR(16) NOT NULL,
  `currency_code` CHAR(3) NOT NULL DEFAULT 'NGN',
  `base_fee_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `usage_subtotal_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `discount_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `net_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `provider_cost_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `internal_cost_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `gross_margin_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `wallet_settled_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `authoritative_wallet_tx_id` VARCHAR(64) NULL,
  `status` ENUM('draft', 'issued', 'paid', 'void') NOT NULL DEFAULT 'draft',
  `issued_at` DATETIME NULL,
  `paid_at` DATETIME NULL,
  `created_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hci_number` (`invoice_number`),
  KEY `idx_hci_acct_period` (`api_account_id`, `period_key`),
  KEY `idx_hci_user` (`user_id`),
  KEY `idx_hci_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_commercial_invoice_items` (
  `id` VARCHAR(36) NOT NULL,
  `invoice_id` VARCHAR(36) NOT NULL,
  `line_type` ENUM('base_fee', 'usage_overage', 'discount', 'adjustment') NOT NULL DEFAULT 'usage_overage',
  `service_code` VARCHAR(80) NOT NULL,
  `description` VARCHAR(255) NOT NULL,
  `quantity` INT NOT NULL DEFAULT 1,
  `unit_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `line_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_hcii_invoice` (`invoice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed 3 paused baseline commercial plans (fail-closed until CEO activates)
INSERT IGNORE INTO `hacos_commercial_plans`
(`id`, `plan_code`, `plan_name`, `description`, `billing_cycle`, `base_fee_ngn`, `included_requests`, `overage_unit_ngn`, `default_discount_pct`, `rpm_limit`, `status`, `effective_date`)
VALUES
('hcpl_payg', 'PAYG', 'Pay-As-You-Go API', 'Zero monthly fee; billed per request once live wallet billing is authorized.', 'payg', 0.00, 0, 25.00, 0.00, 30, 'paused', '2026-12-01'),
('hcpl_growth', 'GROWTH_NG', 'Growth Partner Plan', 'Includes 2,500 monthly API requests and 10% overage discount.', 'monthly', 15000.00, 2500, 20.00, 10.00, 60, 'paused', '2026-12-01'),
('hcpl_ent', 'ENTERPRISE_NG', 'Enterprise SLA Plan', 'Includes 20,000 monthly API requests, 20% discount, and elevated RPM.', 'monthly', 75000.00, 20000, 15.00, 20.00, 120, 'paused', '2026-12-01');
