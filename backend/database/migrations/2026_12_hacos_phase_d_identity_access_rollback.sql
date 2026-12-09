-- ============================================================================
-- HAMBAK TECH — HACOS PHASE D IDENTITY AND ACCESS CONTROL (GUARDED ROLLBACK)
-- Target Engine: MySQL 8.0+ (InnoDB)
-- Safety: Drops ONLY Phase D identity/access tables if zero operational
--         permission history, non-bootstrap CEO appointments, role assignments,
--         or permission overrides exist.
-- ============================================================================

SET NAMES utf8mb4;

SET @pd_history_cnt = (
    SELECT IF(
        EXISTS(
            SELECT 1 FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_permission_history'
        ),
        (SELECT COUNT(*) FROM `hacos_permission_history`),
        0
    )
);

SET @pd_ceo_custom_cnt = (
    SELECT IF(
        EXISTS(
            SELECT 1 FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ceo_appointments'
        ),
        (SELECT COUNT(*) FROM `hacos_ceo_appointments` WHERE `appointment_type` != 'bootstrap_superadmin'),
        0
    )
);

SET @pd_role_assign_cnt = (
    SELECT IF(
        EXISTS(
            SELECT 1 FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_user_role_assignments'
        ),
        (SELECT COUNT(*) FROM `hacos_user_role_assignments`),
        0
    )
);

SET @pd_perm_override_cnt = (
    SELECT IF(
        EXISTS(
            SELECT 1 FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_user_permission_overrides'
        ),
        (SELECT COUNT(*) FROM `hacos_user_permission_overrides`),
        0
    )
);

DROP TEMPORARY TABLE IF EXISTS `_hacos_phase_d_rb_guard`;
CREATE TEMPORARY TABLE `_hacos_phase_d_rb_guard` (
    `ok` TINYINT NOT NULL,
    CONSTRAINT `chk_HacosPhaseD_ROLLBACK_ABORTED_operational_data_exists` CHECK (`ok` = 1)
);

INSERT INTO `_hacos_phase_d_rb_guard` (`ok`)
SELECT IF((@pd_history_cnt + @pd_ceo_custom_cnt + @pd_role_assign_cnt + @pd_perm_override_cnt) = 0, 1, 0);

DROP TEMPORARY TABLE IF EXISTS `_hacos_phase_d_rb_guard`;

DROP TABLE IF EXISTS `hacos_ai_identity_registry`;
DROP TABLE IF EXISTS `hacos_session_policies`;
DROP TABLE IF EXISTS `hacos_permission_history`;
DROP TABLE IF EXISTS `hacos_user_permission_overrides`;
DROP TABLE IF EXISTS `hacos_user_role_assignments`;
DROP TABLE IF EXISTS `hacos_ceo_appointments`;
