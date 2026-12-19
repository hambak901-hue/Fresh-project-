-- ============================================================================
-- HAMBAK TECH — HACOS COMPLETE 13-DEPARTMENT AI WORKFORCE (ROLLBACK)
-- Safely reverses additive schema columns added in complete workforce upgrade.
-- Does NOT delete MR CRIS, existing human staff, wallets, or customer data.
-- ============================================================================

SET NAMES utf8mb4;

SET @idx_rtae := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND INDEX_NAME = 'idx_hae_reports_to_ai');
SET @sql_idx := IF(@idx_rtae > 0, 'ALTER TABLE `hacos_ai_employees` DROP INDEX `idx_hae_reports_to_ai`', 'SELECT 1');
PREPARE s FROM @sql_idx; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_rd := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'operational_readiness');
SET @sql := IF(@col_rd > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `operational_readiness`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_kpi := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'measurable_kpis_json');
SET @sql := IF(@col_kpi > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `measurable_kpis_json`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_ab := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'approval_boundaries_json');
SET @sql := IF(@col_ab > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `approval_boundaries_json`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_kb := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'knowledge_domains_json');
SET @sql := IF(@col_kb > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `knowledge_domains_json`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_mods := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'assigned_modules_json');
SET @sql := IF(@col_mods > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `assigned_modules_json`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_dash := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'assigned_dashboard_label');
SET @sql := IF(@col_dash > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `assigned_dashboard_label`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_dh := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'is_department_head');
SET @sql := IF(@col_dh > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `is_department_head`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_rtl := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'reports_to_label');
SET @sql := IF(@col_rtl > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `reports_to_label`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_rtae := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'reports_to_ai_employee_id');
SET @sql := IF(@col_rtae > 0, 'ALTER TABLE `hacos_ai_employees` DROP COLUMN `reports_to_ai_employee_id`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

DELETE FROM `hacos_ai_tools` WHERE `id` = 'tool_retrieve_kb' AND `tool_key` = 'retrieve_dept_knowledge';
