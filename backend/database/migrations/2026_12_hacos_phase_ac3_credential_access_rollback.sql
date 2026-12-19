-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AC-3 CREDENTIAL ACCESS & MR CRIS (ROLLBACK)
-- Safely reverts Phase AC-3 additive tables without touching prior HACOS tables.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_credential_usage_logs`;
DROP TABLE IF EXISTS `hacos_credential_grants`;
DROP TABLE IF EXISTS `hacos_credential_access_requests`;
DROP TABLE IF EXISTS `hacos_credential_categories`;
