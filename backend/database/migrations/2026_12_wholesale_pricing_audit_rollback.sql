-- Rollback for 2026_12_wholesale_pricing_audit_upgrade.sql
DROP INDEX `idx_psm_verification_status` ON `provider_service_mappings`;

ALTER TABLE `provider_service_mappings`
  DROP COLUMN `last_verified_at`,
  DROP COLUMN `price_verification_source`,
  DROP COLUMN `price_verification_status`,
  DROP COLUMN `failed_charge`;
