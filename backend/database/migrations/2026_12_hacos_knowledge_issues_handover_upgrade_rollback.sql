-- Rollback for 2026_12_hacos_knowledge_issues_handover_upgrade.sql
-- Only drops the 3 new additive governance tables; leaves all pre-existing tables untouched.

DROP TABLE IF EXISTS `hacos_recommendations`;
DROP TABLE IF EXISTS `hacos_task_handovers`;
DROP TABLE IF EXISTS `hacos_audit_issues`;
