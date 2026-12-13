# HAMBAKTECH — Database Architecture & Migration Ledger

**Engine:** MySQL `8.0.42` (`InnoDB`, `utf8mb4_unicode_ci`)  
**Access Layer:** `HambakTech\Core\Database` (PDO prepared statements, `withTransaction()`, `SELECT ... FOR UPDATE`)  
**Total HACOS Tables:** **120 additive `hacos_*` tables** (zero duplicate core wallet/ledger/user tables)

---

## 1. Core Authoritative Platform Tables (Reused Read-Only / Authoritative)

- **Identity & Sessions:** `users`, `user_profiles`, `user_sessions`, `roles`, `permissions`, `role_permissions`, `password_resets`, `mfa_challenges`, `user_mfa_configs`
- **Financial & Reconciliation (Single Source of Truth):** `wallet_ledger`, `transactions`, `accounting_entries`, `accounting_periodic_report_logs`, `financial_alerts`, `paystack_virtual_accounts`
- **Operational Services:** `providers`, `IntegrationProvider`, `service_availability_states`, `service_availability_incidents`, `neco_*`, `academy_*`, `printing_*`, `support_tickets`, `audit_logs`, `activity_footprints`, `system_settings`

---

## 2. Reversible HACOS Migration Inventory (`backend/database/migrations/`)

Every phase ships paired `*_upgrade.sql` and `*_rollback.sql` files compatible with MySQL 8.0 strict mode (using `INFORMATION_SCHEMA` + `PREPARE/EXECUTE` for column/index guards — never `ADD/DROP COLUMN IF EXISTS`) and mirrored in `backend/core/SchemaSync.php`:

