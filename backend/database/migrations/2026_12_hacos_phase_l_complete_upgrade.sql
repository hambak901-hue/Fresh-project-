-- ============================================================================
-- HAMBAKTECH HACOS — PHASE L / P COMPLETE UPGRADE (ADDITIVE)
-- Widens hacos_outbound_providers.health_status ENUM so providers honestly
-- distinguish healthy, sandbox, paused, configuration_missing,
-- authentication_failure, degraded, unavailable, unhealthy, and unknown.
-- ============================================================================

ALTER TABLE `hacos_outbound_providers`
    MODIFY COLUMN `health_status` ENUM(
        'unknown',
        'healthy',
        'sandbox',
        'paused',
        'configuration_missing',
        'authentication_failure',
        'degraded',
        'unavailable',
        'unhealthy'
    ) NOT NULL DEFAULT 'unknown';
