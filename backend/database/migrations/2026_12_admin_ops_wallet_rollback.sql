-- Rollback Migration: Admin NIN & BVN Operations Wallet
-- Removes only the four isolated admin_ops_* tables. Does NOT affect any customer or provider tables.

DROP TABLE IF EXISTS `admin_ops_wallet_ledger`;
DROP TABLE IF EXISTS `admin_ops_transactions`;
DROP TABLE IF EXISTS `admin_ops_funding_requests`;
DROP TABLE IF EXISTS `admin_ops_wallets`;
