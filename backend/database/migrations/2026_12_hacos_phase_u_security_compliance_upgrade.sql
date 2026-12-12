-- HAMBAKTECH HACOS Phase U — Security, Privacy & Compliance Hardening (Upgrade)
-- MySQL 8.0+ additive migration.
-- Preserves existing users, wallets, wallet_ledger, transactions, hacos_approvals, and hacos_audit_events.

CREATE TABLE IF NOT EXISTS `hacos_security_events` (
  `id` VARCHAR(36) NOT NULL,
  `event_code` VARCHAR(64) NOT NULL,
  `category` ENUM('secret_redaction', 'pii_exfiltration_block', 'prompt_injection', 'rbac_violation', 'session_anomaly', 'posture_scan') NOT NULL DEFAULT 'posture_scan',
  `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
  `action_taken` ENUM('blocked', 'redacted', 'flagged', 'allowed_sanitized') NOT NULL DEFAULT 'blocked',
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'SEC',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `actor_user_id` VARCHAR(36) NULL,
  `summary` VARCHAR(255) NOT NULL,
  `redacted_payload_json` JSON NOT NULL,
  `status` ENUM('open', 'mitigated', 'resolved') NOT NULL DEFAULT 'open',
  `resolved_by_user_id` VARCHAR(36) NULL,
  `resolved_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hse_code` (`event_code`),
  KEY `idx_hse_cat_sev` (`category`, `severity`),
  KEY `idx_hse_status` (`status`),
  KEY `idx_hse_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_privacy_data_flows` (
  `id` VARCHAR(36) NOT NULL,
  `flow_code` VARCHAR(64) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `source_table` VARCHAR(80) NOT NULL,
  `destination_type` ENUM('internal_console', 'ai_vendor', 'customer_portal', 'audit_ledger', 'export_bundle') NOT NULL DEFAULT 'internal_console',
  `pii_fields_json` JSON NOT NULL,
  `redaction_mode` ENUM('mask_partial', 'strict_redact', 'block_transmission', 'read_only_masked') NOT NULL DEFAULT 'strict_redact',
  `ai_vendor_pii_blocked` TINYINT(1) NOT NULL DEFAULT 1,
  `retention_days` INT NOT NULL DEFAULT 365,
  `lawful_basis` VARCHAR(120) NOT NULL DEFAULT 'NDPA Art. 25 Contract & Legal Obligation',
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'COMP',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
  `last_verified_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hpdf_code` (`flow_code`),
  KEY `idx_hpdf_dest` (`destination_type`),
  KEY `idx_hpdf_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_compliance_evidence` (
  `id` VARCHAR(36) NOT NULL,
  `evidence_code` VARCHAR(64) NOT NULL,
  `framework` ENUM('NDPA_NG', 'CBN_FIN', 'ISO_27001', 'OWASP_ASVS', 'INTERNAL_GOV') NOT NULL DEFAULT 'NDPA_NG',
  `control_ref` VARCHAR(64) NOT NULL,
  `title` VARCHAR(180) NOT NULL,
  `owner_role` VARCHAR(64) NOT NULL DEFAULT 'compliance_officer',
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'COMP',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `verification_status` ENUM('verified', 'in_review', 'gap_flagged', 'expired') NOT NULL DEFAULT 'in_review',
  `evidence_summary` TEXT NOT NULL,
  `artifact_ref` VARCHAR(255) NULL,
  `verified_by_user_id` VARCHAR(36) NULL,
  `verified_at` DATETIME NULL,
  `next_review_due_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hce_code` (`evidence_code`),
  KEY `idx_hce_fw_status` (`framework`, `verification_status`),
  KEY `idx_hce_dept` (`department_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_access_reviews` (
  `id` VARCHAR(36) NOT NULL,
  `review_code` VARCHAR(64) NOT NULL,
  `target_type` ENUM('human_user', 'ai_employee', 'api_account', 'service_role') NOT NULL DEFAULT 'human_user',
  `target_id` VARCHAR(64) NOT NULL,
  `target_label` VARCHAR(160) NOT NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'SEC',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `reviewer_user_id` VARCHAR(36) NULL,
  `reviewer_name` VARCHAR(120) NULL,
  `decision` ENUM('pending', 'certified', 'revoke_recommended', 'remediate') NOT NULL DEFAULT 'pending',
  `findings_summary` TEXT NOT NULL,
  `reviewed_at` DATETIME NULL,
  `next_due_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_harv_code` (`review_code`),
  KEY `idx_harv_target` (`target_type`, `target_id`),
  KEY `idx_harv_decision` (`decision`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_retention_requests` (
  `id` VARCHAR(36) NOT NULL,
  `request_code` VARCHAR(64) NOT NULL,
  `request_type` ENUM('dsar_export', 'anonymize', 'retention_archive', 'legal_hold') NOT NULL DEFAULT 'dsar_export',
  `subject_user_id` VARCHAR(36) NULL,
  `subject_email_masked` VARCHAR(160) NOT NULL,
  `department_code` VARCHAR(32) NOT NULL DEFAULT 'COMP',
  `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
  `lawful_basis` VARCHAR(160) NOT NULL,
  `status` ENUM('pending_approval', 'approved', 'completed', 'rejected', 'blocked_legal_hold') NOT NULL DEFAULT 'pending_approval',
  `approval_id` VARCHAR(36) NULL,
  `approval_status` VARCHAR(32) NULL,
  `redacted_export_json` JSON NULL,
  `requested_by_user_id` VARCHAR(36) NULL,
  `completed_by_user_id` VARCHAR(36) NULL,
  `notes` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hrr_code` (`request_code`),
  KEY `idx_hrr_subject` (`subject_user_id`),
  KEY `idx_hrr_status` (`status`),
  KEY `idx_hrr_type` (`request_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `hacos_privacy_data_flows`
(`id`, `flow_code`, `name`, `source_table`, `destination_type`, `pii_fields_json`, `redaction_mode`, `ai_vendor_pii_blocked`, `retention_days`, `lawful_basis`, `department_code`, `country_code`, `status`)
VALUES
('hpdf_ai_vendor_dlp', 'FLOW_AI_VENDOR_DLP', 'AI Vendor Payload PII & Secret Redaction Gate', 'users,tickets,knowledge', 'ai_vendor', '["nin","bvn","password","api_key","jwt","phone","email"]', 'strict_redact', 1, 90, 'NDPA Data Minimization & AI Vendor Boundary', 'SEC', 'NG', 'active'),
('hpdf_dsar_export', 'FLOW_DSAR_SUBJECT_EXPORT', 'NDPA Subject Access Export (Secret-Stripped)', 'users,wallets,transactions', 'export_bundle', '["nin_masked","bvn_masked","email_masked","phone_masked"]', 'mask_partial', 1, 2555, 'NDPA Part IV Data Subject Access Right', 'COMP', 'NG', 'active'),
('hpdf_audit_chain', 'FLOW_AUDIT_HASH_CHAIN', 'Tamper-Evident SHA-256 Governance Audit Ledger', 'hacos_audit_events', 'audit_ledger', '["secrets_redacted","tokens_redacted"]', 'strict_redact', 1, 2555, 'CBN Financial & Corporate Audit Retention (7 Years)', 'AUD', 'NG', 'active');

INSERT IGNORE INTO `hacos_compliance_evidence`
(`id`, `evidence_code`, `framework`, `control_ref`, `title`, `owner_role`, `department_code`, `country_code`, `verification_status`, `evidence_summary`, `artifact_ref`)
VALUES
('hce_ndpa_min', 'EVD_NDPA_MINIMIZATION', 'NDPA_NG', 'NDPA-24', 'AI Vendor Raw NIN/BVN & Credential Exfiltration Block', 'compliance_officer', 'COMP', 'NG', 'verified', 'HacosSecurityComplianceService fail-closes raw 11-digit NIN/BVN and secret patterns targeting ai_vendor flows.', 'backend/services/Hacos/HacosSecurityComplianceService.php'),
('hce_cbn_ledger', 'EVD_CBN_LEDGER_LOCK', 'CBN_FIN', 'CBN-FIN-03', 'Zero Duplicate Ledger & Non-Mutation AI Boundary', 'finance_head', 'FIN', 'NG', 'verified', 'AI actors and non-approved workflows remain hard-blocked from mutating users, wallets, or wallet_ledger directly.', 'docs/hacos/security-threat-model.md'),
('hce_owasp_llm', 'EVD_OWASP_LLM01', 'OWASP_ASVS', 'LLM01-LLM06', 'Prompt Injection Defense & Secret Redaction Scanner', 'security_lead', 'SEC', 'NG', 'verified', 'Zero-width normalization, instruction-override pattern scan, and secret masking enforced on untrusted inputs.', 'backend/services/Hacos/HacosKnowledgeService.php');
