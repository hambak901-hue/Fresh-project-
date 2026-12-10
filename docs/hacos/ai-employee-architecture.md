# Area C — AI Employee Architecture (`docs/hacos/ai-employee-architecture.md`)

**Status:** Phase E Implemented Locally (`HacosAiEmployeeService`, `HacosToolRegistryService`, `HacosBudgetUsageService`, `hacos_ai_employees`, `hacos_ai_employee_permissions`, `hacos_ai_employee_tools`, `hacos_ai_task_runs`; `login_blocked = 1` enforced; background cron scheduling remains Phase F)

---

## 1. Reusable AI Employee Model

An AI Employee in HACOS is **not** a human user account in `users` and **never** holds a JWT browser session or direct database credentials. Instead, it is a strictly typed, database-backed digital worker profile stored in `hacos_ai_employees` and executed exclusively by the server-side `HacosAgentOrchestrator` under backend policy controls.

### 1.1 Mandatory 17-Attribute Data Contract

| # | Attribute | Storage Column / Relation | Description & Governance Constraint |
|---|---|---|---|
| 1 | **Unique Employee ID** | `hacos_ai_employees.id` (`VARCHAR(36)` UUID) + `employee_code` (e.g., `AI-FIN-REC-01`) | Immutable identifier referenced in all tasks, runs, usage logs, approvals, and audit trails. |
| 2 | **Name & Job Title** | `display_name`, `job_title` | Clear non-human corporate designation (e.g., `"FinOps Reconciliation Analyst (AI)"`). Never impersonates a real human or customer. |
| 3 | **Department** | `department_id` (FK → `hacos_departments.id`), `country_scope` | Binds default data/knowledge/task visibility strictly to assigned department & countries. |
| 4 | **Job Description** | `job_description`, `system_instruction_template` | Versioned operational charter defining mission, tone, refusal boundaries, and citation requirements. |
| 5 | **Supervisor** | `supervisor_user_id` (FK → `users.id`) and optional `supervisor_ai_id` | Every AI employee MUST trace upward to an accountable **human** supervisor/department head (plus Chief of Staff oversight). |
| 6 | **Responsibilities** | `responsibilities_json` | Explicit structured list of repeatable duties used by Task Routing & KPI scoring. |
| 7 | **Assigned Model** | `primary_model_id` & `fallback_model_id` (FK → `hacos_ai_models.id`) | Assigned via `hacos_employee_model_assignments`; zero hardcoded model strings. |
| 8 | **Provider** | Derived from `hacos_ai_models.provider_id` (`hacos_ai_providers`) | Decoupled via `AiProviderGateway`; failover allowed only to pre-approved capability-matched models. |
| 9 | **Permitted Tools** | `hacos_employee_tools` join table (`tool_key`, `max_calls_per_run`, `requires_approval`) | Strict allowlist enforced by `HacosToolGatewayService`. Unlisted tools fail closed (`403 TOOL_NOT_PERMITTED`). |
| 10 | **Permission Scope** | `hacos_employee_permissions` + `permission_tier` (`read_only` / `draft_only` / `supervised_ops`) | Explicit capability ceiling; cannot exceed its department's ceiling or grant itself new rights. |
| 11 | **Knowledge Access** | `knowledge_scopes_json` (`department_ids`, `max_classification`, `country_codes`) | Enforces RAG document & read-only SQL view filtering before prompt assembly. |
| 12 | **Budget Limits** | `daily_budget_usd`, `monthly_budget_usd`, `max_cost_per_run_usd` | Enforced pre-call & post-call in `hacos_budgets`; auto-pauses employee at 100% cap and alerts Finance/CoS at 80%. |
| 13 | **Execution Limits** | `max_tokens_per_run`, `max_tool_calls_per_run`, `max_steps_per_run`, `timeout_seconds`, `max_daily_runs` | Hard PHP runtime circuit breakers preventing infinite loops or runaway token bills. |
| 14 | **Reporting Schedule** | `reporting_schedule_cron` / `cadence` (`daily`, `weekly`, `on_task`, `on_incident`) | Defines automated summary report cadence to supervisor & Chief of Staff. |
| 15 | **Escalation Rules** | `escalation_policy_json` (`confidence_threshold`, `on_approval_needed`, `on_error_streak`, `target_role`) | Deterministic triggers for pausing and handing off to human supervisor, CoS, Compliance, or CEO. |
| 16 | **Active/Inactive Status** | `status` (`active`, `paused`, `suspended`, `budget_locked`, `retired`) | Suspended or budget-locked employees are blocked immediately at dispatch time. |
| 17 | **Performance Metrics** | `hacos_employee_metrics_daily` (aggregated) | Completion rate, SLA adherence, approval pass rate, escalation rate, avg latency, cost per task, error rate. |

---

## 2. AI Employee Lifecycle & Execution Diagram (Deliverable 4)

