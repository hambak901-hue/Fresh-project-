-- ============================================================================
-- HAMBAKTECH HACOS — PHASE G AI MODEL MANAGEMENT, ROUTING & BUDGET ALERTS (ROLLBACK)
-- ============================================================================
-- Safely removes Phase G tables and Phase G columns only.
-- Preserves Phase C, D, E, and F core tables and historical logs.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_budget_alerts`;
DROP TABLE IF EXISTS `hacos_ai_routing_rules`;

ALTER TABLE `hacos_ai_employees`
    DROP COLUMN IF EXISTS `monthly_request_limit`,
    DROP COLUMN IF EXISTS `daily_request_limit`;

ALTER TABLE `hacos_ai_models`
    DROP COLUMN IF EXISTS `total_failures`,
    DROP COLUMN IF EXISTS `total_requests`,
    DROP COLUMN IF EXISTS `avg_latency_ms`,
    DROP COLUMN IF EXISTS `consecutive_failures`,
    DROP COLUMN IF EXISTS `last_health_message`,
    DROP COLUMN IF EXISTS `last_health_check_at`,
    DROP COLUMN IF EXISTS `health_status`,
    DROP COLUMN IF EXISTS `pricing_notes`,
    DROP COLUMN IF EXISTS `monthly_request_limit`,
    DROP COLUMN IF EXISTS `daily_request_limit`,
    DROP COLUMN IF EXISTS `tpm_limit`,
    DROP COLUMN IF EXISTS `rpm_limit`,
    DROP COLUMN IF EXISTS `output_modalities_json`,
    DROP COLUMN IF EXISTS `input_modalities_json`;
