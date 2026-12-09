-- ============================================================================
-- HAMBAK TECH — HACOS PHASE C FOUNDATION MODULE (ADDITIVE UPGRADE MIGRATION)
-- Target Engine: MySQL 8.0+ (InnoDB, utf8mb4_unicode_ci)
-- Safety: Strictly additive (hacos_* namespace + system_settings key only).
--         Does NOT alter or delete any existing customer, wallet, telecom,
--         verification, NECO, accounting, or user authentication data.
-- ============================================================================

SET NAMES utf8mb4;

-- 1. Corporate Departments (12 Canonical Units + Multi-Country / Tenant Ready)
CREATE TABLE IF NOT EXISTS `hacos_departments` (
    `id` VARCHAR(36) NOT NULL,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `dept_code` VARCHAR(24) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `mission` TEXT NULL,
    `reporting_line` VARCHAR(120) NOT NULL DEFAULT 'Chief of Staff -> CEO',
    `head_user_id` VARCHAR(36) NULL,
    `parent_dept_id` VARCHAR(36) NULL,
    `is_independent_oversight` TINYINT(1) NOT NULL DEFAULT 0,
    `kpi_summary_json` JSON NULL,
    `display_order` INT NOT NULL DEFAULT 1,
    `status` ENUM('active', 'paused') NOT NULL DEFAULT 'active',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hd_tenant_country_code` (`tenant_id`, `country_code`, `dept_code`),
    KEY `idx_hd_status_order` (`status`, `display_order`),
    KEY `idx_hd_head_user` (`head_user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Canonical Governance Roles (9 Roles)
CREATE TABLE IF NOT EXISTS `hacos_employee_roles` (
    `id` VARCHAR(36) NOT NULL,
    `role_slug` VARCHAR(48) NOT NULL,
    `display_name` VARCHAR(100) NOT NULL,
    `actor_class` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'human',
    `hierarchy_rank` INT NOT NULL DEFAULT 50,
    `description` TEXT NULL,
    `default_permissions_json` JSON NOT NULL,
    `restrictions_json` JSON NULL,
    `is_system_locked` TINYINT(1) NOT NULL DEFAULT 1,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_her_role_slug` (`role_slug`),
    KEY `idx_her_actor_rank` (`actor_class`, `hierarchy_rank`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Human Console User Department & Country Scope Assignments
CREATE TABLE IF NOT EXISTS `hacos_user_department_scopes` (
    `id` VARCHAR(36) NOT NULL,
    `user_id` VARCHAR(36) NOT NULL,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `department_code` VARCHAR(24) NOT NULL,
    `hacos_role_override` VARCHAR(48) NULL,
    `is_department_head` TINYINT(1) NOT NULL DEFAULT 0,
    `assigned_by_user_id` VARCHAR(36) NULL,
    `status` ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_huds_user_scope` (`user_id`, `tenant_id`, `country_code`, `department_code`),
    KEY `idx_huds_dept_status` (`department_code`, `status`),
    KEY `idx_huds_user_status` (`user_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Multi-Country & Multi-Currency Foundation Registry
CREATE TABLE IF NOT EXISTS `hacos_country_configs` (
    `id` VARCHAR(36) NOT NULL,
    `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
    `country_code` CHAR(2) NOT NULL,
    `country_name` VARCHAR(100) NOT NULL,
    `currency_code` CHAR(3) NOT NULL DEFAULT 'NGN',
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
    `regulatory_profile` VARCHAR(120) NOT NULL DEFAULT 'NDPA / NIMC Nigeria Baseline',
    `status` ENUM('active', 'planned', 'paused') NOT NULL DEFAULT 'active',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hcc_tenant_country` (`tenant_id`, `country_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Append-Only Tamper-Evident Hash-Chained HACOS Governance Audit Events
CREATE TABLE IF NOT EXISTS `hacos_audit_events` (
    `seq_no` BIGINT NOT NULL AUTO_INCREMENT,
    `id` VARCHAR(36) NOT NULL,
    `actor_type` ENUM('human', 'ai_employee', 'system', 'worker') NOT NULL DEFAULT 'human',
    `human_user_id` VARCHAR(36) NULL,
    `employee_id` VARCHAR(64) NULL,
    `department_id` VARCHAR(36) NULL,
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `action` VARCHAR(100) NOT NULL,
    `resource_type` VARCHAR(64) NOT NULL DEFAULT 'hacos',
    `resource_id` VARCHAR(128) NULL,
    `request_id` VARCHAR(120) NOT NULL,
    `approval_id` VARCHAR(36) NULL,
    `before_after_diff_json` JSON NULL,
    `result_status` ENUM('success', 'denied', 'failed', 'escalated', 'blocked') NOT NULL DEFAULT 'success',
    `ip_address` VARCHAR(64) NULL,
    `prev_hash` CHAR(64) NOT NULL,
    `event_hash` CHAR(64) NOT NULL,
    `created_at_utc` DATETIME NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hae_seq_no` (`seq_no`),
    KEY `idx_hae_request` (`request_id`),
    KEY `idx_hae_dept_time` (`department_id`, `created_at_utc`),
    KEY `idx_hae_action_status` (`action`, `result_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Seed Default Country Baseline (Nigeria — NGN / Africa/Lagos)
INSERT IGNORE INTO `hacos_country_configs`
(`id`, `tenant_id`, `country_code`, `country_name`, `currency_code`, `timezone`, `regulatory_profile`, `status`)
VALUES
('hcc_ng_primary', 'hambak_ng', 'NG', 'Nigeria', 'NGN', 'Africa/Lagos', 'NDPA / NIMC / CBN Baseline', 'active');

-- 7. Seed 12 Canonical Corporate Departments
INSERT IGNORE INTO `hacos_departments`
(`id`, `tenant_id`, `country_code`, `dept_code`, `name`, `mission`, `reporting_line`, `is_independent_oversight`, `kpi_summary_json`, `display_order`, `status`)
VALUES
('dept_exec',  'hambak_ng', 'NG', 'EXEC',  'Executive Office',               'Support CEO strategic governance, company-wide OKR tracking, cross-department coordination, and executive briefing synthesis.', 'Direct to CEO (Chief of Staff Hub)', 0, JSON_ARRAY('Directive completion SLA', 'Briefing timeliness', 'Escalation resolution speed'), 1, 'active'),
('dept_fin',   'hambak_ng', 'NG', 'FIN',   'Finance',                        'Protect HambakTech solvency, margin integrity, double-entry reconciliation, vendor spend control, and financial reporting accuracy.', 'Chief of Staff -> CEO (Financial Sign-Off)', 0, JSON_ARRAY('Ledger drift zero', 'Margin floor protection', 'Shortage alert MTTR'), 2, 'active'),
('dept_ops',   'hambak_ng', 'NG', 'OPS',   'Operations',                     'Ensure timely, error-free daily service fulfilment across Telecom VTU, Manual Identity Desk, Printing, and NECO NCEE processing.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('Manual desk turnaround', 'VTU fulfilment success rate', 'Batch QA accuracy'), 3, 'active'),
('dept_cs',    'hambak_ng', 'NG', 'CS',    'Customer Service',               'Deliver fast, accurate, empathetic resolution for customer inquiries, disputes, and status updates while safeguarding sensitive data.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('First-response time', 'Ticket SLA compliance', 'Escalation accuracy'), 4, 'active'),
('dept_tech',  'hambak_ng', 'NG', 'TECH',  'Technology & Infrastructure',    'Maintain platform availability, cPanel/hosting stability, cron execution health, database performance, backup integrity, and security posture.', 'Chief of Staff -> CEO (P1 Direct)', 0, JSON_ARRAY('API uptime', 'Backup verification rate', 'Error log hygiene'), 5, 'active'),
('dept_dev',   'hambak_ng', 'NG', 'DEV',   'Software Development',           'Design, build, test, and maintain reliable React/TypeScript/PHP/MySQL software features and architecture standards.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('Build & typecheck pass rate', 'Staging regression pass rate', 'Defect escape rate'), 6, 'active'),
('dept_mkt',   'hambak_ng', 'NG', 'MKT',   'Marketing',                      'Grow brand awareness, customer retention, and Academy/service adoption through compliant communications and creative media.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('Campaign conversion', 'Academy leads', 'Brand compliance'), 7, 'active'),
('dept_sales', 'hambak_ng', 'NG', 'SALES', 'Sales & Business Development',   'Expand revenue across Agent/Reseller networks, NECO partner schools, B2B verification clients, and regional expansion partnerships.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('Agent retention', 'School batch onboarding', 'Reseller GMV growth'), 8, 'active'),
('dept_hr',    'hambak_ng', 'NG', 'HR',    'Human Resources',                'Manage staff onboarding/offboarding checklists, role governance hygiene, training compliance, and workforce policy readiness.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('Quarterly access review rate', 'Onboarding SLA', 'Policy compliance'), 9, 'active'),
('dept_comp',  'hambak_ng', 'NG', 'COMP',  'Compliance & Risk',              'Enforce regulatory compliance (NDPA/NIMC identity data handling, financial auditability, anti-fraud, AI governance) and risk posture.', 'Independent Escalation Directly to CEO', 1, JSON_ARRAY('Critical findings MTTR', 'Audit trail completeness', 'Access audit compliance'), 10, 'active'),
('dept_acad',  'hambak_ng', 'NG', 'ACAD',  'Academy (HTDA LMS)',             'Operate and grow HAMBAK Tech Digital Academy covering student admissions, cohorts, practical labs, assessments, and certificates.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('Completion rate', 'Grading SLA', 'Tuition collection rate'), 11, 'active'),
('dept_api',   'hambak_ng', 'NG', 'API',   'API & Integration',              'Govern external vendor integrations (Telecom, Identity, Payment, future AI gateways), webhook reliability, and multi-country adapters.', 'Chief of Staff -> CEO', 0, JSON_ARRAY('Webhook success rate', 'Provider SLA latency', 'Adapter contract coverage'), 12, 'active');

-- 8. Seed 9 Canonical Governance Roles
INSERT IGNORE INTO `hacos_employee_roles`
(`id`, `role_slug`, `display_name`, `actor_class`, `hierarchy_rank`, `description`, `default_permissions_json`, `restrictions_json`, `is_system_locked`)
VALUES
('role_ceo',            'ceo',            'Chief Executive Officer (CEO)',  'human',       1,  'Supreme executive authority mapped to verified superadmin. Holds final authority over all governance locks, feature flags, Tier 4 approvals, and overrides.', JSON_ARRAY('*'), JSON_ARRAY('Requires active superadmin identity', 'Cannot delete immutable audit chain'), 1),
('role_chief_of_staff', 'chief_of_staff', 'Chief of Staff',                 'human',       2,  'Central executive coordination hub overseeing cross-department summaries, organization visibility, and operational coordination.', JSON_ARRAY('hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.chief_of_staff', 'hacos.data.read'), JSON_ARRAY('Cannot override CEO decisions', 'Cannot toggle CEO-locked feature flags', 'Cannot self-escalate RBAC or approve Tier 4 actions'), 1),
('role_dept_head',      'dept_head',      'Department Head',                'human',       3,  'Department leader overseeing organization structure, governance readiness, and operations strictly within assigned department(s).', JSON_ARRAY('hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.dept_head', 'hacos.data.read'), JSON_ARRAY('Strictly constrained to assigned department scope', 'Cannot mutate system-wide settings or other departments'), 1),
('role_ai_employee',    'ai_employee',    'AI Employee (Non-Human)',        'ai_employee', 90, 'Non-human digital worker specification reserved for future Phase D+. Explicitly blocked from interactive human login, shell, raw SQL, and self-escalation.', JSON_ARRAY('non_interactive_future_phase_d'), JSON_ARRAY('No human session or JWT login allowed', 'Cannot access shell, FTP, .env, or wallets', 'Zero autonomous execution in Phase C'), 1),
('role_admin',          'admin',          'Administrator',                  'human',       4,  'Senior console administrator with granted HACOS permissions within configured operational scopes.', JSON_ARRAY('hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.data.read'), JSON_ARRAY('Cannot exceed granted scopes', 'Cannot bypass CEO governance locks'), 1),
('role_manager',        'manager',        'Manager',                        'human',       5,  'Operational manager scoped to assigned modules and department oversight.', JSON_ARRAY('hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.data.read'), JSON_ARRAY('Scoped to granted permissions and departments', 'No system-wide governance flag mutation'), 1),
('role_auditor',        'auditor',        'Independent Auditor',            'human',       6,  'Independent read-only governance auditor with unfiltered visibility over hash-chained HACOS audit trails and organization governance.', JSON_ARRAY('hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.auditor', 'hacos.data.read'), JSON_ARRAY('Strict read-only separation of duties', 'Zero write, approve, or configuration mutation capabilities'), 1),
('role_developer',      'developer',      'Software Developer',             'human',       7,  'Engineering governance actor for system architecture and technical diagnostics within approved non-PII scopes.', JSON_ARRAY('hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.role.developer', 'hacos.data.read'), JSON_ARRAY('Blocked from customer wallets, unmasked PII, and unilateral production changes'), 1),
('role_reviewer',       'reviewer',       'Read-Only Reviewer',             'human',       8,  'Strict read-only inspector for permitted overview and department structure visibility.', JSON_ARRAY('hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.reviewer'), JSON_ARRAY('Strict read-only access', 'No write, export, or settings privileges'), 1);

-- 9. Seed Default HACOS Feature Flags in system_settings (Non-Overwriting)
INSERT IGNORE INTO `system_settings` (`id`, `setting_key`, `setting_value`, `category`, `description`)
VALUES (
    'ss_hacos_feature_flags',
    'hacos_feature_flags',
    JSON_OBJECT(
        'hacos_master_enabled', TRUE,
        'phase', 'Phase C - Foundation Module',
        'subsections', JSON_OBJECT(
            'overview', TRUE,
            'organization', TRUE,
            'settings', TRUE,
            'audit_preview', TRUE
        ),
        'future_phases', JSON_OBJECT(
            'ai_employee_runtime', FALSE,
            'ai_provider_gateway', FALSE,
            'model_registry', FALSE,
            'knowledge_rag', FALSE,
            'task_orchestration', FALSE,
            'approval_workflows', FALSE,
            'cron_worker', FALSE
        ),
        'governance_locks', JSON_OBJECT(
            'ceo_override_protection', TRUE,
            'chief_of_staff_ceo_bypass_blocked', TRUE,
            'ai_actor_login_forbidden', TRUE,
            'ai_shell_execution_forbidden', TRUE,
            'ai_direct_wallet_write_forbidden', TRUE,
            'strict_server_rbac_enforcement', TRUE
        )
    ),
    'hacos',
    'HACOS Phase C governance feature flags and master kill switch'
);
