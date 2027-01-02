-- ============================================================================
-- HAMBAK TECH & SERVICES — Core Service & Pricing Centre Remediation ROLLBACK
-- Date: 2027-01-02
-- Mode: Safe rollback only. Never touches existing configured prices,
--       historical orders, wallets, customers, or pre-existing provider rows.
-- ============================================================================

-- 1. Remove hop_thegreendome ONLY if it is still disabled/sandbox and unreferenced in logs/routes
DELETE FROM hacos_outbound_providers
WHERE id = 'hop_thegreendome'
  AND provider_key = 'thegreendome'
  AND availability_status = 'disabled'
  AND environment_assignment = 'sandbox'
  AND NOT EXISTS (
    SELECT 1 FROM hacos_service_provider_routes WHERE LOWER(provider_key) = 'thegreendome'
  )
  AND NOT EXISTS (
    SELECT 1 FROM hacos_outbound_provider_logs WHERE LOWER(provider_key) = 'thegreendome'
  );

-- 2. Schema columns on electricity_discos:
--    api_discount, max_amount, fee_type, convenience_fee, and discount_percent
--    already existed in production (TelecomController::ensureDataSchema). DO NOT DROP THEM.
--    Only `state` was optionally added by the 2027-01-02 migration; keep it in place unless
--    a pre-migration schema backup confirmed it did not exist and no row has a populated value:
--
--    -- Verify before any manual drop:
--    -- SELECT COUNT(*) FROM electricity_discos WHERE state IS NOT NULL AND state <> '';
--    -- ALTER TABLE electricity_discos DROP COLUMN state;
