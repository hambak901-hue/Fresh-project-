-- ============================================================================
-- HAMBAK TECH — HACOS COMPLETE 13-DEPARTMENT AI WORKFORCE (UPGRADE)
-- Strictly additive & idempotent for MySQL 8.0+ (InnoDB, utf8mb4_unicode_ci)
-- Preserves all existing human staff, accounts, wallets, KYC, orders,
-- departments, positions, permissions, approvals, logs, and MR CRIS (AIDEV).
-- ============================================================================

SET NAMES utf8mb4;

-- 1. Ensure Design & Media (DES) department exists alongside the 12 core departments (total 13)
INSERT IGNORE INTO `hacos_departments`
(`id`, `tenant_id`, `country_code`, `dept_code`, `name`, `mission`, `reporting_line`, `is_independent_oversight`, `display_order`, `status`)
VALUES
('dept_des', 'hambak_ng', 'NG', 'DES', 'Design & Media', 'Owns visual brand consistency, printing layouts, UI/UX design systems, media assets, and brand quality checks.', 'Chief of Staff -> CEO', 0, 13, 'active');

-- 2. Additively extend hacos_ai_employees with reporting hierarchy, module bindings,
--    knowledge domains, approval boundaries, measurable KPIs, and honest readiness state.
SET @col_rtae := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'reports_to_ai_employee_id');
SET @sql_rtae := IF(@col_rtae = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `reports_to_ai_employee_id` VARCHAR(36) NULL AFTER `supervisor_user_id`', 'SELECT 1');
PREPARE s FROM @sql_rtae; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_rtl := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'reports_to_label');
SET @sql_rtl := IF(@col_rtl = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `reports_to_label` VARCHAR(160) NULL AFTER `reports_to_ai_employee_id`', 'SELECT 1');
PREPARE s FROM @sql_rtl; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_dh := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'is_department_head');
SET @sql_dh := IF(@col_dh = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `is_department_head` TINYINT(1) NOT NULL DEFAULT 0 AFTER `reports_to_label`', 'SELECT 1');
PREPARE s FROM @sql_dh; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_dash := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'assigned_dashboard_label');
SET @sql_dash := IF(@col_dash = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `assigned_dashboard_label` VARCHAR(180) NULL AFTER `is_department_head`', 'SELECT 1');
PREPARE s FROM @sql_dash; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_mods := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'assigned_modules_json');
SET @sql_mods := IF(@col_mods = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `assigned_modules_json` JSON NULL AFTER `assigned_dashboard_label`', 'SELECT 1');
PREPARE s FROM @sql_mods; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_kb := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'knowledge_domains_json');
SET @sql_kb := IF(@col_kb = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `knowledge_domains_json` JSON NULL AFTER `assigned_modules_json`', 'SELECT 1');
PREPARE s FROM @sql_kb; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_ab := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'approval_boundaries_json');
SET @sql_ab := IF(@col_ab = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `approval_boundaries_json` JSON NULL AFTER `knowledge_domains_json`', 'SELECT 1');
PREPARE s FROM @sql_ab; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_kpi := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'measurable_kpis_json');
SET @sql_kpi := IF(@col_kpi = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `measurable_kpis_json` JSON NULL AFTER `approval_boundaries_json`', 'SELECT 1');
PREPARE s FROM @sql_kpi; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_rd := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = 'operational_readiness');
SET @sql_rd := IF(@col_rd = 0, 'ALTER TABLE `hacos_ai_employees` ADD COLUMN `operational_readiness` VARCHAR(48) NOT NULL DEFAULT ''profile_configured'' AFTER `measurable_kpis_json`', 'SELECT 1');
PREPARE s FROM @sql_rd; EXECUTE s; DEALLOCATE PREPARE s;

-- 3. Safe read-only department knowledge retrieval tool (available to all 13 departments under least privilege)
INSERT IGNORE INTO `hacos_ai_tools`
(`id`, `tool_key`, `display_name`, `category`, `description`, `required_permission_key`, `permitted_departments_json`, `risk_classification`, `requires_human_approval`, `approval_tier`, `rate_limit_per_hour`, `timeout_sec`, `is_hard_blocked`, `availability_status`, `status`)
VALUES
('tool_retrieve_kb', 'retrieve_dept_knowledge', 'Department Knowledge Lookup', 'knowledge', 'Read-only retrieval of published departmental SOPs, playbooks, and authorized internal documentation.', 'hacos.data.read', JSON_ARRAY('EXEC','FIN','OPS','CS','TECH','DEV','MKT','SALES','HR','COMP','ACAD','API','DES'), 'low', 0, 1, 180, 15, 0, 'available', 'active');

-- 4. Ensure DES is allowed on read_department_kpis & draft_executive_briefing where appropriate
UPDATE `hacos_ai_tools`
SET `permitted_departments_json` = JSON_ARRAY('EXEC','FIN','OPS','CS','TECH','DEV','MKT','SALES','HR','COMP','ACAD','API','DES')
WHERE `tool_key` = 'read_department_kpis'
  AND NOT JSON_CONTAINS(`permitted_departments_json`, JSON_QUOTE('DES'));

UPDATE `hacos_ai_tools`
SET `permitted_departments_json` = JSON_ARRAY('EXEC','FIN','OPS','CS','TECH','DEV','MKT','SALES','HR','COMP','ACAD','API','DES')
WHERE `tool_key` = 'draft_executive_briefing'
  AND NOT JSON_CONTAINS(`permitted_departments_json`, JSON_QUOTE('DES'));

UPDATE `hacos_ai_tools`
SET `permitted_departments_json` = JSON_ARRAY('CS','OPS','ACAD','EXEC')
WHERE `tool_key` = 'triage_support_ticket'
  AND NOT JSON_CONTAINS(`permitted_departments_json`, JSON_QUOTE('ACAD'));

UPDATE `hacos_ai_tools`
SET `permitted_departments_json` = JSON_ARRAY('API','OPS','TECH','DEV','EXEC')
WHERE `tool_key` = 'check_provider_health'
  AND NOT JSON_CONTAINS(`permitted_departments_json`, JSON_QUOTE('DEV'));

-- 5. Add index on reports_to_ai_employee_id for fast org-chart traversal
SET @idx_rtae := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND INDEX_NAME = 'idx_hae_reports_to_ai');
SET @sql_idx := IF(@idx_rtae = 0, 'ALTER TABLE `hacos_ai_employees` ADD KEY `idx_hae_reports_to_ai` (`reports_to_ai_employee_id`)', 'SELECT 1');
PREPARE s FROM @sql_idx; EXECUTE s; DEALLOCATE PREPARE s;
