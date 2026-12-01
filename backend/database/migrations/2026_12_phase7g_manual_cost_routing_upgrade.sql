-- ==============================================================================
-- HAMBAK TECH & SERVICES — Manual Internal Cost Management & Initial Routing
-- Additive, Backward-Compatible, Idempotent Migration (MySQL 8.0+ / MariaDB 10.11+)
--
-- SAFETY GUARANTEES:
--   1. Preserves ALL customer selling_price values, provider API keys/credentials,
--      provider_service_mappings endpoints/codes, historical order rows,
--      order routing_snapshot values, wallets, ledger entries, and accounting.
--   2. Uses dedicated migration markers (phase7g_routing_initialized_at,
--      manual_cost_updated_at, and system_settings flag) so repeated runs NEVER
--      overwrite administrator cost edits, turnaround edits, or routing decisions.
--   3. Keeps all 13 instant registry verification SKUs strictly external
--      (provider_instant, internal_manual_eligible = 0).
--   4. Routes eligible NIN/BVN modifications, enrolments, and additional services
--      initially to HAMBAK_MANUAL (internal_manual) where operationally supported.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Add confidential manual cost & turnaround unit columns to service_catalogue
-- ------------------------------------------------------------------------------
SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'turnaround_unit');
SET @sql := IF(@col = 0, 'ALTER TABLE service_catalogue ADD COLUMN turnaround_unit ENUM(''hours'', ''days'') NOT NULL DEFAULT ''hours'' AFTER sla_hours', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'manual_cost_updated_at');
SET @sql := IF(@col = 0, 'ALTER TABLE service_catalogue ADD COLUMN manual_cost_updated_at DATETIME NULL AFTER internal_fulfilment_cost', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'manual_cost_updated_by');
SET @sql := IF(@col = 0, 'ALTER TABLE service_catalogue ADD COLUMN manual_cost_updated_by VARCHAR(36) NULL AFTER manual_cost_updated_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'phase7g_routing_initialized_at');
SET @sql := IF(@col = 0, 'ALTER TABLE service_catalogue ADD COLUMN phase7g_routing_initialized_at DATETIME NULL AFTER routing_initialized_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ------------------------------------------------------------------------------
-- 2. Create service_manual_cost_tiers, manual_cost_audit_logs,
--    and provider_price_audit_snapshots tables
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_manual_cost_tiers (
    id VARCHAR(36) PRIMARY KEY,
    service_key VARCHAR(100) NOT NULL,
    tier_key VARCHAR(64) NOT NULL,
    tier_label VARCHAR(150) NOT NULL,
    internal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
    turnaround_min_value INT NOT NULL DEFAULT 24,
    turnaround_max_value INT NULL,
    turnaround_unit ENUM('hours', 'days') NOT NULL DEFAULT 'hours',
    sla_hours INT NOT NULL DEFAULT 24,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    display_order INT NOT NULL DEFAULT 1,
    updated_by VARCHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_smct_service_tier (service_key, tier_key),
    INDEX idx_smct_service_default (service_key, is_default)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS manual_cost_audit_logs (
    id VARCHAR(36) PRIMARY KEY,
    service_key VARCHAR(100) NOT NULL,
    tier_key VARCHAR(64) NULL,
    tier_label VARCHAR(150) NULL,
    action_type VARCHAR(64) NOT NULL DEFAULT 'MANUAL_COST_UPDATED',
    previous_cost DECIMAL(15, 2) NULL,
    new_cost DECIMAL(15, 2) NULL,
    previous_sla_hours INT NULL,
    new_sla_hours INT NULL,
    previous_turnaround VARCHAR(150) NULL,
    new_turnaround VARCHAR(150) NULL,
    previous_turnaround_unit VARCHAR(16) NULL,
    new_turnaround_unit VARCHAR(16) NULL,
    previous_is_default TINYINT(1) NULL,
    new_is_default TINYINT(1) NULL,
    reason TEXT NOT NULL,
    actor_user_id VARCHAR(36) NULL,
    actor_email VARCHAR(191) NULL,
    actor_name VARCHAR(191) NULL,
    actor_role VARCHAR(50) NULL,
    ip_address VARCHAR(45) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_mcal_service (service_key, created_at),
    INDEX idx_mcal_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_price_audit_snapshots (
    id VARCHAR(64) PRIMARY KEY,
    provider_id VARCHAR(64) NOT NULL,
    provider_name VARCHAR(150) NOT NULL,
    service_key VARCHAR(120) NOT NULL,
    service_name VARCHAR(191) NOT NULL,
    provider_endpoint VARCHAR(191) NULL,
    provider_cost DECIMAL(15, 2) NULL,
    currency VARCHAR(12) NOT NULL DEFAULT 'NGN',
    availability_status ENUM('AVAILABLE', 'NOT AVAILABLE', 'ERROR') NOT NULL DEFAULT 'NOT AVAILABLE',
    last_successful_check_at DATETIME NULL,
    last_checked_at DATETIME NOT NULL,
    retrieval_error TEXT NULL,
    raw_summary_json JSON NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_ppas_prov_svc (provider_id, service_key),
    INDEX idx_ppas_status (provider_id, availability_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 3. Safely enable hambak_manual internal desk ONCE (without overriding future
--    administrator toggle decisions)
-- ------------------------------------------------------------------------------
SET @hm_desk_inited := (
    SELECT COUNT(*)
    FROM system_settings
    WHERE setting_key = 'phase7g_hambak_manual_desk_initialized'
);

UPDATE providers
SET is_active = 1
WHERE id = 'hambak_manual'
  AND LOWER(COALESCE(provider_type, '')) = 'internal'
  AND @hm_desk_inited = 0;

INSERT INTO system_settings (id, setting_key, setting_value, category, description)
SELECT 'set_p7g_hm_desk_init', 'phase7g_hambak_manual_desk_initialized', NOW(), 'routing', 'One-time Phase 7G initialization marker for HAMBAK MANUAL desk activation'
FROM DUAL
WHERE NOT EXISTS (
    SELECT 1 FROM system_settings WHERE setting_key = 'phase7g_hambak_manual_desk_initialized'
);

-- ------------------------------------------------------------------------------
-- 4. Seed exact confidential HAMBAK MANUAL internal costs & SLA units
--    ONLY where manual_cost_updated_at IS NULL (preserves admin cost edits)
--    NEVER alters selling_price or wholesale_cost!
-- ------------------------------------------------------------------------------

-- 4A. Personalization (₦100, hours)
UPDATE service_catalogue
SET internal_fulfilment_cost = 100.00,
    turnaround_unit = 'hours',
    sla_hours = COALESCE(NULLIF(sla_hours, 0), 24)
WHERE service_key IN ('nin_personalization', 'nin_personalization_2')
  AND manual_cost_updated_at IS NULL;

-- 4B. NIN Name Modification (₦2,200, days)
UPDATE service_catalogue
SET internal_fulfilment_cost = 2200.00,
    turnaround_unit = 'days',
    sla_hours = 72
WHERE service_key = 'nin_mod_name'
  AND manual_cost_updated_at IS NULL;

-- 4C. NIN Phone & Address Modifications (₦2,200, turnaround configured in HOURS, not days)
UPDATE service_catalogue
SET internal_fulfilment_cost = 2200.00,
    turnaround_unit = 'hours',
    sla_hours = 48,
    estimated_turnaround = CASE
        WHEN estimated_turnaround IS NULL
          OR TRIM(estimated_turnaround) = ''
          OR estimated_turnaround LIKE '%Business Days%'
            THEN '24 – 48 Hours'
        ELSE estimated_turnaround
    END
WHERE service_key IN ('nin_mod_phone', 'nin_mod_address')
  AND manual_cost_updated_at IS NULL;

-- 4D. NIN Date of Birth Modification (Standard 7 days = ₦45,500 active tier; Express 24–48h = ₦48,500 stored in tiers)
UPDATE service_catalogue
SET internal_fulfilment_cost = 45500.00,
    turnaround_unit = 'days',
    sla_hours = 168,
    estimated_turnaround = CASE
        WHEN estimated_turnaround IS NULL OR TRIM(estimated_turnaround) = '' OR estimated_turnaround LIKE '5 – 14%'
            THEN '7 Days (Express 24 – 48 Hours available)'
        ELSE estimated_turnaround
    END
WHERE service_key = 'nin_mod_dob'
  AND manual_cost_updated_at IS NULL;

-- 4E. NPC Birth Attestation (Standard 6–7 days = ₦15,225 active tier; Express 24–48h = ₦18,225 stored in tiers)
UPDATE service_catalogue
SET internal_fulfilment_cost = 15225.00,
    turnaround_unit = 'days',
    sla_hours = 168,
    estimated_turnaround = CASE
        WHEN estimated_turnaround IS NULL OR TRIM(estimated_turnaround) = '' OR estimated_turnaround LIKE '3 – 10%'
            THEN '6 – 7 Days (Express 24 – 48 Hours available)'
        ELSE estimated_turnaround
    END
WHERE service_key = 'npc_attestation'
  AND manual_cost_updated_at IS NULL;

-- 4F. Idempotent seed of confidential SLA & cost tiers (never overwrites admin edits)
INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_pers_std', 'nin_personalization', 'standard', 'Standard Personalization', 100.00, 1, 24, 'hours', 24, 1, 1
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'nin_personalization' AND tier_key = 'standard');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_pers2_std', 'nin_personalization_2', 'standard', 'Standard Personalization V2', 100.00, 1, 24, 'hours', 24, 1, 1
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'nin_personalization_2' AND tier_key = 'standard');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_mod_name_std', 'nin_mod_name', 'standard', 'Standard Name Modification', 2200.00, 2, 3, 'days', 72, 1, 1
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'nin_mod_name' AND tier_key = 'standard');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_mod_phone_hrs', 'nin_mod_phone', 'standard_hours', 'Phone Modification (Hours Turnaround)', 2200.00, 24, 48, 'hours', 48, 1, 1
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'nin_mod_phone' AND tier_key = 'standard_hours');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_mod_addr_hrs', 'nin_mod_address', 'standard_hours', 'Address Modification (Hours Turnaround)', 2200.00, 24, 48, 'hours', 48, 1, 1
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'nin_mod_address' AND tier_key = 'standard_hours');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_mod_dob_7d', 'nin_mod_dob', 'standard_7d', 'DOB Modification — 7 Days Tier', 45500.00, 7, 7, 'days', 168, 1, 1
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'nin_mod_dob' AND tier_key = 'standard_7d');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_mod_dob_exp', 'nin_mod_dob', 'express_24_48h', 'DOB Modification — 24–48 Hours Express Tier', 48500.00, 24, 48, 'hours', 48, 0, 2
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'nin_mod_dob' AND tier_key = 'express_24_48h');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_npc_6_7d', 'npc_attestation', 'standard_6_7d', 'NPC Attestation — 6–7 Days Tier', 15225.00, 6, 7, 'days', 168, 1, 1
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'npc_attestation' AND tier_key = 'standard_6_7d');

