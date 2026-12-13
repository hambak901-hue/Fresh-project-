-- HAMBAKTECH HACOS Phase V — Performance, Reliability & Resilience (Upgrade)
-- MySQL 8.0+ additive migration & safe INFORMATION_SCHEMA composite index guards.

CREATE TABLE IF NOT EXISTS `hacos_resilience_drills` (
  `id` VARCHAR(36) NOT NULL,
  `drill_code` VARCHAR(64) NOT NULL,
  `drill_type` ENUM('circuit_breaker', 'backpressure_shed', 'graceful_degradation', 'queue_recovery') NOT NULL DEFAULT 'circuit_breaker',
  `target_component` VARCHAR(96) NOT NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `injected_fault_rate` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `requests_total` INT NOT NULL DEFAULT 0,
  `requests_shed` INT NOT NULL DEFAULT 0,
  `recovered_cleanly` TINYINT(1) NOT NULL DEFAULT 1,
  `degraded_mode_active` TINYINT(1) NOT NULL DEFAULT 0,
  `notes` TEXT NOT NULL,
  `executed_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hrd_v_code` (`drill_code`),
  KEY `idx_hrd_v_type` (`drill_type`),
  KEY `idx_hrd_v_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_performance_benchmarks` (
  `id` VARCHAR(36) NOT NULL,
  `benchmark_code` VARCHAR(64) NOT NULL,
  `workload_name` VARCHAR(140) NOT NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
  `concurrency` INT NOT NULL DEFAULT 1,
  `total_requests` INT NOT NULL DEFAULT 1,
  `success_count` INT NOT NULL DEFAULT 0,
  `shed_count` INT NOT NULL DEFAULT 0,
  `p50_ms` DECIMAL(10,3) NOT NULL DEFAULT 0.000,
  `p95_ms` DECIMAL(10,3) NOT NULL DEFAULT 0.000,
  `p99_ms` DECIMAL(10,3) NOT NULL DEFAULT 0.000,
  `throughput_rps` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `memory_mb` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `environment` ENUM('local', 'ci', 'staging') NOT NULL DEFAULT 'local',
  `executed_by_user_id` VARCHAR(36) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hpb_code` (`benchmark_code`),
  KEY `idx_hpb_workload` (`workload_name`),
  KEY `idx_hpb_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 1. hacos_audit_events(country_code, result_status, created_at_utc)
SET @pv_idx1 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_audit_events' AND INDEX_NAME = 'idx_hae_country_status_time'
);
SET @pv_sql1 := IF(@pv_idx1 = 0, 'ALTER TABLE hacos_audit_events ADD INDEX idx_hae_country_status_time (country_code, result_status, created_at_utc)', 'SELECT 1');
PREPARE pv_stmt1 FROM @pv_sql1; EXECUTE pv_stmt1; DEALLOCATE PREPARE pv_stmt1;

-- 2. hacos_approvals(status, tier, created_at)
SET @pv_idx2 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_approvals' AND INDEX_NAME = 'idx_hap_status_tier_created'
);
SET @pv_sql2 := IF(@pv_idx2 = 0, 'ALTER TABLE hacos_approvals ADD INDEX idx_hap_status_tier_created (status, tier, created_at)', 'SELECT 1');
PREPARE pv_stmt2 FROM @pv_sql2; EXECUTE pv_stmt2; DEALLOCATE PREPARE pv_stmt2;

-- 3. hacos_automation_runs(department_code, status, created_at)
SET @pv_idx3 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_automation_runs' AND INDEX_NAME = 'idx_har_dept_status_created'
);
SET @pv_sql3 := IF(@pv_idx3 = 0, 'ALTER TABLE hacos_automation_runs ADD INDEX idx_har_dept_status_created (department_code, status, created_at)', 'SELECT 1');
PREPARE pv_stmt3 FROM @pv_sql3; EXECUTE pv_stmt3; DEALLOCATE PREPARE pv_stmt3;

-- 4. hacos_security_events(department_code, status, created_at)
SET @pv_idx4 := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_security_events' AND INDEX_NAME = 'idx_hse_dept_status_created'
);
SET @pv_sql4 := IF(@pv_idx4 = 0, 'ALTER TABLE hacos_security_events ADD INDEX idx_hse_dept_status_created (department_code, status, created_at)', 'SELECT 1');
PREPARE pv_stmt4 FROM @pv_sql4; EXECUTE pv_stmt4; DEALLOCATE PREPARE pv_stmt4;
