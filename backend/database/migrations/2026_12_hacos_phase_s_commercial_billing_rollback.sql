-- HAMBAKTECH HACOS Phase S — Billing, Usage & Commercial Management (Rollback)
-- Drops strictly additive Phase S billing tables without touching authoritative wallets, wallet_ledger, or transactions.

DROP TABLE IF EXISTS `hacos_commercial_invoice_items`;
DROP TABLE IF EXISTS `hacos_commercial_invoices`;
DROP TABLE IF EXISTS `hacos_billing_usage_records`;
DROP TABLE IF EXISTS `hacos_commercial_subscriptions`;
DROP TABLE IF EXISTS `hacos_commercial_plans`;
