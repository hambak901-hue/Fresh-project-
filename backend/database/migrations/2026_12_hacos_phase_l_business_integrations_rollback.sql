-- ============================================================================
-- HAMBAKTECH HACOS — PHASE L BUSINESS INTEGRATION ADAPTERS (ROLLBACK)
-- Drops ONLY the 3 additive Phase L tables in reverse dependency order.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_business_action_proposals`;
DROP TABLE IF EXISTS `hacos_business_integration_snapshots`;
DROP TABLE IF EXISTS `hacos_business_integration_adapters`;
