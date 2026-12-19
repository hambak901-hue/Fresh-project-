-- HAMBAKTECH HACOS Phase U — Complete Security, Privacy & Compliance Hardening (Additive Upgrade)
-- MySQL 8.0+ idempotent additive migration.
-- Preserves ALL existing users, wallets, wallet_ledger, transactions, hacos_approvals, and hacos_audit_events rows.

SET @db_name = DATABASE();

-- 1. Track untrusted source channel on hacos_security_events
SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_security_events' AND COLUMN_NAME = 'source_channel') = 0,
  "ALTER TABLE `hacos_security_events` ADD COLUMN `source_channel` VARCHAR(48) NOT NULL DEFAULT 'api' AFTER `action_taken`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Add canonical payload hash & version columns to hacos_audit_events (existing rows remain untouched!)
SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_audit_events' AND COLUMN_NAME = 'payload_canonical_sha256') = 0,
  "ALTER TABLE `hacos_audit_events` ADD COLUMN `payload_canonical_sha256` CHAR(64) NULL AFTER `event_hash`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_audit_events' AND COLUMN_NAME = 'hash_version') = 0,
  "ALTER TABLE `hacos_audit_events` ADD COLUMN `hash_version` VARCHAR(16) NULL AFTER `payload_canonical_sha256`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Add evidence test execution tracking to hacos_compliance_evidence
SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_compliance_evidence' AND COLUMN_NAME = 'last_test_result_json') = 0,
  "ALTER TABLE `hacos_compliance_evidence` ADD COLUMN `last_test_result_json` JSON NULL AFTER `artifact_ref`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_compliance_evidence' AND COLUMN_NAME = 'last_tested_at') = 0,
  "ALTER TABLE `hacos_compliance_evidence` ADD COLUMN `last_tested_at` DATETIME NULL AFTER `last_test_result_json`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Add DSAR lifecycle, multi-table discovery, statutory retention holds & approval decision sync to hacos_retention_requests
SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_retention_requests' AND COLUMN_NAME = 'identity_verified_at') = 0,
  "ALTER TABLE `hacos_retention_requests` ADD COLUMN `identity_verified_at` DATETIME NULL AFTER `subject_email_masked`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_retention_requests' AND COLUMN_NAME = 'identity_verified_by') = 0,
  "ALTER TABLE `hacos_retention_requests` ADD COLUMN `identity_verified_by` VARCHAR(36) NULL AFTER `identity_verified_at`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_retention_requests' AND COLUMN_NAME = 'data_discovery_json') = 0,
  "ALTER TABLE `hacos_retention_requests` ADD COLUMN `data_discovery_json` JSON NULL AFTER `redacted_export_json`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_retention_requests' AND COLUMN_NAME = 'retention_exceptions_json') = 0,
  "ALTER TABLE `hacos_retention_requests` ADD COLUMN `retention_exceptions_json` JSON NULL AFTER `data_discovery_json`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_retention_requests' AND COLUMN_NAME = 'decided_at') = 0,
  "ALTER TABLE `hacos_retention_requests` ADD COLUMN `decided_at` DATETIME NULL AFTER `completed_by_user_id`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'hacos_retention_requests' AND COLUMN_NAME = 'decision_note') = 0,
  "ALTER TABLE `hacos_retention_requests` ADD COLUMN `decision_note` VARCHAR(500) NULL AFTER `decided_at`",
  'SELECT 1'
));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
