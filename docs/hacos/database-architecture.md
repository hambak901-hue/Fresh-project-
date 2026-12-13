# Area R — MySQL 8.0 Database Architecture (`docs/hacos/database-architecture.md`)

**Status:** Phases C–I Applied & SchemaSync-Verified on Staging (`qfqzpeqx_staging`, **285 tables**, MySQL `8.0.42`) and Upgrade/Rollback Tested on Disposable DB (`qfqzpeqx_stg_rb`); `task_orchestration` and `cron_worker` background loops remain hard-locked (`false`); Production (`qfqzpeqx_hambak`) strictly untouched.

---

## 1. Compatibility & Reuse Verification

- **Verified Existing Engine:** MySQL `8.0.42`, `InnoDB`, `utf8mb4` / `utf8mb4_unicode_ci`, UUID `VARCHAR(36)` / `VARCHAR(64)` primary keys, JSON columns, explicit composite indexes.
- **Verified Existing Tables Reused Directly (No Duplication):**
  - `users`, `user_profiles`, `user_sessions`, `roles`, `permissions`, `role_permissions` (human auth, token versioning, session revocation, & base RBAC)
  - `system_settings` (global config keys, `hacos_feature_flags`, & VAPID keys)
  - `audit_logs`, `activity_footprints` (platform audit & footprint trails)
  - `notifications`, `customer_messages`, `push_subscriptions`, `push_delivery_logs`, `email_logs`, `sms_logs` (notification transport & delivery history)
  - `providers`, `IntegrationProvider`, `service_availability_states`, `service_availability_incidents`, `financial_alerts`, `accounting_entries`, `accounting_periodic_report_logs`, `uploaded_documents` (read-only operational sources & file vault registry)
- **Additive Phase C Tables Implemented:** `hacos_departments`, `hacos_employee_roles`, `hacos_user_department_scopes`, `hacos_country_configs`, `hacos_audit_events`.
- **Additive Phase D Tables Implemented:** `hacos_ceo_appointments`, `hacos_user_role_assignments`, `hacos_user_permission_overrides`, `hacos_permission_history`, `hacos_session_policies`, `hacos_ai_identity_registry`.
- **Additive Phase E Tables Implemented:** `hacos_positions`, `hacos_human_employees`, `hacos_employee_transfers`, `hacos_ai_providers`, `hacos_ai_models`, `hacos_department_model_policies`, `hacos_ai_employees`, `hacos_ai_employee_permissions`, `hacos_ai_tools`, `hacos_ai_employee_tools`, `hacos_ai_tool_execution_logs`, `hacos_approvals`, `hacos_approval_history`, `hacos_budgets`, `hacos_ai_usage_logs`, `hacos_ai_task_runs` (plus `hacos_departments.status` expanded to `active|paused|disabled`).
- **Additive Phase F & G + Commercial + Developer Workforce Tables Implemented:** `hacos_ai_provider_circuits`, `hacos_ai_gateway_jobs`, `hacos_ai_routing_rules`, `hacos_budget_alerts`, `hacos_budget_reservations`, `hacos_provider_cost_snapshots`, `hacos_staff_model_assignments`, `hacos_commercial_services`, `hacos_commercial_pricing_versions`, `hacos_commercial_customer_overrides`, `hacos_customer_api_accounts`, `hacos_customer_api_keys`, `hacos_customer_api_usage_logs`, and Developer Workforce tables (`SchemaSync` synced to 272 baseline tables on staging).
- **Additive Central Model Catalog Part 2–4 Columns (`2026_12_hacos_central_model_catalog_part2_4_upgrade.sql`):** MySQL `8.0.42` `INFORMATION_SCHEMA` + `PREPARE/EXECUTE` guarded additions on `hacos_ai_models`, `hacos_ai_usage_logs`, `hacos_ai_gateway_jobs`, and `hacos_staff_model_assignments` verified on `qfqzpeqx_stg_rb` & `qfqzpeqx_staging`.
- **Additive Phase H Corporate Knowledge Tables (`2026_12_hacos_phase_h_knowledge_upgrade.sql`, +6 tables -> 278):** `hacos_knowledge_documents`, `hacos_knowledge_versions`, `hacos_knowledge_chunks` (`FULLTEXT KEY idx_hkc_text`), `hacos_knowledge_ingestion_jobs`, `hacos_knowledge_conflicts`, and `hacos_knowledge_retrieval_logs`.
- **Additive Phase I Chief of Staff & CEO Command Centre Tables (`2026_12_hacos_phase_i_command_centre_upgrade.sql`, +7 tables -> 285):** `hacos_cos_threads`, `hacos_cos_messages`, `hacos_executive_briefs`, `hacos_department_tasks`, `hacos_department_reports`, `hacos_executive_decisions`, and `hacos_executive_alerts`.
- **Autonomous Worker Queue / Cron Tables (Locked):** `hacos_jobs`, `hacos_job_dead_letters`, `hacos_worker_heartbeats` remain unapplied while `task_orchestration` and `cron_worker` stay disabled.


