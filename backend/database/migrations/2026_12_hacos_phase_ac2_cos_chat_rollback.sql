-- ============================================================================
-- HAMBAKTECH HACOS — PHASE AC-2 CEO–CHIEF OF STAFF CHAT UPGRADE (ROLLBACK)
-- Safely reverts Phase AC-2 schema additions.
-- ============================================================================

DROP TABLE IF EXISTS `hacos_cos_attachments`;

SET @col_cmid_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_messages' AND COLUMN_NAME = 'client_message_id'
);
SET @ddl_cmid := IF(@col_cmid_exists > 0,
  'ALTER TABLE `hacos_cos_messages`
     DROP INDEX `uq_hcm_thread_client_msg`,
     DROP COLUMN `submitted_urls_json`,
     DROP COLUMN `attachments_json`,
     DROP COLUMN `client_message_id`',
  'SELECT 1'
);
PREPARE stmt_cmid FROM @ddl_cmid;
EXECUTE stmt_cmid;
DEALLOCATE PREPARE stmt_cmid;

SET @col_priv_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_cos_threads' AND COLUMN_NAME = 'is_private'
);
SET @ddl_priv := IF(@col_priv_exists > 0,
  'ALTER TABLE `hacos_cos_threads`
     DROP INDEX `idx_hct_private_creator`,
     DROP COLUMN `is_private`',
  'SELECT 1'
);
PREPARE stmt_priv FROM @ddl_priv;
EXECUTE stmt_priv;
DEALLOCATE PREPARE stmt_priv;
