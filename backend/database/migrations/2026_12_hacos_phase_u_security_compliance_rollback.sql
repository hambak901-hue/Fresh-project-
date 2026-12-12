-- HAMBAKTECH HACOS Phase U — Security, Privacy & Compliance Hardening (Rollback)
-- Drops strictly additive Phase U tables without touching core users, wallets, transactions, or hacos_audit_events.

DROP TABLE IF EXISTS `hacos_retention_requests`;
DROP TABLE IF EXISTS `hacos_access_reviews`;
DROP TABLE IF EXISTS `hacos_compliance_evidence`;
DROP TABLE IF EXISTS `hacos_privacy_data_flows`;
DROP TABLE IF EXISTS `hacos_security_events`;
