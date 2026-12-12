-- ============================================================================
-- HACOS Phase P — Outbound Provider Integrations Platform (Rollback)
-- Drops strictly additive Phase P tables in reverse dependency order.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_outbound_provider_proposals`;
DROP TABLE IF EXISTS `hacos_outbound_provider_logs`;
DROP TABLE IF EXISTS `hacos_service_provider_routes`;
DROP TABLE IF EXISTS `hacos_outbound_providers`;
