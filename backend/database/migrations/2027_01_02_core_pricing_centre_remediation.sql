-- ============================================================================
-- HAMBAK TECH & SERVICES — Core Service & Pricing Centre Upgrade Remediation
-- Date: 2027-01-02 (Re-audited against live qfqzpeqx_hambak schema snapshot)
-- Target: MySQL 8.0+ / MariaDB 10.6+
-- Mode: Strictly additive & idempotent. NO secrets, NO price changes,
--       NO service activations, NO customer/wallet/order mutations, NO deletes.
-- ============================================================================

SET @db := DATABASE();

-- 1. Safely ensure electricity_discos pricing/metadata columns exist
--    Defaults aligned with backend/controllers/TelecomController.php (lines 294-303)
--    and live qfqzpeqx_hambak Appendix F.3 snapshot.
--    Removes any need for runtime ALTER TABLE DDL in AdminController::saveElectricityDisco.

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
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'max_amount'),
    'SELECT "electricity_discos.max_amount already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN max_amount DECIMAL(15,2) NOT NULL DEFAULT 500000.00 AFTER minimum_amount'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'fee_type'),
    'SELECT "electricity_discos.fee_type already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN fee_type VARCHAR(30) NOT NULL DEFAULT "fixed_fee" AFTER max_amount'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'convenience_fee'),
    'SELECT "electricity_discos.convenience_fee already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN convenience_fee DECIMAL(15,2) NOT NULL DEFAULT 100.00 AFTER fee_type'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'electricity_discos' AND COLUMN_NAME = 'discount_percent'),
    'SELECT "electricity_discos.discount_percent already exists"',
    'ALTER TABLE electricity_discos ADD COLUMN discount_percent DECIMAL(8,2) NOT NULL DEFAULT 0.00 AFTER convenience_fee'
  )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Register TheGreenDome in hacos_outbound_providers using the exact live schema
--    (2026_12_hacos_phase_p_outbound_providers_upgrade.sql).
--    Kept availability_status='disabled', environment_assignment='sandbox', NO credentials.
INSERT INTO hacos_outbound_providers (
  id,
  provider_key,
  display_name,
  category,
  service_description,
  adapter_class,
  base_url,
  auth_method,
  auth_header_name,
  api_version,
  supported_operations_json,
  supported_countries_json,
  capabilities_json,
  timeout_ms,
  retry_max,
  retry_backoff_ms,
  rate_limit_rpm,
  health_status,
  availability_status,
  environment_assignment,
  pricing_metadata_json,
  docs_ref,
  operational_limits_json,
  linked_core_provider_id,
  department_code,
  created_at,
  updated_at
)
SELECT
  'hop_thegreendome',
  'thegreendome',
  'TheGreenDome Gateway',
  'identity',
  'Identity validation, IPE clearance, and personalisation gateway linked to core providers.id=thegreendome (added disabled/sandbox pending explicit approval).',
  'TheGreenDomeAdapter',
  p.base_url,
  'header_key',
  'Authorization',
  'v1',
  JSON_ARRAY('ipe_clearance', 'nin_validation', 'nin_personalization', 'nin_express_personalization'),
  JSON_ARRAY('NG'),
  JSON_OBJECT('supports_async_polling', true, 'linked_from_core_providers', true),
  90000,
  1,
  500,
  60,
  'unknown',
  'disabled',
  'sandbox',
  JSON_OBJECT('unit', 'per_request', 'source', 'existing_thegreendome_tariffs', 'currency', 'NGN'),
  NULL,
  JSON_OBJECT('require_approval_for_production', true, 'pii_redaction_required', true),
  'thegreendome',
  'COMP',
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
    WHERE LOWER(h.provider_key) = 'thegreendome'
       OR LOWER(COALESCE(h.linked_core_provider_id, '')) = 'thegreendome'
  )
LIMIT 1;

-- ============================================================================
-- Non-destructive post-migration verification queries (read-only)
-- ============================================================================
-- SELECT id, provider_key, linked_core_provider_id, availability_status, environment_assignment
--   FROM hacos_outbound_providers WHERE LOWER(provider_key) = 'thegreendome';
-- SELECT id, route_code, business_service_key, provider_key, is_primary, is_enabled
--   FROM hacos_service_provider_routes WHERE route_code = 'RTE-AIRTIME-VTPASS';
-- SELECT id, college_code, name, is_active FROM neco_unity_colleges WHERE college_code LIKE 'STG_P3_%';
-- SELECT id, centre_code, centre_name, is_active FROM neco_exam_centres WHERE centre_code LIKE 'STG_P3_%';
-- SELECT id, network, category, is_active FROM telecom_plans WHERE UPPER(category) LIKE '%COPERATE%' OR category LIKE '%DAYS( %';
-- SELECT id, name, base_url, is_active FROM providers WHERE id = 'flutterwave';
-- SELECT id, service_key, selling_price, wholesale_cost, internal_fulfilment_cost, is_active
--   FROM service_catalogue WHERE selling_price IS NULL OR selling_price <= 0 OR selling_price < wholesale_cost;
-- SELECT id, title, price, status FROM academy_courses WHERE price IS NULL ORDER BY id;
