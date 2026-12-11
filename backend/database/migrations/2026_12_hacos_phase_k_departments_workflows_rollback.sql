-- ============================================================================
-- HAMBAKTECH HACOS — PHASE K DEPARTMENT WORKFLOWS & 40 CANONICAL ROLES (ROLLBACK)
-- Drops ONLY the 4 additive Phase K tables in reverse dependency order.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_department_workflow_runs`;
DROP TABLE IF EXISTS `hacos_department_workflow_steps`;
DROP TABLE IF EXISTS `hacos_department_workflows`;
DROP TABLE IF EXISTS `hacos_position_templates`;
