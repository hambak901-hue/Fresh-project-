-- ============================================================================
-- HAMBAKTECH HACOS — PHASE L / P COMPLETE UPGRADE (SAFE ROLLBACK)
-- Maps extended health_status values back to the original 4-state ENUM before
-- narrowing the column so strict-mode MySQL rollback never truncates rows.
-- ============================================================================

UPDATE `hacos_outbound_providers`
SET `health_status` = 'unknown'
WHERE `health_status` IN ('sandbox', 'paused', 'configuration_missing');

UPDATE `hacos_outbound_providers`
SET `health_status` = 'unhealthy'
WHERE `health_status` IN ('authentication_failure', 'unavailable');

ALTER TABLE `hacos_outbound_providers`
    MODIFY COLUMN `health_status` ENUM(
        'unknown',
        'healthy',
        'degraded',
        'unhealthy'
    ) NOT NULL DEFAULT 'unknown';
