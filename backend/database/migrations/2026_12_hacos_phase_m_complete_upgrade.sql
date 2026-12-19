-- ============================================================================
-- HAMBAKTECH HACOS — PHASE M COMPLETE UPGRADE (ADDITIVE)
-- Adds triage intelligence metadata, honest reply delivery status tracking,
-- draft editing/retry counters, and escalation resolution workflow columns.
-- ============================================================================

SET @db_name = DATABASE();

-- hacos_cs_ticket_analyses
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='priority_recommendation')=0,
  "ALTER TABLE `hacos_cs_ticket_analyses` ADD COLUMN `priority_recommendation` VARCHAR(24) NOT NULL DEFAULT 'medium' AFTER `sla_risk`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='recommended_department')=0,
  "ALTER TABLE `hacos_cs_ticket_analyses` ADD COLUMN `recommended_department` VARCHAR(24) NOT NULL DEFAULT 'CS' AFTER `priority_recommendation`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='suggested_next_action')=0,
  "ALTER TABLE `hacos_cs_ticket_analyses` ADD COLUMN `suggested_next_action` VARCHAR(500) NULL AFTER `recommended_department`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='confidence_score')=0,
  "ALTER TABLE `hacos_cs_ticket_analyses` ADD COLUMN `confidence_score` DECIMAL(4,2) NOT NULL DEFAULT 0.70 AFTER `suggested_next_action`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_ticket_analyses' AND COLUMN_NAME='uncertainty_note')=0,
  "ALTER TABLE `hacos_cs_ticket_analyses` ADD COLUMN `uncertainty_note` VARCHAR(400) NULL AFTER `confidence_score`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_cs_reply_drafts
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_reply_drafts' AND COLUMN_NAME='delivery_status')=0,
  "ALTER TABLE `hacos_cs_reply_drafts` ADD COLUMN `delivery_status` ENUM('pending_approval','pending_dispatch','sent','dispatch_failed','rejected') NOT NULL DEFAULT 'pending_approval' AFTER `status`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_reply_drafts' AND COLUMN_NAME='delivery_error')=0,
  "ALTER TABLE `hacos_cs_reply_drafts` ADD COLUMN `delivery_error` VARCHAR(500) NULL AFTER `delivery_status`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_reply_drafts' AND COLUMN_NAME='dispatch_attempts')=0,
  "ALTER TABLE `hacos_cs_reply_drafts` ADD COLUMN `dispatch_attempts` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `delivery_error`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- hacos_cs_escalations
SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='assigned_to_user_id')=0,
  "ALTER TABLE `hacos_cs_escalations` ADD COLUMN `assigned_to_user_id` VARCHAR(36) NULL AFTER `linked_task_id`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='evidence_summary')=0,
  "ALTER TABLE `hacos_cs_escalations` ADD COLUMN `evidence_summary` TEXT NULL AFTER `reason`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='sla_due_at')=0,
  "ALTER TABLE `hacos_cs_escalations` ADD COLUMN `sla_due_at` DATETIME NULL AFTER `evidence_summary`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='resolution_notes')=0,
  "ALTER TABLE `hacos_cs_escalations` ADD COLUMN `resolution_notes` TEXT NULL AFTER `sla_due_at`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = (SELECT IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=@db_name AND TABLE_NAME='hacos_cs_escalations' AND COLUMN_NAME='resolved_by_user_id')=0,
  "ALTER TABLE `hacos_cs_escalations` ADD COLUMN `resolved_by_user_id` VARCHAR(36) NULL AFTER `escalated_by_user_id`", 'SELECT 1'));
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Backfill delivery_status accurately for any pre-existing drafts
UPDATE `hacos_cs_reply_drafts` SET `delivery_status` = 'sent' WHERE `status` = 'approved_sent' AND `delivery_status` = 'pending_approval';
UPDATE `hacos_cs_reply_drafts` SET `delivery_status` = 'rejected' WHERE `status` = 'rejected' AND `delivery_status` = 'pending_approval';
