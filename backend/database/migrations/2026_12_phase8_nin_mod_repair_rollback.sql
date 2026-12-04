-- ==============================================================================
-- HAMBAK TECH & SERVICES — Phase 8 NIN Modification Repair Rollback
-- Safely reverses ONLY the additive columns introduced in Phase 8 upgrade.
-- Does NOT drop tiers, costs, prices, orders, wallets, or existing data.
-- ==============================================================================

SET @col := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'modification_requests'
      AND COLUMN_NAME = 'processing_tier_label'
);
SET @sql := IF(
    @col > 0,
    'ALTER TABLE modification_requests DROP COLUMN processing_tier_label',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'modification_requests'
      AND COLUMN_NAME = 'processing_tier_key'
);
SET @sql := IF(
    @col > 0,
    'ALTER TABLE modification_requests DROP COLUMN processing_tier_key',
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
    @col > 0,
    'ALTER TABLE service_manual_cost_tiers DROP COLUMN is_customer_selectable',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'service_manual_cost_tiers'
      AND COLUMN_NAME = 'selling_price'
);
SET @sql := IF(
    @col > 0,
    'ALTER TABLE service_manual_cost_tiers DROP COLUMN selling_price',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
