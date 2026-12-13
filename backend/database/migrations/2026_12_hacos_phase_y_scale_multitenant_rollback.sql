-- HAMBAKTECH HACOS Phase Y — Scale & Multi-Tenant Readiness (Rollback)
-- Drops strictly additive Phase Y tables cleanly without touching core tables.

DROP TABLE IF EXISTS `hacos_integration_contracts`;
DROP TABLE IF EXISTS `hacos_mobile_devices`;
DROP TABLE IF EXISTS `hacos_tenant_country_pricing`;
DROP TABLE IF EXISTS `hacos_countries`;
DROP TABLE IF EXISTS `hacos_tenant_memberships`;
DROP TABLE IF EXISTS `hacos_tenants`;
