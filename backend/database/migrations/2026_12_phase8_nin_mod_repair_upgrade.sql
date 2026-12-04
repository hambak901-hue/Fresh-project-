-- ==============================================================================
-- HAMBAK TECH & SERVICES — Phase 8 NIN Modification Audit, Schema Parity & Tiered Turnaround Upgrade
-- Additive, Backward-Compatible, Idempotent Migration (MySQL 8.0+ / MariaDB 10.11+)
--
-- SAFETY GUARANTEES:
--   1. Preserves ALL existing customer selling_price values, wallet balances,
--      ledger entries, provider_service_mappings, historical order rows,
--      and immutable routing_snapshot JSON.
--   2. Adds customer-selectable tier pricing columns on service_manual_cost_tiers
--      and records selected processing_tier_key / processing_tier_label on
--      modification_requests without breaking legacy NULL rows.
--   3. Seeds nin_mod_dob tier selling_price ONLY where selling_price IS NULL
--      (preserving Standard 7 Days = 51000.00 and Express 24-48h = 54000.00).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Add optional tier selling_price and customer-selectability flag
-- ------------------------------------------------------------------------------
SET @col := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'service_manual_cost_tiers'
      AND COLUMN_NAME = 'selling_price'
);
SET @sql := IF(
    @col = 0,
    'ALTER TABLE service_manual_cost_tiers ADD COLUMN selling_price DECIMAL(15, 2) NULL AFTER internal_cost',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'service_manual_cost_tiers'
      AND COLUMN_NAME = 'is_customer_selectable'
);
SET @sql := IF(
    @col = 0,
    'ALTER TABLE service_manual_cost_tiers ADD COLUMN is_customer_selectable TINYINT(1) NOT NULL DEFAULT 1 AFTER is_default',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 2. Record selected processing tier key & label on modification_requests
-- ------------------------------------------------------------------------------
SET @col := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'modification_requests'
      AND COLUMN_NAME = 'processing_tier_key'
);
SET @sql := IF(
    @col = 0,
    'ALTER TABLE modification_requests ADD COLUMN processing_tier_key VARCHAR(64) NULL AFTER endpoint',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'modification_requests'
      AND COLUMN_NAME = 'processing_tier_label'
);
SET @sql := IF(
    @col = 0,
    'ALTER TABLE modification_requests ADD COLUMN processing_tier_label VARCHAR(150) NULL AFTER processing_tier_key',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 3. Idempotent customer tier pricing seed for nin_mod_dob ONLY when NULL
--    Preserves existing 51000.00 customer price for standard_7d and preserves
--    the exact N3,000 internal cost spread (48500 - 45500) -> 54000.00 express.
-- ------------------------------------------------------------------------------
UPDATE service_manual_cost_tiers
SET selling_price = 51000.00,
    is_customer_selectable = 1
WHERE service_key = 'nin_mod_dob'
  AND tier_key = 'standard_7d'
  AND selling_price IS NULL;

UPDATE service_manual_cost_tiers
SET selling_price = 54000.00,
    is_customer_selectable = 1
WHERE service_key = 'nin_mod_dob'
  AND tier_key = 'express_24_48h'
  AND selling_price IS NULL;