INSERT INTO service_manual_cost_tiers
    (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
SELECT 'smct_npc_exp', 'npc_attestation', 'express_24_48h', 'NPC Attestation — 24–48 Hours Express Tier', 18225.00, 24, 48, 'hours', 48, 0, 2
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = 'npc_attestation' AND tier_key = 'express_24_48h');

-- ------------------------------------------------------------------------------
-- 5. Initial Routing to HAMBAK_MANUAL for operationally supported services ONLY
--    - Guarded STRICTLY by phase7g_routing_initialized_at IS NULL
--      AND routing_updated_at IS NULL (never overwrites administrator choices)
--    - Keeps all 13 instant registry lookup SKUs external (provider_instant)
--    - Keeps existing order rows and routing_snapshot JSON untouched
--    - Keeps existing provider credentials, endpoints, and wholesale_cost intact
-- ------------------------------------------------------------------------------

-- 5A. Instant verification lookups remain strictly external & ineligible
UPDATE service_catalogue
SET fulfilment_mode = 'provider_instant',
    internal_manual_eligible = 0,
    phase7g_routing_initialized_at = NOW()
WHERE phase7g_routing_initialized_at IS NULL
  AND routing_updated_at IS NULL
  AND service_key IN (
      'nin_v1', 'nin_v2', 'nin_v3',
      'phone_v1', 'phone_v2', 'phone_v3',
      'demo_v1', 'demo_v2', 'demo_v3',
      'vnin_verification',
      'bvn_v1', 'bvn_v2', 'bvn_v3'
  );

