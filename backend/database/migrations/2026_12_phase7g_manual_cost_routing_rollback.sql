-- ==============================================================================
-- HAMBAK TECH & SERVICES — Manual Internal Cost Management & Initial Routing
-- Pre-Operational Guarded Rollback Migration (MySQL 8.0+ / MariaDB 10.11+)
--
-- SAFETY GUARD:
--   Aborts unconditionally BEFORE dropping any schema or reverting routing if
--   any manual cost audit logs, admin cost/routing updates, or live orders
--   with internal_manual provenance exist.
-- ==============================================================================

SET @live_hits := 0;
SET @tmp_cnt := 0;

SET @has_mcal := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'manual_cost_audit_logs');
SET @sql := IF(@has_mcal > 0, 'SELECT COUNT(*) INTO @tmp_cnt FROM manual_cost_audit_logs', 'SELECT 0 INTO @tmp_cnt');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @live_hits := @live_hits + COALESCE(@tmp_cnt, 0);

SET @has_mcuat := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'manual_cost_updated_at');
SET @sql := IF(@has_mcuat > 0, 'SELECT COUNT(*) INTO @tmp_cnt FROM service_catalogue WHERE manual_cost_updated_at IS NOT NULL', 'SELECT 0 INTO @tmp_cnt');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @live_hits := @live_hits + COALESCE(@tmp_cnt, 0);

SET @has_ruat := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'routing_updated_at');
SET @sql := IF(@has_ruat > 0, 'SELECT COUNT(*) INTO @tmp_cnt FROM service_catalogue WHERE routing_updated_at IS NOT NULL', 'SELECT 0 INTO @tmp_cnt');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @live_hits := @live_hits + COALESCE(@tmp_cnt, 0);

SET @sql := 'SELECT COUNT(*) INTO @tmp_cnt FROM modification_requests WHERE fulfilment_mode = ''internal_manual''';
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @live_hits := @live_hits + COALESCE(@tmp_cnt, 0);

SET @sql := 'SELECT COUNT(*) INTO @tmp_cnt FROM enrolment_orders WHERE fulfilment_mode = ''internal_manual''';
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @live_hits := @live_hits + COALESCE(@tmp_cnt, 0);

SET @sql := 'SELECT COUNT(*) INTO @tmp_cnt FROM verification_records WHERE fulfilment_mode = ''internal_manual''';
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @live_hits := @live_hits + COALESCE(@tmp_cnt, 0);

DROP TEMPORARY TABLE IF EXISTS _hambak_p7g_rb_guard;
CREATE TEMPORARY TABLE _hambak_p7g_rb_guard (
    ok TINYINT NOT NULL,
    CONSTRAINT Phase7G_ABORTED_operational_or_admin_data_detected CHECK (ok = 1)
) ENGINE=InnoDB;
INSERT INTO _hambak_p7g_rb_guard (ok) SELECT 0 FROM DUAL WHERE @live_hits > 0;
DROP TEMPORARY TABLE IF EXISTS _hambak_p7g_rb_guard;

-- Revert catalog routing initialized strictly by Phase 7G (none admin-edited)
SET @has_p7g_init := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'phase7g_routing_initialized_at');
SET @sql := IF(
    @has_p7g_init > 0,
    'UPDATE service_catalogue
     SET fulfilment_mode = ''provider_async'',
         provider_id = ''2sureverify'',
         internal_fulfilment_cost = 0.00
     WHERE phase7g_routing_initialized_at IS NOT NULL
       AND routing_updated_at IS NULL
       AND manual_cost_updated_at IS NULL
       AND fulfilment_mode = ''internal_manual''
       AND provider_id = ''hambak_manual''',
    'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

DELETE FROM system_settings WHERE setting_key = 'phase7g_hambak_manual_desk_initialized';

DROP TABLE IF EXISTS provider_price_audit_snapshots;
DROP TABLE IF EXISTS manual_cost_audit_logs;
DROP TABLE IF EXISTS service_manual_cost_tiers;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'phase7g_routing_initialized_at');
SET @sql := IF(@col > 0, 'ALTER TABLE service_catalogue DROP COLUMN phase7g_routing_initialized_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'manual_cost_updated_by');
SET @sql := IF(@col > 0, 'ALTER TABLE service_catalogue DROP COLUMN manual_cost_updated_by', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'manual_cost_updated_at');
SET @sql := IF(@col > 0, 'ALTER TABLE service_catalogue DROP COLUMN manual_cost_updated_at', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_catalogue' AND COLUMN_NAME = 'turnaround_unit');
SET @sql := IF(@col > 0, 'ALTER TABLE service_catalogue DROP COLUMN turnaround_unit', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