---

## 2. Database Entity-Relationship Diagram (Deliverable 10)

```mermaid
erDiagram
    USERS ||--o{ HACOS_DEPARTMENTS : "leads (head_user_id)"
    USERS ||--o{ HACOS_AI_EMPLOYEES : "supervises (supervisor_user_id)"
    HACOS_DEPARTMENTS ||--o{ HACOS_AI_EMPLOYEES : "contains"
    HACOS_DEPARTMENTS ||--o{ HACOS_PROJECTS : "owns"
    HACOS_DEPARTMENTS ||--o{ HACOS_TASKS : "owns"
    HACOS_DEPARTMENTS ||--o{ HACOS_KNOWLEDGE_DOCUMENTS : "scopes"
    HACOS_DEPARTMENTS ||--o{ HACOS_BUDGETS : "allocates"

    HACOS_AI_EMPLOYEES ||--o{ HACOS_EMPLOYEE_ROLES : "assigned"
    HACOS_AI_EMPLOYEES ||--o{ HACOS_EMPLOYEE_PERMISSIONS : "capped_by"
    HACOS_AI_EMPLOYEES ||--o{ HACOS_EMPLOYEE_TOOLS : "allowlisted"
    HACOS_AI_EMPLOYEES ||--o{ HACOS_EMPLOYEE_MODEL_ASSIGNMENTS : "bound_to"
    HACOS_AI_EMPLOYEES ||--o{ HACOS_EXECUTION_RUNS : "executes"

    HACOS_INTEGRATION_REGISTRY ||--o{ HACOS_AI_MODELS : "aliases_or_config"
    HACOS_AI_PROVIDERS ||--o{ HACOS_AI_MODELS : "hosts"
    HACOS_AI_MODELS ||--o{ HACOS_EMPLOYEE_MODEL_ASSIGNMENTS : "primary_or_fallback"
    HACOS_AI_MODELS ||--o{ HACOS_AI_USAGE_LOGS : "metered_in"

    HACOS_KNOWLEDGE_DOCUMENTS ||--o{ HACOS_KNOWLEDGE_CHUNKS : "splits_into"

    HACOS_PROJECTS ||--o{ HACOS_TASKS : "groups"
    HACOS_TASKS ||--o{ HACOS_TASK_DEPENDENCIES : "depends_on"
    HACOS_TASKS ||--o{ HACOS_EXECUTION_RUNS : "runs"
    HACOS_TASKS ||--o{ HACOS_APPROVALS : "gated_by"
    HACOS_APPROVALS ||--o{ HACOS_APPROVAL_HISTORY : "audits"

    HACOS_AI_EMPLOYEES ||--o{ HACOS_AI_USAGE_LOGS : "consumes"
    HACOS_EXECUTION_RUNS ||--o{ HACOS_AUDIT_EVENTS : "traces"
    HACOS_APPROVALS ||--o{ HACOS_AUDIT_EVENTS : "authorizes"
    HACOS_DEPARTMENTS ||--o{ HACOS_REPORTS : "submits"
```

---

## 3. Proposed Tables Summary (All 20 Required Entities + Support Tables)

