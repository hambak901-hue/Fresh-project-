-- ============================================================================
-- HAMBAKTECH HACOS — PHASE L BUSINESS INTEGRATION ADAPTERS (UPGRADE)
-- Strictly additive MySQL 8.0 DDL (InnoDB / utf8mb4_unicode_ci)
-- Zero duplicated wallets/transactions ledgers; governed read adapters + Tier 3/4 proposals.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_business_integration_adapters` (
    `id` VARCHAR(36) NOT NULL,
    `adapter_key` VARCHAR(64) NOT NULL,
    `domain_name` VARCHAR(120) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `source_table` VARCHAR(80) NOT NULL,
    `read_only` TINYINT(1) NOT NULL DEFAULT 1,
    `pii_masking_enabled` TINYINT(1) NOT NULL DEFAULT 1,
    `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
    `last_synced_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hbia_key` (`adapter_key`),
    KEY `idx_hbia_dept` (`department_code`, `is_enabled`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_business_integration_snapshots` (
    `id` VARCHAR(36) NOT NULL,
    `adapter_key` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `summary_metrics_json` JSON NOT NULL,
    `masked_sample_json` JSON NULL,
    `captured_by_user_id` VARCHAR(36) NOT NULL,
    `captured_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_hbis_adapter_time` (`adapter_key`, `captured_at`),
    KEY `idx_hbis_dept` (`department_code`, `captured_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_business_action_proposals` (
    `id` VARCHAR(36) NOT NULL,
    `proposal_code` VARCHAR(64) NOT NULL,
    `adapter_key` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `action_type` VARCHAR(80) NOT NULL,
    `target_ref` VARCHAR(120) NULL,
    `rationale` TEXT NOT NULL,
    `proposed_payload_json` JSON NULL,
    `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 3,
    `approval_id` VARCHAR(36) NULL,
    `status` ENUM('awaiting_approval', 'approved', 'rejected', 'executed', 'cancelled') NOT NULL DEFAULT 'awaiting_approval',
    `proposed_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hbap_code` (`proposal_code`),
    KEY `idx_hbap_dept_status` (`department_code`, `status`),
    KEY `idx_hbap_approval` (`approval_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `hacos_business_integration_adapters`
(`id`, `adapter_key`, `domain_name`, `department_code`, `source_table`, `read_only`, `pii_masking_enabled`, `is_enabled`)
VALUES
('adp_vtu', 'telecom_vtu', 'Telecom VTU & Airtime/Data Fulfilment', 'OPS', 'transactions', 1, 1, 1),
('adp_kyc', 'identity_kyc', 'Identity Verification & NIN/BVN Screening', 'COMP', 'verification_records', 1, 1, 1),
('adp_mod', 'modifications_enrolment', 'NIMC Modifications & Enrolment Queue', 'OPS', 'modification_requests', 1, 1, 1),
('adp_neco', 'neco_ncee', 'NECO NCEE Candidate Batches & Photocards', 'OPS', 'neco_registration_batches', 1, 1, 1),
('adp_prt', 'printing_orders', 'Printing & Document Production Orders', 'OPS', 'printing_orders', 1, 1, 1),
('adp_acad', 'academy_lms', 'HambakTech Academy Admissions & Cohorts', 'ACAD', 'academy_enrollments', 1, 1, 1),
('adp_wal', 'wallets_aggregate', 'Customer Wallets Aggregate Read Telemetry', 'FIN', 'wallets', 1, 1, 1),
('adp_avail', 'service_availability', 'Service Availability & Incident Monitor', 'TECH', 'service_availability_incidents', 1, 1, 1);
