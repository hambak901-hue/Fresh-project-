-- ============================================================================
-- HAMBAKTECH HACOS — PHASE M COMPLETE UPGRADE (SAFE ROLLBACK)
-- Idempotently drops only the additive columns introduced by the Phase M
-- complete upgrade while preserving all existing tables and records.
-- ============================================================================

SET @db_name = DATABASE();

-- hacos_cs_ticket_analyses
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='uncertainty_note')>0,
  "ALTER TABLE `hacos_cs_ticket_analyses` DROP COLUMN `uncertainty_note`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='confidence_score')>0,
  "ALTER TABLE `hacos_cs_ticket_analyses` DROP COLUMN `confidence_score`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='suggested_next_action')>0,
  "ALTER TABLE `hacos_cs_ticket_analyses` DROP COLUMN `suggested_next_action`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='recommended_department')>0,
  "ALTER TABLE `hacos_cs_ticket_analyses` DROP COLUMN `recommended_department`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='priority_recommendation')>0,
  "ALTER TABLE `hacos_cs_ticket_analyses` DROP COLUMN `priority_recommendation`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_cs_reply_drafts
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_reply_drafts' AND COLUMN_NAME='dispatch_attempts')>0,
  "ALTER TABLE `hacos_cs_reply_drafts` DROP COLUMN `dispatch_attempts`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_reply_drafts' AND COLUMN_NAME='delivery_error')>0,
  "ALTER TABLE `hacos_cs_reply_drafts` DROP COLUMN `delivery_error`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_reply_drafts' AND COLUMN_NAME='delivery_status')>0,
  "ALTER TABLE `hacos_cs_reply_drafts` DROP COLUMN `delivery_status`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_cs_escalations
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='resolved_by_user_id')>0,
  "ALTER TABLE `hacos_cs_escalations` DROP COLUMN `resolved_by_user_id`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='resolution_notes')>0,
  "ALTER TABLE `hacos_cs_escalations` DROP COLUMN `resolution_notes`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='sla_due_at')>0,
  "ALTER TABLE `hacos_cs_escalations` DROP COLUMN `sla_due_at`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='evidence_summary')>0,
  "ALTER TABLE `hacos_cs_escalations` DROP COLUMN `evidence_summary`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='assigned_to_user_id')>0,
  "ALTER TABLE `hacos_cs_escalations` DROP COLUMN `assigned_to_user_id`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
