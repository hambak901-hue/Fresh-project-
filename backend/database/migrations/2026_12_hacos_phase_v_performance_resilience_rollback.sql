-- HAMBAKTECH HACOS Phase V — Performance, Reliability & Resilience (Rollback)

SET @pv_idx4 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_security_events' AND INDEX_NAME = 'idx_hse_dept_status_created'
);
SET @pv_sql4 := IF(@pv_idx4 > 0, 'ALTER TABLE hacos_security_events DROP INDEX idx_hse_dept_status_created', 'SELECT 1');
PREPARE pv_stmt4 FROM @pv_sql4; EXECUTE pv_stmt4; DEALLOCATE PREPARE pv_stmt4;

SET @pv_idx3 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_automation_runs' AND INDEX_NAME = 'idx_har_dept_status_created'
);
SET @pv_sql3 := IF(@pv_idx3 > 0, 'ALTER TABLE hacos_automation_runs DROP INDEX idx_har_dept_status_created', 'SELECT 1');
PREPARE pv_stmt3 FROM @pv_sql3; EXECUTE pv_stmt3; DEALLOCATE PREPARE pv_stmt3;

SET @pv_idx2 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_approvals' AND INDEX_NAME = 'idx_hap_status_tier_created'
);
SET @pv_sql2 := IF(@pv_idx2 > 0, 'ALTER TABLE hacos_approvals DROP INDEX idx_hap_status_tier_created', 'SELECT 1');
PREPARE pv_stmt2 FROM @pv_sql2; EXECUTE pv_stmt2; DEALLOCATE PREPARE pv_stmt2;

SET @pv_idx1 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_audit_events' AND INDEX_NAME = 'idx_hae_country_status_time'
);
SET @pv_sql1 := IF(@pv_idx1 > 0, 'ALTER TABLE hacos_audit_events DROP INDEX idx_hae_country_status_time', 'SELECT 1');
PREPARE pv_stmt1 FROM @pv_sql1; EXECUTE pv_stmt1; DEALLOCATE PREPARE pv_stmt1;

DROP TABLE IF EXISTS `hacos_performance_benchmarks`;
DROP TABLE IF EXISTS `hacos_resilience_drills`;
