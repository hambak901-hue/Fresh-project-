-- ============================================================================
-- HAMBAKTECH HACOS — PHASE Q INBOUND PUBLIC API GATEWAY (ROLLBACK)
-- ============================================================================
-- Safely drops Phase Q additive tables while preserving existing Phase F/G
-- commercial accounts, keys, and financial ledger data.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_public_api_abuse_counters`;
DROP TABLE IF EXISTS `hacos_public_api_requests`;
DROP TABLE IF EXISTS `hacos_public_api_endpoints`;
DROP TABLE IF EXISTS `hacos_public_api_apps`;
