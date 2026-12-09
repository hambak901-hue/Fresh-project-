-- Rollback for Web Push tables (preserves existing announcements & notifications rows)
DROP TABLE IF EXISTS `push_delivery_logs`;
DROP TABLE IF EXISTS `push_subscriptions`;
