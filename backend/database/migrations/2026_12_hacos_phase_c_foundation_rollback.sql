-- ============================================================================
-- HAMBAK TECH — HACOS PHASE C FOUNDATION MODULE (ROLLBACK MIGRATION)
-- Safety: Drops ONLY Phase C additive hacos_* tables and removes ONLY the
--         hacos_feature_flags key from system_settings.
-- Guard:  Aborts automatically if real recorded HACOS audit events or custom
--         department scope assignments exist, preventing accidental erasure.
-- ============================================================================

SET NAMES utf8mb4;

-- Safety Guard 1: Abort if hacos_audit_events contains recorded rows
SET @hacos_audit_cnt = (
    SELECT IF(
        EXISTS(
            SELECT 1 FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_audit_events'
        ),
        (SELECT COUNT(*) FROM `hacos_audit_events`),
        0
    )
);

-- Safety Guard 2: Abort if custom user department scope assignments exist
SET @hacos_scope_cnt = (
    SELECT IF(
        EXISTS(
            SELECT 1 FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_user_department_scopes'
        ),
        (SELECT COUNT(*) FROM `hacos_user_department_scopes`),
        0
    )
);

DROP TEMPORARY TABLE IF EXISTS `_hacos_phase_c_rb_guard`;
CREATE TEMPORARY TABLE `_hacos_phase_c_rb_guard` (
    `ok` TINYINT NOT NULL,
    CONSTRAINT `chk_HacosPhaseC_ROLLBACK_ABORTED_operational_data_exists` CHECK (`ok` = 1)
);

INSERT INTO `_hacos_phase_c_rb_guard` (`ok`)
SELECT IF((@hacos_audit_cnt + @hacos_scope_cnt) = 0, 1, 0);

DROP TEMPORARY TABLE IF EXISTS `_hacos_phase_c_rb_guard`;

-- Safe Pre-Operational Rollback
DELETE FROM `system_settings` WHERE `setting_key` = 'hacos_feature_flags';

DROP TABLE IF EXISTS `hacos_audit_events`;
DROP TABLE IF EXISTS `hacos_user_department_scopes`;
DROP TABLE IF EXISTS `hacos_employee_roles`;
DROP TABLE IF EXISTS `hacos_departments`;
DROP TABLE IF EXISTS `hacos_country_configs`;