-- 5B. BVN Retrieval remains external async by default while permitting authorized switch
UPDATE service_catalogue
SET internal_manual_eligible = 1,
    phase7g_routing_initialized_at = NOW()
WHERE phase7g_routing_initialized_at IS NULL
  AND routing_updated_at IS NULL
  AND service_key = 'bvn_retrieval';

-- 5C. Operationally supported NIN/BVN modifications, enrolments & additional services
--     initially route to HAMBAK_MANUAL (preserving wholesale_cost & endpoint columns)
UPDATE service_catalogue
SET fulfilment_mode = 'internal_manual',
    provider_id = 'hambak_manual',
    processing_type = 'manual',
    manual_label = 'Manual Processing',
    internal_manual_eligible = 1,
    sla_hours = CASE
        WHEN sla_hours IS NOT NULL AND sla_hours > 0 THEN sla_hours
        WHEN service_key IN ('nin_personalization', 'nin_personalization_2') THEN 24
        WHEN service_key IN ('nin_mod_phone', 'nin_mod_address', 'ipe_clearance', 'nin_validation', 'modification_clearance', 'nin_delinking') THEN 48
        WHEN service_key IN ('bvn_enroll_adult', 'bvn_enroll_child') THEN 120
        ELSE 168
    END,
    turnaround_unit = CASE
        WHEN service_key IN ('nin_personalization', 'nin_personalization_2', 'nin_mod_phone', 'nin_mod_address') THEN 'hours'
        ELSE 'days'
    END,
    eligibility_notes = 'Initialized to HAMBAK_MANUAL for internal fulfilment; admin may switch between HAMBAK_MANUAL and EXTERNAL_PROVIDER with mandatory reason.',
    phase7g_routing_initialized_at = NOW()
WHERE phase7g_routing_initialized_at IS NULL
  AND routing_updated_at IS NULL
  AND service_key IN (
      'nin_mod_name', 'nin_mod_phone', 'nin_mod_address', 'nin_mod_dob',
      'nin_mod_dob_name', 'nin_mod_name_phone', 'gender_modification',
      'suspended_modification', 'bvn_generated_modification', 'child_modification',
      'nin_over_age', 'second_nin_mod_name', 'second_nin_mod_phone',
      'second_nin_mod_name_auth', 'second_nin_mod_phone_auth', 'bvn_modification',
      'bvn_enroll_adult', 'bvn_enroll_child',
      'ipe_clearance', 'nin_validation', 'modification_clearance',
      'nin_personalization', 'nin_personalization_2', 'npc_attestation', 'nin_delinking'
  );

-- Stamp catch-all initialization marker for any remaining services without changing mode
UPDATE service_catalogue
SET phase7g_routing_initialized_at = NOW()
WHERE phase7g_routing_initialized_at IS NULL;
