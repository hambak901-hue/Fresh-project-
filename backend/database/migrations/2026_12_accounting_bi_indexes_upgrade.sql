-- =============================================================================
-- HAMBAK TECH & SERVICES — Phase 4 Financial Performance Composite Indexes
-- Safe, additive, idempotent, zero-data-removal, shared-hosting friendly (no
-- stored procedures or DEFINER clauses required).
-- =============================================================================

-- 1. accounting_entries(service_domain, occurred_at) — BI service drill-down & trend queries
SET @idx1 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'accounting_entries'
    AND INDEX_NAME = 'idx_ae_domain_occurred'
);
SET @sql1 := IF(@idx1 = 0,
  'ALTER TABLE accounting_entries ADD INDEX idx_ae_domain_occurred (service_domain, occurred_at)',
  'SELECT 1');
PREPARE stmt1 FROM @sql1; EXECUTE stmt1; DEALLOCATE PREPARE stmt1;

-- 2. accounting_entries(reconciliation_status, occurred_at) — Unreconciled counts & audit scans
SET @idx2 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'accounting_entries'
    AND INDEX_NAME = 'idx_ae_recon_occurred'
);
SET @sql2 := IF(@idx2 = 0,
  'ALTER TABLE accounting_entries ADD INDEX idx_ae_recon_occurred (reconciliation_status, occurred_at)',
  'SELECT 1');
PREPARE stmt2 FROM @sql2; EXECUTE stmt2; DEALLOCATE PREPARE stmt2;

-- 3. accounting_entries(source_origin, occurred_at) — Executive & periodic P&L rollups
SET @idx3 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'accounting_entries'
    AND INDEX_NAME = 'idx_ae_origin_occurred'
);
SET @sql3 := IF(@idx3 = 0,
  'ALTER TABLE accounting_entries ADD INDEX idx_ae_origin_occurred (source_origin, occurred_at)',
  'SELECT 1');
PREPARE stmt3 FROM @sql3; EXECUTE stmt3; DEALLOCATE PREPARE stmt3;

-- 4. transactions(category, status, created_at) — Refund, unsynced & settlement reconciliation
SET @idx4 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'transactions'
    AND INDEX_NAME = 'idx_tx_cat_status_created'
);
SET @sql4 := IF(@idx4 = 0,
  'ALTER TABLE transactions ADD INDEX idx_tx_cat_status_created (category, status, created_at)',
  'SELECT 1');
PREPARE stmt4 FROM @sql4; EXECUTE stmt4; DEALLOCATE PREPARE stmt4;
