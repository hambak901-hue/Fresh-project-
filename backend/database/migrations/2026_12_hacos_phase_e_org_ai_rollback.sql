-- ============================================================================
-- HAMBAK TECH — HACOS PHASE E ORGANISATION & AI WORKFORCE (ROLLBACK MIGRATION)
-- Target Engine: MySQL 8.0+
-- Safety: Drops ONLY the additive Phase E tables in reverse FK dependency order.
--         Preserves ALL Phase C & Phase D tables and ALL core platform tables.
--         Only run on isolated disposable DBs or verified pre-deploy rollback.
-- ============================================================================

SET NAMES utf8mb4;

DROP TABLE IF EXISTS `hacos_ai_task_runs`;
DROP TABLE IF EXISTS `hacos_ai_usage_logs`;
DROP TABLE IF EXISTS `hacos_budgets`;
DROP TABLE IF EXISTS `hacos_approval_history`;
DROP TABLE IF EXISTS `hacos_approvals`;
DROP TABLE IF EXISTS `hacos_ai_tool_execution_logs`;
DROP TABLE IF EXISTS `hacos_ai_employee_tools`;
DROP TABLE IF EXISTS `hacos_ai_tools`;
DROP TABLE IF EXISTS `hacos_ai_employee_permissions`;
DROP TABLE IF EXISTS `hacos_ai_employees`;
DROP TABLE IF EXISTS `hacos_department_model_policies`;
DROP TABLE IF EXISTS `hacos_ai_models`;
DROP TABLE IF EXISTS `hacos_ai_providers`;
DROP TABLE IF EXISTS `hacos_employee_transfers`;
DROP TABLE IF EXISTS `hacos_human_employees`;
DROP TABLE IF EXISTS `hacos_positions`;

-- Restore Phase D feature flag phase descriptor cleanly without wiping CEO kill switch
UPDATE `system_settings`
SET `setting_value` = JSON_SET(
    JSON_REMOVE(
        `setting_value`,
        '$.subsections.ai_employees',
        '$.subsections.ai_providers',
        '$.subsections.ai_tools',
        '$.subsections.approvals',
        '$.subsections.budgets_usage'
    ),
    '$.phase', 'Phase D - Identity & Access Control',
    '$.future_phases.ai_employee_runtime', FALSE,
    '$.future_phases.ai_provider_gateway', FALSE,
    '$.future_phases.model_registry', FALSE,
    '$.future_phases.approval_workflows', FALSE
),
`updated_at` = NOW()
WHERE `setting_key` = 'hacos_feature_flags';

-- Restore original Phase C/D hacos_departments status enum if no 'disabled' rows remain
UPDATE `hacos_departments` SET `status` = 'paused' WHERE `status` = 'disabled';
ALTER TABLE `hacos_departments`
    MODIFY COLUMN `status` ENUM('active', 'paused') NOT NULL DEFAULT 'active';