| # | Table Name | Purpose & Ownership | Key Fields, Constraints & Indexes |
|---|---|---|---|
| 1 | `hacos_departments` | 12 corporate units + future country/tenant expansions | `id` (PK), `tenant_id`, `country_code`, `dept_code` (`UNIQUE(tenant_id,country_code,dept_code)`), `name`, `mission`, `head_user_id` (FK `users.id`), `parent_dept_id`, `is_independent_oversight` (`TINYINT(1)`), `status`. |
| 2 | `hacos_ai_employees` | Reusable AI worker profiles (never in `users`) | `id` (PK), `employee_code` (`UNIQUE`), `display_name`, `job_title`, `department_id` (FK), `supervisor_user_id` (FK `users.id`), `job_description`, `responsibilities_json`, `knowledge_scopes_json`, `budget_daily_usd`, `budget_monthly_usd`, `max_steps_per_run`, `max_tokens_per_run`, `max_tool_calls_per_run`, `reporting_schedule`, `escalation_policy_json`, `status` (`active|paused|suspended|budget_locked|retired`). |
| 3 | `hacos_employee_roles` | Canonical governance role definitions & AI role templates | `id` (PK), `role_slug` (`UNIQUE`), `actor_class` (`human|ai_employee`), `description`, `default_permissions_json`, `is_system_locked`. |
| 4 | `hacos_employee_permissions` | Explicit per-employee permission ceiling | `id` (PK), `employee_id` (FK), `permission_key`, `scope_json`, `granted_by_user_id`, `approval_id`; `UNIQUE(employee_id, permission_key)`. |
| 5 | `hacos_employee_tools` | Strict tool allowlist per AI employee | `id` (PK), `employee_id` (FK), `tool_key`, `max_calls_per_run`, `requires_approval_tier` (`1|2|3|4`), `param_constraints_json`, `is_active`; `UNIQUE(employee_id, tool_key)`. |
| 6 | `hacos_ai_providers` | Centralized AI vendor registry (`Runware`, `Gemini`, `OpenAI`, `Anthropic`, etc.) | `id` (PK), `provider_code` (`UNIQUE`), `display_name`, `base_url`, `modalities_json`, `auth_mode`, `api_key_encrypted` (`TEXT`, AES-256-CBC), `env_key_ref`, `rpm_limit`, `tpm_limit`, `timeout_sec`, `data_retention_policy`, `health_status`, `status`. |
| 7 | `hacos_ai_models` | Admin-managed AI model catalogue & verified pricing | `id` (PK), `provider_id` (FK), `provider_model_id`, `display_name`, `category` (`text|image|audio_tts|audio_stt|embedding|multimodal`), `capabilities_json`, `context_window_tokens`, `max_input_tokens`, `max_output_tokens`, `pricing_unit`, `input_cost_usd` (`DECIMAL(12,6)`), `output_cost_usd` (`DECIMAL(12,6)`), `unit_cost_usd` (`DECIMAL(12,6)`), `pricing_verified_at`, `allowed_department_ids_json`, `max_classification`, `availability_status`, `status`; `UNIQUE(provider_id, provider_model_id)`. |
| 8 | `hacos_employee_model_assignments` | Decoupled primary/fallback model bindings per employee | `id` (PK), `employee_id` (FK), `task_category`, `primary_model_id` (FK), `fallback_model_id` (FK), `temperature`, `max_tokens_override`, `is_active`; `UNIQUE(employee_id, task_category)`. |
| 9 | `hacos_knowledge_documents` | Metadata & governance for corporate docs/SOPs/manuals | `id` (PK), `doc_code`, `version`, `tenant_id`, `country_code`, `department_id` (FK), `classification` (`public|internal|confidential|restricted`), `title`, `source_type`, `storage_ref` (private vault), `source_checksum` (`CHAR(64)`), `owner_user_id`, `approved_by_user_id`, `review_due_at`, `expires_at`, `status` (`draft|pending_review|published|expired|archived`); `UNIQUE(doc_code, version)`. |
| 10 | `hacos_knowledge_chunks` | Indexed chunks + MySQL FULLTEXT + float32 embedding blobs | `id` (PK), `document_id` (FK `ON DELETE CASCADE`), `chunk_index`, `heading_path`, `content_text` (`LONGTEXT`), `token_count`, `embedding_model_id`, `embedding_dim`, `embedding_blob` (`MEDIUMBLOB`), `FULLTEXT idx_hkc_text (content_text)`, `INDEX idx_hkc_doc (document_id, chunk_index)`. |
| 11 | `hacos_projects` | Multi-department projects & country initiatives | `id` (PK), `project_code` (`UNIQUE`), `tenant_id`, `country_code`, `title`, `owner_dept_id`, `sponsor_user_id`, `budget_usd`, `target_date`, `status`, `created_at`. |
| 12 | `hacos_tasks` | Central task engine (human + AI + dependencies + SLAs) | `id` (PK), `task_code` (`UNIQUE`), `project_id` (nullable FK), `origin_dept_id`, `department_id` (FK), `country_code`, `title`, `description`, `priority`, `status` (10 states), `assignee_type`, `assignee_user_id`, `assignee_ai_id`, `approval_id`, `verification_mode`, `deadline_at`, `version`, `INDEX idx_ht_dept_status (department_id, status, deadline_at)`. |
| 13 | `hacos_task_dependencies` | Directed acyclic task dependency edges | `task_id` (FK), `depends_on_task_id` (FK), `dependency_type` (`blocks|informs`); `PRIMARY KEY(task_id, depends_on_task_id)`. |
| 14 | `hacos_approvals` | 4-tier approval gate state & payload lock | `id` (PK), `approval_code` (`UNIQUE`), `tier` (`TINYINT`), `action_type`, `resource_type`, `resource_id`, `payload_snapshot_json`, `payload_sha256` (`CHAR(64)`), `requested_by_type`, `requested_by_id`, `required_role`, `status` (`pending|approved|rejected|expired|cancelled|consumed`), `decided_by_user_id` (FK `users.id`), `mfa_verified_at`, `expires_at`, `consumed_at`; `INDEX idx_ha_status_tier (status, tier, expires_at)`. |
| 15 | `hacos_approval_history` | Immutable state transitions on every approval | `id` (PK), `approval_id` (FK), `from_status`, `to_status`, `actor_user_id`, `note`, `created_at`. |
| 16 | `hacos_audit_events` | Tamper-evident hash-chained HACOS governance audit log | `seq_no` (`BIGINT AUTO_INCREMENT UNIQUE`), `id` (PK), `actor_type`, `employee_id`, `human_user_id`, `department_id`, `country_code`, `action`, `resource_type`, `resource_id`, `request_id`, `approval_id`, `before_after_diff_json`, `result_status`, `ip_address`, `provider_id`, `model_id`, `prev_hash` (`CHAR(64)`), `event_hash` (`CHAR(64)`), `created_at_utc`; `INDEX idx_hae_req (request_id)`, `INDEX idx_hae_emp_time (employee_id, created_at_utc)`. |
| 17 | `hacos_notification_deliveries` | Multi-channel HACOS alert tracking & retry state | `id` (PK), `dedup_key` (`UNIQUE`), `event_type`, `recipient_user_id`, `channel` (`in_app|email|web_push`), `status` (`pending|sent|retrying|failed`), `attempts`, `next_retry_at`, `error_summary`. |
| 18 | `hacos_reports` | Immutable snapshots of Daily/Weekly/Monthly/Incident reports | `id` (PK), `report_key` (`UNIQUE`), `report_type`, `department_id`, `country_code`, `period_start`, `period_end`, `timezone`, `summary_md`, `metrics_snapshot_json`, `generated_by_actor`, `created_at`. |
| 19 | `hacos_budgets` | Dept, Project & AI Employee daily/monthly spend caps | `id` (PK), `scope_type` (`company|country|department|project|ai_employee`), `scope_id`, `period_type` (`daily|monthly`), `period_key`, `currency_code`, `limit_usd` (`DECIMAL(12,2)`), `spent_usd` (`DECIMAL(12,4)`), `hard_stop_enabled`, `alert_80_sent_at`, `locked_at`; `UNIQUE(scope_type, scope_id, period_type, period_key)`. |
| 20 | `hacos_ai_usage_logs` | Token, media unit, FX & cost ledger per AI gateway call | `id` (PK), `request_id`, `run_id`, `employee_id`, `department_id`, `country_code`, `provider_id`, `model_id`, `capability`, `input_tokens`, `output_tokens`, `media_units`, `cost_usd` (`DECIMAL(12,6)`), `fx_rate_applied`, `cost_local` (`DECIMAL(14,4)`), `currency_code`, `latency_ms`, `http_status`, `status`, `created_at`; `INDEX idx_haul_emp_time (employee_id, created_at)`. |
| 21 | `hacos_integration_registry` | Unified non-secret metadata view linking HACOS tools & existing operational vendors | `id` (PK), `integration_code` (`UNIQUE`), `domain` (`telecom|identity|payment|ai|comms`), `existing_provider_id` (nullable link to `providers`/`hacos_ai_providers`), `country_code`, `capabilities_json`, `sla_tier`, `status`. |
| 22 | `hacos_execution_runs` & `hacos_jobs` | AI step-by-step execution trace + MySQL background job & DLQ queue (`hacos_job_dead_letters`) | `hacos_execution_runs`: `id`, `task_id`, `employee_id`, `status`, `steps_taken`, `total_tokens`, `total_cost_usd`, `output_summary`, `error_code`, `started_at`, `finished_at`. `hacos_jobs`: `id`, `job_type`, `payload_json`, `status`, `attempts`, `available_at`, `locked_by`, `locked_until`. |
| — | *Support Tables* | `hacos_country_configs`, `hacos_task_comments`, `hacos_task_attachments`, `hacos_worker_heartbeats` | Support multi-country packs, threaded discussions, private attachment metadata, and cron/worker health monitoring. |
| 23 | **Phase O Dev Dept (`5` Tables + `hacos_developer_tasks` ext)** | `hacos_dev_roles`, `hacos_dev_repositories`, `hacos_dev_change_requests`, `hacos_dev_change_reviews`, `hacos_dev_test_runs` | `2026_12_hacos_phase_o_dev_dept_upgrade.sql` / `SchemaSync::syncHacosPhaseODevDeptSchema()`. Models 12 engineering roles, branch protections, PR diffs/rollback plans, anti-self-review human reviews, 10-category test execution ledger, and 11 Phase J linkage/defect columns on `hacos_developer_tasks`. |
| 24 | **Phase P Outbound Providers (`4` Tables)** | `hacos_outbound_providers`, `hacos_service_provider_routes`, `hacos_outbound_provider_logs`, `hacos_outbound_provider_proposals` | `2026_12_hacos_phase_p_outbound_providers_upgrade.sql` / `SchemaSync::syncHacosPhasePOutboundProvidersSchema()`. Stores 9 seeded outbound vendor configurations, AEAD HKDF+AES-256-GCM credentials, prioritized service failover routes, idempotency-indexed scrubbed logs, and Tier 3/4 governance proposals. |
| 25 | **Phases J–N (`19` Tables)** | `hacos_projects`, `hacos_project_tasks`, `hacos_project_task_dependencies`, `hacos_task_comments`, `hacos_task_verifications`, `hacos_task_ai_executions`, `hacos_position_templates`, `hacos_department_workflows`, `hacos_workflow_steps`, `hacos_workflow_runs`, `hacos_business_integrations`, `hacos_business_integration_snapshots`, `hacos_integration_proposals`, `hacos_cs_*` (3), `hacos_finance_*` (3) | `phase_j` .. `phase_n` migrations + `SchemaSync::syncHacosPhaseJ..N*`. Covers DAG dependency cycle blocks, 40 role templates, 8 read-only PII-masked domain snapshots, CS triage/drafts, and finance discrepancy reconciliation. |
| 26 | **Phases Q–S Public API, Dev Portal & Billing (`11` Tables)** | `hacos_public_api_apps`, `hacos_public_api_endpoints`, `hacos_public_api_requests`, `hacos_public_api_abuse_counters`, `hacos_developer_portal_profiles`, `hacos_developer_doc_feedback`, `hacos_commercial_plans`, `hacos_commercial_subscriptions`, `hacos_billing_usage_records`, `hacos_commercial_invoices`, `hacos_commercial_invoice_items` | `phase_q` .. `phase_s` migrations + `SchemaSync::syncHacosPhaseQ..S*`. Fail-closed consumer API keys/CIDR/quotas, portal profiles, dynamic OpenAPI 3.1, and 5-part rating/invoicing without duplicate wallets. |
| 27 | **Phases T–X Reporting, Security, Resilience & Ops (`18` Tables + `4` Indexes)** | `hacos_report_definitions`, `hacos_reports`, `hacos_automation_schedules`, `hacos_automation_workflows`, `hacos_automation_runs`, `hacos_job_dead_letters`, `hacos_security_events`, `hacos_privacy_data_flows`, `hacos_compliance_evidence`, `hacos_access_reviews`, `hacos_retention_requests`, `hacos_resilience_drills`, `hacos_performance_benchmarks`, `hacos_ops_incidents`, `hacos_ops_postmortems`, `hacos_change_records`, `hacos_release_records`, `hacos_periodic_reviews` | `phase_t` .. `phase_x` migrations + `SchemaSync::syncHacosPhaseT..X*`. Includes 4 `INFORMATION_SCHEMA`-guarded composite Phase V indexes (`idx_hae_country_status_time`, `idx_hap_status_tier_created`, `idx_har_dept_status_created`, `idx_hse_dept_status_created`). |
| 28 | **Phase Y Scale, Multi-Tenant, Countries & Mobile v1 (`6` Tables)** | `hacos_tenants`, `hacos_tenant_memberships`, `hacos_countries`, `hacos_tenant_country_pricing`, `hacos_mobile_devices`, `hacos_integration_contracts` | `2026_12_hacos_phase_y_scale_multitenant_upgrade.sql` / `SchemaSync::syncHacosPhaseYScaleMultitenantSchema()`. Total across C–Y: **120** `hacos_*` tables verified on `qfqzpeqx_staging` & `qfqzpeqx_stg_rb`. |

