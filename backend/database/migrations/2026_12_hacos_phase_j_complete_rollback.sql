-- ============================================================================
-- HAMBAKTECH HACOS — PHASE J COMPLETE TASKS & PROJECTS ROLLBACK
-- Non-destructive rollback note: drop only newly added optional tables/columns
-- ONLY when reverting prior to storing live project milestone/dependency data.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_project_dependencies`;
DROP TABLE IF EXISTS `hacos_project_milestones`;
