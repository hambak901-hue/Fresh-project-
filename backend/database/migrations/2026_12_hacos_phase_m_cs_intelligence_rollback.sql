-- ============================================================================
-- HAMBAKTECH HACOS — PHASE M CUSTOMER SERVICE INTELLIGENCE (ROLLBACK)
-- Drops ONLY the 3 additive Phase M tables in reverse dependency order.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_cs_escalations`;
DROP TABLE IF EXISTS `hacos_cs_reply_drafts`;
DROP TABLE IF EXISTS `hacos_cs_ticket_analyses`;
