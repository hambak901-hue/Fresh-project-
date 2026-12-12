-- HAMBAKTECH HACOS Phase T — Reporting, Schedules & Automation (Rollback)
-- Drops strictly additive Phase T reporting & automation tables without touching core tables.

DROP TABLE IF EXISTS `hacos_job_dead_letters`;
DROP TABLE IF EXISTS `hacos_automation_runs`;
DROP TABLE IF EXISTS `hacos_automation_workflows`;
DROP TABLE IF EXISTS `hacos_automation_schedules`;
DROP TABLE IF EXISTS `hacos_reports`;
DROP TABLE IF EXISTS `hacos_report_definitions`;
