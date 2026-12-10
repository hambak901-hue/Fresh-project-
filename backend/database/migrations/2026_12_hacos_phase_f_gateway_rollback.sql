-- ============================================================================
-- HAMBAKTECH HACOS — PHASE F AI PROVIDER GATEWAY & RUNWARE INTEGRATION (ROLLBACK)
-- ============================================================================
-- Cleanly removes Phase F gateway job & circuit-breaker tables without touching
-- Phase E core tables, providers, models, AI employees, or usage logs.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_ai_gateway_jobs`;
DROP TABLE IF EXISTS `hacos_ai_provider_circuits`;
