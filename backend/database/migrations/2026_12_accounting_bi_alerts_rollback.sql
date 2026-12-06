-- ==============================================================================
-- HAMBAK TECH & SERVICES — Business Intelligence & Financial Alerts Rollback
-- Drops ONLY the two additive BI/alerts tables. All accounting data untouched.
-- ==============================================================================

DROP TABLE IF EXISTS accounting_periodic_report_logs;
DROP TABLE IF EXISTS financial_alerts;
