# HACOS Phase I — Chief of Staff & CEO Command Centre Architecture (`docs/hacos/command-centre-architecture.md`)

**Status:** Implemented, Type-Checked, Tested, and Deployed to Staging (`https://staging.hambaktech.com.ng`, `qfqzpeqx_staging`, MySQL `8.0.42`, PHP `8.3.37`)  
**Production Safety:** Production (`hambaktech.com.ng` / `qfqzpeqx_hambak`) untouched.

---

## 1. Architectural Role

Phase I delivers the executive operating layer specified in the HACOS Blueprint:
- **12 Appendix A Executive Widgets** aggregated directly from live verified MySQL tables (`users`, `transactions`, `manual_funding_requests`, `printing_orders`, `neco_registration_batches`, `hacos_departments`, `hacos_department_reports`, `hacos_department_tasks`, `hacos_executive_briefs`, `hacos_executive_alerts`, `hacos_executive_decisions`, `hacos_approvals`, `hacos_ai_usage_logs`, `hacos_budgets`, `hacos_knowledge_documents`, and `hacos_audit_events`).
- **Grounded Chief of Staff (CoS) Advisor** (`HacosCommandCentreService::sendMessage` / `server/services/hacosCommandCentreService.ts`) backed by live verified DB telemetry and fenced Phase H RAG excerpts (`<untrusted_knowledge_data>`).
- **Mandatory Missing-Data Disclosure & Zero-Hallucination Discipline**: Unconfigured metrics or absent text LLM models return `unavailable_disclosed` with deterministic telemetry synthesis and explicit `missing_data_gaps`, never fabricated numbers.
- **Hard Governance & Restricted-Action Refusal**: Prompts attempting direct wallet mutations (`wallet_mutation`), user/DB destruction (`user_data_destruction`), direct production deployment (`production_deploy`), credential disclosure (`secret_exfiltration`), or CEO/RBAC bypass (`governance_bypass`) are deterministically blocked before LLM invocation, recorded with `routing_mode = 'policy_refusal'` and `model_invocation_status = 'refused'`, and logged via `HacosFoundationService::appendAuditEvent()`.

## 2. Database Entities (7 Strictly Additive Tables)

Defined in `backend/database/migrations/2026_12_hacos_phase_i_command_centre_upgrade.sql`, mirrored in `SchemaSync::syncHacosPhaseICommandCentreSchema()`, and paired with `2026_12_hacos_phase_i_command_centre_rollback.sql`:
1. `hacos_cos_threads` — Executive conversation threads scoped by `department_scope`, `country_code`, and `brief_mode`.
2. `hacos_cos_messages` — Immutable user & CoS messages storing `verified_facts_json`, `missing_data_gaps_json`, `recommended_actions_json`, `citations_json`, `tool_trace_json`, and `model_invocation_status`.
3. `hacos_executive_briefs` — Daily, weekly, monthly, and ad-hoc executive briefs detecting missing department submissions across all 12 canonical departments (`EXEC`, `OPS`, `TECH`, `FIN`, `COMP`, `CS`, `MKT`, `ACAD`, `LEGAL`, `HR`, `BI`, `SEC`).
4. `hacos_department_tasks` — Cross-department executive tasks with escalation transitions and optional linked `approval_id`.
5. `hacos_department_reports` — Structured department status reports (`green`, `amber`, `red` risk status). `red` submissions automatically raise an `hacos_executive_alerts` record.
6. `hacos_executive_decisions` — Recorded governance decisions with `payload_snapshot_json`, `approval_id` binding verified via `HacosApprovalService::assertExecutableApproval()` (SHA-256 payload digest + `action_type` check), and CEO authority enforcement for `critical` risk decisions.
7. `hacos_executive_alerts` — Centralized executive escalation & alert inbox supporting `acknowledge` and `resolve` workflows.

## 3. Feature Flags & Boundaries

- `subsections.command_centre`: `true` (CEO-toggleable)
- `future_phases.ceo_command_centre`: `true` (CEO-toggleable)
- `future_phases.task_orchestration` & `future_phases.cron_worker`: remain hard-locked `false` (`422 FUTURE_PHASE_UNAVAILABLE`) to prevent unattended autonomous background loops.
