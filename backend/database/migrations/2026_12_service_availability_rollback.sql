-- Rollback for Centralized Service Availability tables (optional; run only if reverting feature).
DROP TABLE IF EXISTS `service_availability_events`;
DROP TABLE IF EXISTS `service_availability_states`;