| Migration Pair | Tables / Additions | Count |
|---|---|---|
| `2026_12_hacos_phase_c_foundation_*` | `hacos_departments`, `hacos_employee_roles`, `hacos_user_department_scopes`, `hacos_country_configs`, `hacos_audit_events` | 5 |
| `2026_12_hacos_phase_d_identity_access_*` | `hacos_ceo_appointments`, `hacos_user_role_assignments`, `hacos_user_permission_overrides`, `hacos_permission_history`, `hacos_session_policies`, `hacos_ai_identity_registry` | 6 |
| `2026_12_hacos_phase_e_org_ai_*` | `hacos_positions`, `hacos_human_employees`, `hacos_employee_transfers`, `hacos_ai_providers`, `hacos_ai_models`, `hacos_department_model_policies`, `hacos_ai_employees`, `hacos_ai_employee_permissions`, `hacos_ai_tools`, `hacos_ai_employee_tools`, `hacos_ai_tool_execution_logs`, `hacos_approvals`, `hacos_approval_history`, `hacos_budgets`, `hacos_ai_usage_logs`, `hacos_ai_task_runs` | 16 |
| `2026_12_hacos_phase_f_gateway_*` | `hacos_ai_provider_circuits`, `hacos_ai_gateway_jobs` | 2 |
| `2026_12_hacos_phase_g_model_routing_*` | `hacos_ai_routing_rules`, `hacos_budget_alerts`, `hacos_budget_reservations` + strict guards | 3 |
| `2026_12_hacos_phase_fg_commercial_*` | `hacos_provider_cost_snapshots`, `hacos_staff_model_assignments`, `hacos_commercial_services`, `hacos_commercial_pricing_versions`, `hacos_commercial_customer_overrides`, `hacos_commercial_authorizations`, `hacos_customer_api_accounts`, `hacos_customer_api_keys`, `hacos_customer_api_usage_logs` | 9 |
| `2026_12_hacos_developer_workforce_*` | `hacos_developer_tasks`, `hacos_developer_deployments`, `hacos_codebase_audits` | 3 |
| `2026_12_hacos_central_model_catalog_part2_4_*` | Capability verification, pricing lineage & 10-stage staff assignment columns | Ext |
| `2026_12_hacos_phase_h_knowledge_*` | `hacos_knowledge_documents`, `hacos_knowledge_versions`, `hacos_knowledge_chunks` (`FULLTEXT`), `hacos_knowledge_ingestion_jobs`, `hacos_knowledge_conflicts`, `hacos_knowledge_retrieval_logs` | 6 |
| `2026_12_hacos_phase_i_command_centre_*` | `hacos_cos_threads`, `hacos_cos_messages`, `hacos_executive_briefs`, `hacos_department_tasks`, `hacos_department_reports`, `hacos_executive_decisions`, `hacos_executive_alerts` | 7 |
| `2026_12_hacos_phase_j_tasks_projects_*` | `hacos_projects`, `hacos_project_tasks`, `hacos_project_task_dependencies`, `hacos_task_comments`, `hacos_task_verifications`, `hacos_task_ai_executions` | 6 |
| `2026_12_hacos_phase_k_departments_workflows_*` | `hacos_position_templates`, `hacos_department_workflows`, `hacos_workflow_steps`, `hacos_workflow_runs` | 4 |
| `2026_12_hacos_phase_l_business_integrations_*` | `hacos_business_integrations`, `hacos_business_integration_snapshots`, `hacos_integration_proposals` | 3 |
| `2026_12_hacos_phase_m_cs_intelligence_*` | `hacos_cs_ticket_triage`, `hacos_cs_reply_drafts`, `hacos_cs_escalations` | 3 |
| `2026_12_hacos_phase_n_finance_recon_*` | `hacos_finance_recon_runs`, `hacos_finance_discrepancies`, `hacos_finance_audit_briefs` | 3 |
| `2026_12_hacos_phase_o_dev_dept_*` | `hacos_dev_roles`, `hacos_dev_repositories`, `hacos_dev_change_requests`, `hacos_dev_change_reviews`, `hacos_dev_test_runs` + 11 task cols | 5 |
| `2026_12_hacos_phase_p_outbound_providers_*` | `hacos_outbound_providers`, `hacos_service_provider_routes`, `hacos_outbound_provider_logs`, `hacos_outbound_provider_proposals` | 4 |
| `2026_12_hacos_phase_q_public_api_*` | `hacos_public_api_apps`, `hacos_public_api_endpoints`, `hacos_public_api_requests`, `hacos_public_api_abuse_counters` | 4 |
| `2026_12_hacos_phase_r_dev_portal_*` | `hacos_developer_portal_profiles`, `hacos_developer_doc_feedback` | 2 |
| `2026_12_hacos_phase_s_commercial_billing_*` | `hacos_commercial_plans`, `hacos_commercial_subscriptions`, `hacos_billing_usage_records`, `hacos_commercial_invoices`, `hacos_commercial_invoice_items` | 5 |
| `2026_12_hacos_phase_t_reporting_automation_*` | `hacos_report_definitions`, `hacos_reports`, `hacos_automation_schedules`, `hacos_automation_workflows`, `hacos_automation_runs`, `hacos_job_dead_letters` | 6 |
| `2026_12_hacos_phase_u_security_compliance_*` | `hacos_security_events`, `hacos_privacy_data_flows`, `hacos_compliance_evidence`, `hacos_access_reviews`, `hacos_retention_requests` | 5 |
| `2026_12_hacos_phase_v_performance_resilience_*` | `hacos_resilience_drills`, `hacos_performance_benchmarks` + 4 composite indexes | 2 |
| `2026_12_hacos_phase_x_operations_*` | `hacos_ops_incidents`, `hacos_ops_postmortems`, `hacos_change_records`, `hacos_release_records`, `hacos_periodic_reviews` | 5 |
| `2026_12_hacos_phase_y_scale_multitenant_*` | `hacos_tenants`, `hacos_tenant_memberships`, `hacos_countries`, `hacos_tenant_country_pricing`, `hacos_mobile_devices`, `hacos_integration_contracts` | 6 |

*(Total across all HACOS phases: **120** `hacos_*` tables verified against `qfqzpeqx_staging` & `qfqzpeqx_stg_rb`.)*
