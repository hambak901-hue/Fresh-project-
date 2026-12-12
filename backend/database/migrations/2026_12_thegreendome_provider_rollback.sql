-- Rollback Migration: Remove TheGreenDome provider and mappings if needed
-- Reverts any service_catalogue rows currently pointing to 'thegreendome' safely back to '2sureverify'.

UPDATE service_catalogue
SET provider_id = '2sureverify', updated_at = NOW()
WHERE provider_id = 'thegreendome';

DELETE FROM provider_service_mappings
WHERE provider_id = 'thegreendome';

DELETE FROM providers
WHERE id = 'thegreendome';
