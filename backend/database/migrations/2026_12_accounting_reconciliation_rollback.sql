-- ==============================================================================
-- HAMBAK TECH & SERVICES — Accounting Repair & Historical Reconciliation
-- Rollback Migration (Prompt 2)
-- Drops ONLY the two additive controlled-adjustment tables.
-- Historical transactions, accounting_entries, wallets, and wallet_ledger untouched.
-- ==============================================================================

DROP TABLE IF EXISTS accounting_adjustment_audit_logs;
DROP TABLE IF EXISTS accounting_adjustments;
