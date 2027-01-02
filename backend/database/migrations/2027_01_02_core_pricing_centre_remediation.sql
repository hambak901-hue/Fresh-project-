-- ============================================================================
-- HAMBAK TECH & SERVICES — Core Service & Pricing Centre Upgrade Remediation
-- Date: 2027-01-02
-- Mode: Strictly additive & idempotent. NO secrets, NO price changes,
--       NO service activations, NO customer/wallet/order mutations, NO deletes.
-- ============================================================================

-- 1. Safely ensure electricity_discos metadata/pricing columns exist
--    (removes need for runtime SHOW COLUMNS / ALTER TABLE DDL in AdminController::saveElectricityDisco)
SET @db := DATABASE();

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'state'),
    'SELECT "electricity_discos.state already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN state VARCHAR(150) NULL AFTER code'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'api_discount'),
    'SELECT "electricity_discos.api_discount already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN api_discount DECIMAL(8,2) NOT NULL DEFAULT 0.00 AFTER code'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'convenience_fee'),
    'SELECT "electricity_discos.convenience_fee already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN convenience_fee DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER minimum_amount'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'discount_percent'),
    'SELECT "electricity_discos.discount_percent already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN discount_percent DECIMAL(6,2) NOT NULL DEFAULT 0.00 AFTER api_discount'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'fee_type'),
    'SELECT "electricity_discos.fee_type already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN fee_type VARCHAR(20) NOT NULL DEFAULT "flat" AFTER convenience_fee'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'max_amount'),
    'SELECT "electricity_discos.max_amount already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN max_amount DECIMAL(12,2) NULL AFTER minimum_amount'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Register TheGreenDome in hacos_outbound_providers (additive, linked to core provider row, no secrets)
INSERT INTO hacos_outbound_providers (
  id, code, display_name, category, linked_core_provider_id,
  base_url, is_enabled, priority, notes, created_at, updated_at
)
SELECT
  'hop_thegreendome',
  'thegreendome',
  'TheGreenDome',
  'identity_verification',
  'thegreendome',
  p.base_url,
  0,
  20,
  'Added via 2027-01-02 remediation; kept disabled for HACOS outbound routing until explicitly approved.',
  NOW(),
  NOW()
FROM providers p
WHERE p.id = 'thegreendome'
  AND EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_outbound_providers'
  )
  AND NOT EXISTS (
    SELECT 1 FROM hacos_outbound_providers h
    WHERE LOWER(h.code) = 'thegreendome' OR LOWER(h.linked_core_provider_id) = 'thegreendome'
  )
LIMIT 1;

-- ============================================================================
-- Non-destructive post-migration verification queries (run manually as read-only)
-- ============================================================================
-- SELECT id, code, linked_core_provider_id, is_enabled FROM hacos_outbound_providers WHERE LOWER(code) = 'thegreendome';
-- SELECT id, route_code, is_primary, provider_id FROM hacos_provider_routes WHERE route_code = 'RTE-AIRTIME-VTPASS';
-- SELECT id, college_code, name FROM neco_unity_colleges WHERE college_code LIKE 'STG_P3_%';
-- SELECT id, centre_code, name FROM neco_exam_centres WHERE centre_code LIKE 'STG_P3_%';
-- SELECT id, network, category, is_active FROM telecom_plans WHERE UPPER(category) LIKE '%COPERATE%' OR category LIKE '%DAYS( %';
-- SELECT id, name, base_url, is_active FROM providers WHERE id = 'flutterwave';
-- SELECT id, service_key, selling_price, wholesale_cost, is_active FROM service_catalogue WHERE selling_price IS NULL OR selling_price <= 0 OR selling_price < wholesale_cost;
-- SELECT id, title, price, status FROM academy_courses WHERE price IS NULL ORDER BY id;
