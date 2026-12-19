-- HAMBAK TECH & SERVICES — Wholesale Pricing Audit Metadata Upgrade (Additive, Safe)
-- Adds verification metadata and upstream failed_charge tracking to provider_service_mappings.
-- NEVER modifies any customer selling price, wallet balance, order history, or provider credentials.

ALTER TABLE `provider_service_mappings`
  ADD COLUMN `failed_charge` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `wholesale_cost`,
  ADD COLUMN `price_verification_status` VARCHAR(40) NOT NULL DEFAULT 'unverified' AFTER `failed_charge`,
  ADD COLUMN `price_verification_source` VARCHAR(255) NULL AFTER `price_verification_status`,
  ADD COLUMN `last_verified_at` DATETIME NULL AFTER `price_verification_source`;

CREATE INDEX `idx_psm_verification_status`
  ON `provider_service_mappings` (`provider_id`, `price_verification_status`);
