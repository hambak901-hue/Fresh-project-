# Area K — Central Task & Project Management Engine (`docs/hacos/task-management.md`)

**Status:** Phase B Architecture Design Specification

---

## 1. Purpose & Core Entities

HambakTech operates multi-step workflows spanning human staff, department heads, Chief of Staff, and AI employees. `HacosTaskService` provides a single unified orchestration engine across **Projects** (`hacos_projects`), **Tasks** (`hacos_tasks`), **Dependencies** (`hacos_task_dependencies`), **Comments** (`hacos_task_comments`), **Attachments** (`hacos_task_attachments`), and **AI Execution Runs** (`hacos_execution_runs`).

### 1.1 Supported Capabilities
- **Project Containers:** Group multi-department initiatives (e.g., `"Country Expansion: Ghana"`, `"NECO 2027 Readiness"`, `"Weekly FinOps Audit"`) with executive sponsor, target dates, and budget cap.
- **Task Metadata:** `id`, `task_code` (e.g., `TSK-2026-0041`), `project_id`, `origin_department_id`, `department_id` (owning dept), `country_code`, `title`, `description`, `priority` (`low|normal|high|critical`), `deadline_at`, `created_by_user_id`, `assignee_type` (`human|ai_employee|unassigned`), `assignee_user_id`, `assignee_ai_id`, `requires_approval`, `approval_id`, `completion_verification_mode` (`auto_schema|supervisor_review|ceo_signoff`).
- **DAG Dependencies:** `hacos_task_dependencies (task_id, depends_on_task_id, dependency_type)` prevents a dependent task from transitioning to `in_progress` until upstream tasks reach `verified` (with cycle detection on creation).
- **Comments & Attachments:** Scoped discussion threads (`hacos_task_comments`) and private-storage file references (`hacos_task_attachments` linking to `uploaded_documents` / outside-webroot encrypted storage, **never** raw web-accessible uploads).
- **Execution History:** Every AI attempt logs inputs, step trace summary, tool calls, token/cost usage, and deliverable output into `hacos_execution_runs`.

---

## 2. Task State Machine & Execution Workflow Diagram (Deliverable 7)

```mermaid
stateDiagram-v2
    [*] --> Draft : Created by Human / CoS / Cron
    Draft --> Queued : Submitted & Dependencies Validated
    Queued --> Blocked : Upstream Dependency Incomplete
    Blocked --> Queued : Upstream Dependency Verified

    Queued --> Assigned : Assigned to Human or Active AI Employee
    Assigned --> InProgress : Execution Started (Budget & RBAC Checked)

    InProgress --> AwaitingApproval : Tier 2/3/4 Action Requested
    AwaitingApproval --> InProgress : Approved (Valid Approval Token)
    AwaitingApproval --> Cancelled : Rejected / Expired Approval

    InProgress --> Failed : Max Retries / Hard Error / Budget Cap
    Failed --> Queued : Manual Requeue / Issue Fixed

    InProgress --> CompletedPendingVerify : Work Output Submitted
    CompletedPendingVerify --> Verified : Supervisor / Automated Check Passes
    CompletedPendingVerify --> InProgress : Verification Rejected (Revision Note)

    Verified --> Archived : Retention Period / Project Closed
    Draft --> Cancelled : Cancelled by Owner / CoS / CEO
    Assigned --> Cancelled : Cancelled by Owner / CoS / CEO
```

---

## 3. State Transition Rules & Verification Gates

1. **Valid Transitions Only (`HacosTaskService::transition()`):** State changes execute inside `Database::withTransaction()` checking explicit allowed `(from_state -> to_state)` edges and actor permissions.
2. **Mandatory Approval Coupling:** When an AI employee or human task reaches a restricted tool/action step, `HacosTaskService` atomically links `approval_id`, sets `status = 'awaiting_approval'`, and suspends execution until `HacosApprovalService` resolves the request.
3. **Completion Verification:**
   - Routine Tier 1 read/summary deliverables (`completion_verification_mode = auto_schema`) verify JSON schema, non-empty citations, and zero policy warnings before moving to `verified`.
   - Customer communications, code/config proposals, financial reconciliations, and Chief of Staff deliverables require explicit `supervisor_review` or `ceo_signoff` before marking `verified`.
4. **Deadlines & SLA Escalation:** Cron SLA scanner checks tasks where `deadline_at < NOW()` or stalled in `awaiting_approval` > SLA, triggering notifications to department head → Chief of Staff → CEO.

---

## 4. Component Quality Profile
- **Data Owned:** `hacos_projects`, `hacos_tasks`, `hacos_task_dependencies`, `hacos_task_comments`, `hacos_task_attachments`, `hacos_execution_runs`.
- **Permissions Required:** `hacos.tasks.read`, `hacos.tasks.create`, `hacos.tasks.assign`, `hacos.tasks.verify` (restricted from AI self-verifying its own restricted deliverable).
- **Error Handling & Scaling:** Optimistic `version` column prevents concurrent state overwrite races; indexed by `(department_id, status, deadline_at)` and `(assignee_ai_id, status)` for fast queue polling.
- **Testing & Monitoring:** Unit tests validate cycle detection on dependencies and illegal state jumps; dashboards monitor SLA breach %, backlog age, and task failure rates.
