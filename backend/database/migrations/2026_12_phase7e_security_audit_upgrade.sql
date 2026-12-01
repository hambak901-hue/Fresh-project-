-- ==============================================================================
-- HAMBAK TECH & SERVICES — PHASE 7E SECURITY HARDENING & AUDIT TRAIL UPGRADE
-- Idempotent MySQL 8+ / MariaDB safe migration script.
--
-- Scope:
-- 1. Extend append-only audit_logs with actor_role, entity_type, entity_id,
--    outcome, and request_reference plus supporting lookup indexes.
-- 2. Create webhook_deliveries table for replay/delivery deduplication across
--    telecom/payment webhook handlers before mutating wallet or order state.
-- 3. Non-destructive historical remediation of telecom_orders.metadata to remove
--    leaked raw provider payloads/secrets/headers/tokens while preserving all
--    financial, accounting, refund, voucher, and order tracking fields.
-- ==============================================================================

SET @db_name = DATABASE();

-- 1. Extend audit_logs cleanly (nullable columns so historical records stay intact)
SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'actor_role'),
        'SELECT 1',
        'ALTER TABLE audit_logs ADD COLUMN actor_role VARCHAR(32) NULL AFTER user_email'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'entity_type'),
        'SELECT 1',
        'ALTER TABLE audit_logs ADD COLUMN entity_type VARCHAR(64) NULL AFTER action'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'entity_id'),
        'SELECT 1',
        'ALTER TABLE audit_logs ADD COLUMN entity_id VARCHAR(128) NULL AFTER entity_type'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'outcome'),
        'SELECT 1',
        'ALTER TABLE audit_logs ADD COLUMN outcome VARCHAR(32) NULL AFTER entity_id'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'request_reference'),
        'SELECT 1',
        'ALTER TABLE audit_logs ADD COLUMN request_reference VARCHAR(100) NULL AFTER outcome'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND INDEX_NAME = 'idx_audit_entity'),
        'SELECT 1',
        'CREATE INDEX idx_audit_entity ON audit_logs (entity_type, entity_id)'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
    SELECT IF(
        EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = @db_name AND TABLE_NAME = 'audit_logs' AND INDEX_NAME = 'idx_audit_outcome'),
        'SELECT 1',
        'CREATE INDEX idx_audit_outcome ON audit_logs (outcome, created_at)'
    )
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Webhook delivery deduplication table for telecom & gateway callbacks
CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id VARCHAR(36) PRIMARY KEY,
    provider_id VARCHAR(64) NOT NULL,
    delivery_key VARCHAR(160) NOT NULL,
    reference VARCHAR(120) NULL,
    order_id VARCHAR(64) NULL,
    event_type VARCHAR(80) NULL,
    status_received VARCHAR(64) NULL,
    payload_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_wd_prov_key (provider_id, delivery_key),
    INDEX idx_wd_ref (reference),
    INDEX idx_wd_hash (provider_id, payload_hash),
    INDEX idx_wd_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Non-destructive historical telecom_orders.metadata sanitization
-- Removes potentially sensitive raw provider payloads/secrets/headers/PII keys
-- while strictly preserving internal_reference, cost_breakdown, refund_confirmed,
-- refund_reference, refund_blocked, quantity, face_value, size, vouchers_count,
-- webhook_at, token, units, conversion_rate_percent, customer_payout, etc.
UPDATE telecom_orders
SET metadata = JSON_REMOVE(
    metadata,
    '$.raw',
    '$.raw_response',
    '$.provider_payload',
    '$.provider_raw',
    '$.headers',
    '$.http_headers',
    '$.api_key',
    '$.secret',
    '$.secret_key',
    '$.webhook_secret',
    '$.authorization',
    '$.auth',
    '$.bearer',
    '$.access_token',
    '$.refresh_token',
    '$.password',
    '$.pin',
    '$.nin',
    '$.bvn',
    '$.vnin',
    '$.vouchers',
    '$.cards'
)
WHERE metadata IS NOT NULL
  AND JSON_VALID(metadata) = 1
  AND (
      JSON_CONTAINS_PATH(metadata, 'one',
          '$.raw', '$.raw_response', '$.provider_payload', '$.provider_raw',
          '$.headers', '$.http_headers', '$.api_key', '$.secret', '$.secret_key',
          '$.webhook_secret', '$.authorization', '$.auth', '$.bearer',
          '$.access_token', '$.refresh_token', '$.password', '$.pin',
          '$.nin', '$.bvn', '$.vnin', '$.vouchers', '$.cards'
      ) = 1
  );