```mermaid
stateDiagram-v2
    [*] --> IdleActive : Provisioned & Approved (status=active)
    IdleActive --> IntakeValidation : Task Assigned (Manual / CoS / Cron)

    state IntakeValidation {
        [*] --> CheckStatusAndBudget
        CheckStatusAndBudget --> CheckPermissions : Status=active & Budget OK
        CheckStatusAndBudget --> EscalatedOrBlocked : Suspended / Over Budget
    }

    IntakeValidation --> ContextAssembly : Validated
    state ContextAssembly {
        [*] --> LoadCharter
        LoadCharter --> RetrieveScopedKnowledge : Retrieve RAG + Read-Only SQL Facts
        RetrieveScopedKnowledge --> FenceUntrustedData : Wrap Docs/Inputs as Untrusted Context
    }

    ContextAssembly --> ReasoningStep : Call AiProviderGateway (Primary/Fallback Model)
    ReasoningStep --> ToolPolicyCheck : Model Requests Tool Call
    ReasoningStep --> OutputVerification : Model Returns Draft / Report / Answer

    state ToolPolicyCheck {
        [*] --> ValidateAllowlistAndArgs
        ValidateAllowlistAndArgs --> ExecuteReadOrSafeTool : Tier 1 Permitted
        ValidateAllowlistAndArgs --> AwaitHumanApproval : Tier 2/3/4 Approval Required
        ValidateAllowlistAndArgs --> RejectedAndAudited : Denied / Injection Attempt
    }

    ExecuteReadOrSafeTool --> ReasoningStep : Observation Fed Back (Step <= max_steps)
    AwaitHumanApproval --> ReasoningStep : Approved + Valid Approval Token
    AwaitHumanApproval --> EscalatedOrBlocked : Rejected / Expired

    OutputVerification --> CompletedAndReported : Passes Schema & Citation Check
    OutputVerification --> EscalatedOrBlocked : Low Confidence / Error Streak

    CompletedAndReported --> IdleActive : Update Metrics & Audit Chain
    EscalatedOrBlocked --> IdleActive : Supervisor / CoS Resolution
```

---

## 3. Assignment, Execution, Communication, Reporting & Escalation Flow

### 3.1 Receiving Assignments
1. **Task Sources:** Human CEO/Chief of Staff/Department Head assignment via UI, cross-department workflow task, or scheduled cron trigger (e.g., daily morning Finance reconciliation summary).
2. **Pre-Flight Guard:** `HacosAgentOrchestrator` verifies:
   - Employee `status === 'active'`.
   - Department & model status are `active`.
   - Daily and monthly USD/NGN budget limits have remaining headroom.
   - Task permissions fall inside the employee's `hacos_employee_permissions` ceiling.

### 3.2 Executing Tasks Safely
1. **Prompt Construction:** Combines immutable system charter + explicit JSON tool schemas + department/country context + fenced untrusted context (`<untrusted_document id="..." classification="...">...</untrusted_document>`).
2. **Bounded ReAct / Plan-Execute Loop:** Each step calls `AiProviderGateway`, decrements `max_steps_per_run` and `max_tokens_per_run`, and logs `hacos_execution_runs` + `hacos_ai_usage_logs`.
3. **Tool Mediation:** Every tool call is parsed strictly as JSON and routed through `HacosToolGatewayService`:
   - *Tier 1 (Independent Read/Draft):* Executes immediately (e.g., `fetch_bi_summary`, `search_dept_knowledge`, `draft_task_note`).
   - *Tier 2–4 (Restricted Mutation/External Action):* Automatically pauses the run in `awaiting_approval`, emits a `hacos_approvals` record, notifies the designated human/CEO approver, and halts until signed approval is granted.

### 3.3 Communicating, Reporting & Escalating
- **Inter-Actor Communication:** AI employees communicate strictly through structured artifacts—task comments (`hacos_task_comments`), department briefings (`hacos_reports`), approval requests (`hacos_approvals`), and escalation tickets—never via ad-hoc external emails or unmoderated customer chat.
- **Reporting:** Each run records deliverables with mandatory source citations (`document_id@version` or `service_metric_timestamp`). Scheduled runs feed department daily/weekly rollups consumed by the Chief of Staff.
- **Deterministic Escalation Triggers:**
  1. **Budget Breach (80% warn / 100% hard stop)** → Finance + CoS + Supervisor.
  2. **Confidence < Threshold or Missing Evidence** → Human Supervisor review.
  3. **Restricted Action Triggered** → Approval Workflow (`hacos_approvals`).
  4. **Suspected Prompt Injection / Tool Policy Violation** → Immediate run abort + `SecurityControlService` / Compliance alert.
  5. **Provider/Tool Consecutive Failures (≥ 3)** → Tech Operations + CoS alert.

---

## 4. Quality & Operational Controls
- **Data Owned:** `hacos_ai_employees`, `hacos_employee_tools`, `hacos_employee_permissions`, `hacos_execution_runs`, `hacos_employee_metrics_daily`.
- **Error Handling:** Fail-closed on missing permissions, schema parse failures, or budget exhaustion; retry transient AI HTTP timeouts once via gateway before fallback model or escalation.
- **Testing & Monitoring:** Every AI employee profile passes a sandboxed dry-run prompt-injection & permission-boundary check (`run_dry_eval`) before moving from `paused` to `active`. Live dashboards track cost/run, tool denial counts, and approval acceptance rates.
