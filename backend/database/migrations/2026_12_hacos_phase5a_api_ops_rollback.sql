-- ============================================================================
-- HAMBAKTECH HACOS — PHASE 5A PUBLIC API, PRICING, WEBHOOKS & AI OPS (ROLLBACK)
-- ============================================================================
-- Reverts ONLY Phase 5A additive tables. Preserves all Phase Q/R tables,
-- customer balances, retail pricing, and transaction history.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_api_incident_events`;
DROP TABLE IF EXISTS `hacos_api_incidents`;
DROP TABLE IF EXISTS `hacos_developer_webhook_deliveries`;
DROP TABLE IF EXISTS `hacos_developer_webhooks`;
DROP TABLE IF EXISTS `hacos_developer_api_pricing`;
