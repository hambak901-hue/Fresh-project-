-- ============================================================================
-- HAMBAKTECH HACOS — PHASE K DEPARTMENT WORKFLOWS & 40 CANONICAL ROLES (UPGRADE)
-- Strictly additive MySQL 8.0 DDL (InnoDB / utf8mb4_unicode_ci)
-- ============================================================================

CREATE TABLE IF NOT EXISTS `hacos_position_templates` (
    `id` VARCHAR(36) NOT NULL,
    `template_code` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `title` VARCHAR(160) NOT NULL,
    `actor_class` ENUM('human', 'ai_employee', 'hybrid') NOT NULL DEFAULT 'human',
    `hierarchy_level` TINYINT UNSIGNED NOT NULL DEFAULT 3,
    `reports_to_template_code` VARCHAR(64) NULL,
    `default_permissions_json` JSON NULL,
    `responsibilities_json` JSON NULL,
    `restrictions_json` JSON NULL,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hptpl_code` (`template_code`),
    KEY `idx_hptpl_dept` (`department_code`, `hierarchy_level`, `is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_department_workflows` (
    `id` VARCHAR(36) NOT NULL,
    `workflow_code` VARCHAR(64) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `name` VARCHAR(160) NOT NULL,
    `description` TEXT NULL,
    `trigger_type` ENUM('manual', 'ticket_event', 'discrepancy_event', 'scheduled_review', 'project_milestone') NOT NULL DEFAULT 'manual',
    `sla_hours` INT NOT NULL DEFAULT 24,
    `status` ENUM('draft', 'active', 'paused', 'archived') NOT NULL DEFAULT 'active',
    `created_by_user_id` VARCHAR(36) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdw_code` (`workflow_code`),
    KEY `idx_hdw_dept_status` (`department_code`, `country_code`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_department_workflow_steps` (
    `id` VARCHAR(36) NOT NULL,
    `workflow_id` VARCHAR(36) NOT NULL,
    `step_order` INT NOT NULL DEFAULT 1,
    `step_title` VARCHAR(160) NOT NULL,
    `owner_template_code` VARCHAR(64) NULL,
    `actor_type` ENUM('human', 'ai_employee', 'human_approval') NOT NULL DEFAULT 'human',
    `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
    `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
    `instructions` TEXT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdws_order` (`workflow_id`, `step_order`),
    KEY `idx_hdws_workflow` (`workflow_id`, `step_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hacos_department_workflow_runs` (
    `id` VARCHAR(36) NOT NULL,
    `run_code` VARCHAR(64) NOT NULL,
    `workflow_id` VARCHAR(36) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
    `current_step_order` INT NOT NULL DEFAULT 1,
    `status` ENUM('running', 'awaiting_approval', 'completed', 'failed', 'cancelled') NOT NULL DEFAULT 'running',
    `approval_id` VARCHAR(36) NULL,
    `context_payload_json` JSON NULL,
    `started_by_user_id` VARCHAR(36) NOT NULL,
    `completed_at` DATETIME NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hdwr_code` (`run_code`),
    KEY `idx_hdwr_dept_status` (`department_code`, `status`),
    KEY `idx_hdwr_workflow` (`workflow_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Idempotent seed of all 40 canonical role templates across all 12 HambakTech departments
INSERT IGNORE INTO `hacos_position_templates`
(`id`, `template_code`, `department_code`, `title`, `actor_class`, `hierarchy_level`, `reports_to_template_code`, `default_permissions_json`, `responsibilities_json`, `restrictions_json`)
VALUES
('tpl_exec_01', 'EXEC_CEO', 'EXEC', 'Chief Executive Officer (CEO)', 'human', 1, NULL, '["*"]', '["Final executive governance","Strategic capital allocation","Tier 4 approval sign-off"]', '["Immutable superadmin owner"]'),
('tpl_exec_02', 'EXEC_COS', 'EXEC', 'Chief of Staff', 'human', 2, 'EXEC_CEO', '["hacos.command_centre.manage","hacos.briefs.generate","hacos.projects.manage","hacos.tasks.view"]', '["Daily executive brief synthesis","Cross-department SLA coordination","Alert triage & escalation"]', '["no_ceo_override"]'),
('tpl_exec_03', 'EXEC_AI_BRIEF', 'EXEC', 'Executive Intelligence Analyst (AI)', 'ai_employee', 3, 'EXEC_COS', '["hacos.knowledge.read","hacos.command_centre.view"]', '["Synthesize grounded department metrics","Flag stale KPI reports"]', '["advisory_only","no_wallet_write","no_login"]'),
('tpl_fin_01', 'FIN_HEAD', 'FIN', 'Head of Finance & Treasury', 'human', 2, 'EXEC_COS', '["hacos.finance.view","hacos.finance.reconcile","hacos.finance.propose_correction","hacos.budgets.manage"]', '["Own monthly close & treasury controls","Approve Tier 3 finance correction proposals"]', '["anti_self_approval"]'),
('tpl_fin_02', 'FIN_CONTROLLER', 'FIN', 'Financial Controller & Settlement Lead', 'human', 3, 'FIN_HEAD', '["hacos.finance.view","hacos.finance.reconcile","hacos.finance.propose_correction"]', '["Paystack DVA settlement validation","Authoritative ledger vs wallet parity checks"]', '["no_direct_wallet_override"]'),
('tpl_fin_03', 'FIN_RECON_AI', 'FIN', 'Finance Reconciliation Auditor (AI)', 'ai_employee', 4, 'FIN_CONTROLLER', '["hacos.finance.view","hacos.finance.reconcile","hacos.knowledge.read"]', '["Run non-destructive reconciliation scans","Draft finance discrepancy audit briefs"]', '["no_wallet_write","no_refund_execution","no_login"]'),
('tpl_fin_04', 'FIN_TREASURY_OPS', 'FIN', 'Treasury & Payout Operations Officer', 'human', 3, 'FIN_HEAD', '["hacos.finance.view","hacos.approvals.view"]', '["Monitor provider float & bank settlements","Escalate unverified manual inflows"]', '["dual_control_payout"]'),
('tpl_ops_01', 'OPS_HEAD', 'OPS', 'Head of Operations', 'human', 2, 'EXEC_COS', '["hacos.workflows.manage","hacos.workflows.execute","hacos.integrations.manage","hacos.projects.manage"]', '["Coordinate VTU, Identity, NECO & Printing SLA","Manage vendor uptime escalation"]', '["no_ceo_override"]'),
('tpl_ops_02', 'OPS_FULFIL_LEAD', 'OPS', 'Manual & Identity Fulfilment Supervisor', 'human', 3, 'OPS_HEAD', '["hacos.workflows.execute","hacos.integrations.execute","hacos.tasks.assign"]', '["Supervise NIMC modification & enrolment queues","Verify NECO NCEE batch accuracy"]', '["pii_masked_logs"]'),
('tpl_ops_03', 'OPS_PRINT_COORD', 'OPS', 'Printing & Logistics Production Coordinator', 'human', 3, 'OPS_HEAD', '["hacos.workflows.execute","hacos.integrations.view"]', '["Track printing orders & Lagos delivery zones","Confirm turnaround SLAs"]', '["no_wallet_write"]'),
('tpl_ops_04', 'OPS_TRIAGE_AI', 'OPS', 'Operations SLA Monitor (AI)', 'ai_employee', 4, 'OPS_HEAD', '["hacos.integrations.view","hacos.workflows.view","hacos.knowledge.read"]', '["Monitor service availability incidents","Surface backlog bottlenecks"]', '["read_only_adapters","no_login"]'),
('tpl_cs_01', 'CS_HEAD', 'CS', 'Head of Customer Experience', 'human', 2, 'EXEC_COS', '["hacos.cs.view","hacos.cs.triage","hacos.cs.approve_reply","hacos.workflows.manage"]', '["Approve customer communication policies","Own CS SLA resolution rate"]', '["no_direct_wallet_write"]'),
('tpl_cs_02', 'CS_ESCALATION_LEAD', 'CS', 'Senior Support & Escalations Lead', 'human', 3, 'CS_HEAD', '["hacos.cs.view","hacos.cs.triage","hacos.cs.approve_reply"]', '["Review AI reply drafts before customer send","Coordinate cross-dept dispute resolution"]', '["human_approval_before_send"]'),
('tpl_cs_03', 'CS_TRIAGE_AI', 'CS', 'Customer Service Reply Drafter (AI)', 'ai_employee', 4, 'CS_ESCALATION_LEAD', '["hacos.cs.view","hacos.cs.triage","hacos.knowledge.read"]', '["Classify incoming support tickets","Draft knowledge-grounded responses"]', '["never_auto_send","no_refund_write","no_login"]'),
('tpl_tech_01', 'TECH_HEAD', 'TECH', 'Head of Technology & Infrastructure', 'human', 2, 'EXEC_COS', '["hacos.providers.manage","hacos.models.manage","hacos.integrations.manage","hacos.projects.manage"]', '["Govern cloud reliability & TLS security","Manage AI provider gateway endpoints"]', '["no_prod_secret_leak"]'),
('tpl_tech_02', 'TECH_SRE', 'TECH', 'Site Reliability & Security Operations Lead', 'human', 3, 'TECH_HEAD', '["hacos.integrations.view","hacos.audit.read","hacos.tasks.manage"]', '["Track circuit breakers & SSRF guardrails","Respond to P1 infrastructure outages"]', '["staging_first"]'),
('tpl_tech_03', 'TECH_DB_ADMIN', 'TECH', 'Database Integrity Engineer', 'human', 3, 'TECH_HEAD', '["hacos.finance.view","hacos.audit.read","hacos.workflows.execute"]', '["Validate schema migrations & rollback scripts","Protect MySQL 8 ledger integrity"]', '["no_destructive_drop"]'),
('tpl_tech_04', 'TECH_WATCH_AI', 'TECH', 'Infrastructure Health Sentinel (AI)', 'ai_employee', 4, 'TECH_SRE', '["hacos.models.view","hacos.integrations.view","hacos.usage.view"]', '["Aggregate provider latency telemetry","Detect service degradation spikes"]', '["no_shell_exec","no_login"]'),
('tpl_dev_01', 'DEV_LEAD', 'DEV', 'Lead Software Architect', 'human', 2, 'EXEC_COS', '["hacos.developer.view","hacos.developer.audit","hacos.developer.execute","hacos.projects.manage"]', '["Enforce PHP/Node parity architecture","Review codebase audits & releases"]', '["no_direct_prod_deploy"]'),
('tpl_dev_02', 'DEV_BACKEND', 'DEV', 'Senior Backend Systems Engineer', 'human', 3, 'DEV_LEAD', '["hacos.developer.view","hacos.developer.audit","hacos.tasks.manage"]', '["Maintain REST controllers & service invariants","Verify idempotency & SQL transactions"]', '["no_secret_exposure"]'),
('tpl_dev_03', 'DEV_FRONTEND', 'DEV', 'Senior Frontend Systems Engineer', 'human', 3, 'DEV_LEAD', '["hacos.developer.view","hacos.projects.view","hacos.tasks.manage"]', '["Build React workspace modules & accessibility","Verify strict TypeScript compliance"]', '["no_inline_styles"]'),
('tpl_dev_04', 'DEV_COPILOT_AI', 'DEV', 'Grounded Engineering Auditor (AI)', 'ai_employee', 4, 'DEV_LEAD', '["hacos.developer.view","hacos.knowledge.read"]', '["Run static repository audits","Reference verified architecture docs"]', '["no_shell_exec","no_direct_merge","no_login"]'),
('tpl_mkt_01', 'MKT_HEAD', 'MKT', 'Head of Marketing & Brand Growth', 'human', 2, 'EXEC_COS', '["hacos.projects.manage","hacos.workflows.manage","hacos.knowledge.write"]', '["Lead multi-channel acquisition campaigns","Approve customer-facing brand messaging"]', '["no_pii_export"]'),
('tpl_mkt_02', 'MKT_CAMPAIGN_MGR', 'MKT', 'Digital Campaign & Content Manager', 'human', 3, 'MKT_HEAD', '["hacos.workflows.execute","hacos.knowledge.write"]', '["Publish verified product announcements","Coordinate Academy enrolment campaigns"]', '["no_unapproved_pricing"]'),
('tpl_mkt_03', 'MKT_CONTENT_AI', 'MKT', 'Campaign Copy & Creative Assistant (AI)', 'ai_employee', 4, 'MKT_CAMPAIGN_MGR', '["hacos.knowledge.read","hacos.projects.view"]', '["Draft product release announcements","Summarize approved knowledge briefs"]', '["human_publish_gate","no_login"]'),
('tpl_sales_01', 'SALES_HEAD', 'SALES', 'Head of Sales & Commercial Partnerships', 'human', 2, 'EXEC_COS', '["hacos.commercial.view","hacos.commercial.manage","hacos.projects.manage"]', '["Oversee B2B API & enterprise agent onboarding","Review commercial margin targets"]', '["no_ceo_override"]'),
('tpl_sales_02', 'SALES_ENTERPRISE', 'SALES', 'Enterprise & Agent Account Executive', 'human', 3, 'SALES_HEAD', '["hacos.commercial.view","hacos.workflows.execute"]', '["Manage high-volume VTU & printing accounts","Prepare partner tariff proposals"]', '["no_tariff_override"]'),
('tpl_sales_03', 'SALES_DESK_AI', 'SALES', 'Commercial Pipeline Analyst (AI)', 'ai_employee', 4, 'SALES_HEAD', '["hacos.commercial.view","hacos.knowledge.read"]', '["Summarize customer volume segments","Draft commercial briefing notes"]', '["no_key_issuance","no_login"]'),
('tpl_hr_01', 'HR_HEAD', 'HR', 'Head of People & Workforce Governance', 'human', 2, 'EXEC_COS', '["hacos.org.manage","hacos.employees.manage","hacos.workflows.manage"]', '["Maintain org structure & 40-role directory","Govern staff onboarding & transfers"]', '["no_ceo_appointment"]'),
('tpl_hr_02', 'HR_PARTNER', 'HR', 'Workforce Operations & Onboarding Specialist', 'human', 3, 'HR_HEAD', '["hacos.employees.manage","hacos.organization.view"]', '["Manage human employee status & suspension","Track training and compliance attestations"]', '["no_permission_override"]'),
('tpl_hr_03', 'HR_SOP_AI', 'HR', 'Onboarding Policy Coordinator (AI)', 'ai_employee', 4, 'HR_PARTNER', '["hacos.organization.view","hacos.knowledge.read"]', '["Guide role checklist completion","Flag incomplete onboarding tasks"]', '["no_status_mutation","no_login"]'),
('tpl_comp_01', 'COMP_CCO', 'COMP', 'Chief Compliance & Risk Officer', 'human', 1, 'EXEC_CEO', '["hacos.audit.read","hacos.approvals.view","hacos.finance.view","hacos.knowledge.publish"]', '["Independent oversight reporting directly to CEO","Audit NDPR/NIMC/CBN compliance controls"]', '["independent_from_cos"]'),
('tpl_comp_02', 'COMP_AUDITOR', 'COMP', 'Internal Governance & Audit Specialist', 'human', 2, 'COMP_CCO', '["hacos.audit.read","hacos.finance.view","hacos.cs.view","hacos.integrations.view"]', '["Inspect SHA-256 hash-chained audit ledger","Review suspicious transaction escalations"]', '["read_only_audit"]'),
('tpl_comp_03', 'COMP_RISK_AI', 'COMP', 'Compliance Anomaly Reviewer (AI)', 'ai_employee', 3, 'COMP_AUDITOR', '["hacos.audit.read","hacos.knowledge.read"]', '["Cross-check policy documents vs operations","Surface compliance freshness alerts"]', '["read_only","no_login"]'),
('tpl_acad_01', 'ACAD_DEAN', 'ACAD', 'Director of HambakTech Academy (HTDA LMS)', 'human', 2, 'EXEC_COS', '["hacos.workflows.manage","hacos.projects.manage","hacos.knowledge.publish"]', '["Oversee LMS curriculum, cohorts & admissions","Approve certification readiness"]', '["no_wallet_write"]'),
('tpl_acad_02', 'ACAD_COHORT_LEAD', 'ACAD', 'Student Admissions & Instructor Coordinator', 'human', 3, 'ACAD_DEAN', '["hacos.workflows.execute","hacos.integrations.view"]', '["Manage student onboarding & cohort progress","Follow up stalled academy applications"]', '["pii_masked_logs"]'),
('tpl_acad_03', 'ACAD_TUTOR_AI', 'ACAD', 'Curriculum & Admissions Assistant (AI)', 'ai_employee', 4, 'ACAD_COHORT_LEAD', '["hacos.knowledge.read","hacos.integrations.view"]', '["Draft cohort study guides from published KB","Summarize admissions funnel metrics"]', '["no_grade_override","no_login"]'),
('tpl_api_01', 'API_HEAD', 'API', 'Head of API & Partner Integrations', 'human', 2, 'EXEC_COS', '["hacos.integrations.view","hacos.integrations.manage","hacos.commercial.manage"]', '["Govern partner webhooks & API client accounts","Coordinate external provider integrations"]', '["no_key_plaintext_log"]'),
('tpl_api_02', 'API_INTEGRATION_ENG', 'API', 'Partner Integration & Webhook Engineer', 'human', 3, 'API_HEAD', '["hacos.integrations.view","hacos.integrations.execute","hacos.developer.view"]', '["Validate webhook signatures & retries","Monitor adapter snapshot parity"]', '["no_prod_secret_leak"]'),
('tpl_api_03', 'API_MONITOR_AI', 'API', 'Integration Telemetry Analyst (AI)', 'ai_employee', 4, 'API_INTEGRATION_ENG', '["hacos.integrations.view","hacos.knowledge.read"]', '["Track adapter health & latency","Draft partner integration diagnostics"]', '["no_key_rotation","no_login"]');
