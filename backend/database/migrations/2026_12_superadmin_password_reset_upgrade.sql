-- ==============================================================================
-- HAMBAK TECH & SERVICES — SUPER ADMIN PASSWORD RESET & MANDATORY ROTATION
-- Additive, non-destructive MySQL 8+ / MariaDB idempotent upgrade migration.
--
-- Scope:
-- 1. Extend `users` with additive password-reset governance tracking columns:
--    - must_change_password (TINYINT(1) NOT NULL DEFAULT 0)
--    - password_reset_required_at (DATETIME NULL)
--    - password_reset_by (VARCHAR(36) NULL)
--    - password_last_changed_at (DATETIME NULL)
-- 2. Extend `password_resets` with additive audit attribution columns:
--    - initiated_by_user_id (VARCHAR(36) NULL)
--    - reset_mode (VARCHAR(32) NULL)
--
-- Preserves all existing customer records, wallets, transactions, KYC, and orders.
-- ==============================================================================

SET @db_name = DATABASE();

-- 1. users.must_change_password
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'users' AND COLUMN_NAME = 'must_change_password'),
        'SELECT 1',
        'ALTER TABLE users ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. users.password_reset_required_at
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'users' AND COLUMN_NAME = 'password_reset_required_at'),
        'SELECT 1',
        'ALTER TABLE users ADD COLUMN password_reset_required_at DATETIME NULL'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. users.password_reset_by
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'users' AND COLUMN_NAME = 'password_reset_by'),
        'SELECT 1',
        'ALTER TABLE users ADD COLUMN password_reset_by VARCHAR(36) NULL'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. users.password_last_changed_at
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'users' AND COLUMN_NAME = 'password_last_changed_at'),
        'SELECT 1',
        'ALTER TABLE users ADD COLUMN password_last_changed_at DATETIME NULL'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. password_resets.initiated_by_user_id
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'password_resets' AND COLUMN_NAME = 'initiated_by_user_id'),
        'SELECT 1',
        'ALTER TABLE password_resets ADD COLUMN initiated_by_user_id VARCHAR(36) NULL AFTER delivery_channel'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6. password_resets.reset_mode
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'password_resets' AND COLUMN_NAME = 'reset_mode'),
        'SELECT 1',
        'ALTER TABLE password_resets ADD COLUMN reset_mode VARCHAR(32) NULL AFTER initiated_by_user_id'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
