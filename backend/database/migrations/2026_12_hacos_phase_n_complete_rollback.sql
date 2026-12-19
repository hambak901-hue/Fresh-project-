-- ============================================================================
-- HAMBAKTECH HACOS — PHASE N COMPLETE UPGRADE (SAFE ROLLBACK)
-- Drops only the additive reconciliation run table & columns while preserving
-- all core Phase N discrepancies, proposals, and briefs.
-- ============================================================================

SET @db_name = DATABASE();

DROP TABLE IF EXISTS `hacos_finance_recon_runs`;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_discrepancies' AND COLUMN_NAME='metadata_json')>0, "ALTER TABLE `hacos_finance_discrepancies` DROP COLUMN `metadata_json`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_discrepancies' AND COLUMN_NAME='recon_run_id')>0, "ALTER TABLE `hacos_finance_discrepancies` DROP COLUMN `recon_run_id`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_discrepancies' AND COLUMN_NAME='currency')>0, "ALTER TABLE `hacos_finance_discrepancies` DROP COLUMN `currency`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='decision_note')>0, "ALTER TABLE `hacos_finance_correction_proposals` DROP COLUMN `decision_note`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='decided_at')>0, "ALTER TABLE `hacos_finance_correction_proposals` DROP COLUMN `decided_at`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='decided_by_user_id')>0, "ALTER TABLE `hacos_finance_correction_proposals` DROP COLUMN `decided_by_user_id`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='payload_sha256')>0, "ALTER TABLE `hacos_finance_correction_proposals` DROP COLUMN `payload_sha256`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_correction_proposals' AND COLUMN_NAME='currency')>0, "ALTER TABLE `hacos_finance_correction_proposals` DROP COLUMN `currency`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='total_wallet_balance_ngn')>0, "ALTER TABLE `hacos_finance_audit_briefs` DROP COLUMN `total_wallet_balance_ngn`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='customer_wallet_liability_ngn')>0, "ALTER TABLE `hacos_finance_audit_briefs` DROP COLUMN `customer_wallet_liability_ngn`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='brief_sha256')>0, "ALTER TABLE `hacos_finance_audit_briefs` DROP COLUMN `brief_sha256`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='recon_run_id')>0, "ALTER TABLE `hacos_finance_audit_briefs` DROP COLUMN `recon_run_id`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_finance_audit_briefs' AND COLUMN_NAME='currency')>0, "ALTER TABLE `hacos_finance_audit_briefs` DROP COLUMN `currency`", 'SELECT 1')); PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
