-- ============================================================================
-- HAMBAKTECH HACOS — PHASE N COMPLETE UPGRADE (ADDITIVE)
-- Adds persistent reconciliation scan ledger (hacos_finance_recon_runs),
-- country/currency tags, SHA-256 hashes on proposals & briefs, and decision
-- sync metadata. Zero destructive changes; preserves all existing records.
-- ============================================================================

SET @db_name = DATABASE();

CREATE TABLE IF NOT EXISTS `hacos_finance_recon_runs` (
    `id` VARCHAR(36) NOT NULL,
    `run_code` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `currency` CHAR(3) NOT NULL DEFAULT 'NGN',
    `non_destructive` TINYINT(1) NOT NULL DEFAULT 1,
    `accounts_scanned` INT NOT NULL DEFAULT 0,
    `discrepancy_count` INT NOT NULL DEFAULT 0,
    `new_discrepancy_count` INT NOT NULL DEFAULT 0,
    `updated_discrepancy_count` INT NOT NULL DEFAULT 0,
    `customer_wallet_liability_ngn` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    `total_wallet_balance_ngn` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    `integrity_passed_count` INT NOT NULL DEFAULT 0,
    `integrity_total_count` INT NOT NULL DEFAULT 0,
    `suite_overview_json` JSON NULL,
    `run_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hfrr_code` (`run_code`),
    KEY `idx_hfrr_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- hacos_finance_discrepancies
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_discrepancies' AND COLUMN_NAME='currency')=0,
  "ALTER TABLE `hacos_finance_discrepancies` ADD COLUMN `currency` CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_discrepancies' AND COLUMN_NAME='recon_run_id')=0,
  "ALTER TABLE `hacos_finance_discrepancies` ADD COLUMN `recon_run_id` VARCHAR(36) NULL AFTER `currency`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_discrepancies' AND COLUMN_NAME='metadata_json')=0,
  "ALTER TABLE `hacos_finance_discrepancies` ADD COLUMN `metadata_json` JSON NULL AFTER `reference_entity`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_finance_correction_proposals
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='currency')=0,
  "ALTER TABLE `hacos_finance_correction_proposals` ADD COLUMN `currency` CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='payload_sha256')=0,
  "ALTER TABLE `hacos_finance_correction_proposals` ADD COLUMN `payload_sha256` CHAR(64) NULL AFTER `payload_snapshot_json`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='decided_by_user_id')=0,
  "ALTER TABLE `hacos_finance_correction_proposals` ADD COLUMN `decided_by_user_id` VARCHAR(36) NULL AFTER `proposed_by_user_id`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='decided_at')=0,
  "ALTER TABLE `hacos_finance_correction_proposals` ADD COLUMN `decided_at` DATETIME NULL AFTER `decided_by_user_id`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='decision_note')=0,
  "ALTER TABLE `hacos_finance_correction_proposals` ADD COLUMN `decision_note` VARCHAR(500) NULL AFTER `decided_at`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_finance_audit_briefs
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='currency')=0,
  "ALTER TABLE `hacos_finance_audit_briefs` ADD COLUMN `currency` CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='recon_run_id')=0,
  "ALTER TABLE `hacos_finance_audit_briefs` ADD COLUMN `recon_run_id` VARCHAR(36) NULL AFTER `currency`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='brief_sha256')=0,
  "ALTER TABLE `hacos_finance_audit_briefs` ADD COLUMN `brief_sha256` CHAR(64) NULL AFTER `metrics_snapshot_json`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='customer_wallet_liability_ngn')=0,
  "ALTER TABLE `hacos_finance_audit_briefs` ADD COLUMN `customer_wallet_liability_ngn` DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `discrepancy_count`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='total_wallet_balance_ngn')=0,
  "ALTER TABLE `hacos_finance_audit_briefs` ADD COLUMN `total_wallet_balance_ngn` DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `customer_wallet_liability_ngn`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
