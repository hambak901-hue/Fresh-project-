-- ==============================================================================
-- HAMBAK TECH & SERVICES — Financial Loss Prevention & Pricing Safeguard
-- Rollback Migration (Prompt 1)
-- Safe rollback of additive pricing safeguard tables only.
-- Does NOT touch historical transactions, telecom_orders, or existing catalogs.
-- ==============================================================================

DROP TABLE IF EXISTS pricing_exception_usage_logs;
DROP TABLE IF EXISTS pricing_subsidy_exceptions;
DROP TABLE IF EXISTS pricing_cost_verifications;
