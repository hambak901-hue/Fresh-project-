-- ============================================================================
-- HAMBAKTECH HACOS — PHASE N FINANCE & RECONCILIATION GOVERNANCE (ROLLBACK)
-- Drops ONLY the 3 additive Phase N tables in reverse dependency order.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_finance_audit_briefs`;
DROP TABLE IF EXISTS `hacos_finance_correction_proposals`;
DROP TABLE IF EXISTS `hacos_finance_discrepancies`;
