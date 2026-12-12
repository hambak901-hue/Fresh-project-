-- ============================================================================
-- HAMBAKTECH HACOS — PHASE O SOFTWARE DEVELOPMENT DEPARTMENT ROLLBACK
-- Drops the 5 Phase O tables in dependency order and safely rolls back additive columns.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_dev_test_runs`;
DROP TABLE IF EXISTS `hacos_dev_change_reviews`;
DROP TABLE IF EXISTS `hacos_dev_change_requests`;
DROP TABLE IF EXISTS `hacos_dev_repositories`;
DROP TABLE IF EXISTS `hacos_dev_roles`;

SET @db := DATABASE();

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'release_tag') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `release_tag`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'reproduction_steps') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `reproduction_steps`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'defect_severity') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `defect_severity`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'acceptance_criteria_json') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `acceptance_criteria_json`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'owner_ai_employee_id') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `owner_ai_employee_id`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'owner_type') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `owner_type`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'project_task_id') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `project_task_id`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'project_id') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `project_id`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'priority') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `priority`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'department_code') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `department_code`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = 'task_category') > 0, 'ALTER TABLE `hacos_developer_tasks` DROP COLUMN `task_category`', 'SELECT 1'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
