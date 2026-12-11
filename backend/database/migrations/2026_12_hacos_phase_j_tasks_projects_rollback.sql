-- ============================================================================
-- HAMBAKTECH HACOS — PHASE J TASK & PROJECT EXECUTION ENGINE (ROLLBACK)
-- Drops ONLY the 6 additive Phase J tables in reverse dependency order.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_task_execution_runs`;
DROP TABLE IF EXISTS `hacos_task_attachments`;
DROP TABLE IF EXISTS `hacos_task_comments`;
DROP TABLE IF EXISTS `hacos_task_dependencies`;
DROP TABLE IF EXISTS `hacos_project_tasks`;
DROP TABLE IF EXISTS `hacos_projects`;
