-- =============================================================================
-- HAMBAK TECH & SERVICES — Rollback Phase 4 Financial Performance Composite Indexes
-- =============================================================================

SET @idx1 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'accounting_entries'
    AND INDEX_NAME = 'idx_ae_domain_occurred'
);
SET @sql1 := IF(@idx1 > 0,
  'ALTER TABLE accounting_entries DROP INDEX idx_ae_domain_occurred',
  'SELECT 1');
PREPARE stmt1 FROM @sql1; EXECUTE stmt1; DEALLOCATE PREPARE stmt1;

SET @idx2 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'accounting_entries'
    AND INDEX_NAME = 'idx_ae_recon_occurred'
);
SET @sql2 := IF(@idx2 > 0,
  'ALTER TABLE accounting_entries DROP INDEX idx_ae_recon_occurred',
  'SELECT 1');
PREPARE stmt2 FROM @sql2; EXECUTE stmt2; DEALLOCATE PREPARE stmt2;

SET @idx3 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'accounting_entries'
    AND INDEX_NAME = 'idx_ae_origin_occurred'
);
SET @sql3 := IF(@idx3 > 0,
  'ALTER TABLE accounting_entries DROP INDEX idx_ae_origin_occurred',
  'SELECT 1');
PREPARE stmt3 FROM @sql3; EXECUTE stmt3; DEALLOCATE PREPARE stmt3;

SET @idx4 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'transactions'
    AND INDEX_NAME = 'idx_tx_cat_status_created'
);
SET @sql4 := IF(@idx4 > 0,
  'ALTER TABLE transactions DROP INDEX idx_tx_cat_status_created',
  'SELECT 1');
PREPARE stmt4 FROM @sql4; EXECUTE stmt4; DEALLOCATE PREPARE stmt4;
