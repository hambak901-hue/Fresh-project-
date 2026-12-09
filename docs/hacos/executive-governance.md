# Areas D, E & F — Executive Governance, CEO Authority, Chief of Staff & Reporting Architecture (`docs/hacos/executive-governance.md`)

**Status:** Phase B Architecture + Phase D CEO Governance Implemented Locally

---

## 1. CEO Authority Structure (Area D)

### 1.1 Constitutional Principles
1. **Supreme Authority & Multi-CEO Support (Phase D):** Primary CEO authority bootstraps from active `users.role = 'superadmin'` into `hacos_ceo_appointments` (`appointment_type = 'bootstrap_superadmin'`, `is_primary = 1`, `country_code = '*'`). Only the Primary Super Admin CEO can appoint or revoke additional `appointed_ceo` or country-scoped `regional_ceo` executives (`POST /api/v1/hacos/identity/ceo/appoint` / `DELETE /api/v1/hacos/identity/ceo/:id`), and the last active primary CEO can never be revoked or self-demoted.
2. **Single Chain of Executive Accountability:** Every human department head and every AI employee reports upward through a department supervisor → Chief of Staff → CEO (with **Compliance & Risk / Auditors** retaining an independent direct escalation line to the CEO so compliance incidents cannot be suppressed).
3. **Immutable AI Subordination:**
   - No AI employee (including the AI Chief of Staff assistant) can override a CEO decision, modify CEO-locked policies, or re-open a CEO-rejected approval.
   - No AI employee can expand its own `permission_scope`, tool allowlist, budget ceiling, or model assignment.
   - No department or Chief of Staff can bypass mandatory Tier 3 (Human) or Tier 4 (CEO) approval gates.

---

## 2. CEO & Chief of Staff Authority Diagram (Deliverable 3)

```mermaid
flowchart TB
    CEO["SUPREME AUTHORITY: CEO (Human SuperAdmin + Step-Up MFA)\n- Final Approvals (Tier 4)\n- Strategic Directives & Policy Locks\n- Production / Financial / Permission Sovereignty"]

    CoS["CHIEF OF STAFF (Central Coordination & Intelligence Hub)\n- Coordinates 12 Departments\n- Tracks Directives, Deadlines & SLAs\n- Synthesizes Briefings & Recommendations\nCANNOT: Override CEO, Approve Money/Prod/RBAC"]

    COMP_IND["INDEPENDENT OVERSIGHT: Compliance & Auditors\n- Unfiltered Read Access to Audit Logs\n- Direct Escalation Channel to CEO"]

    CEO ==>|"Directives, Overrides, Tier 4 Decisions"| CoS
    CoS -->|"Executive Briefings, Escalations, Tier 4 Proposals"| CEO
    COMP_IND ==>|"Compliance Alerts & Audit Findings (Bypass-Protected)"| CEO

    subgraph Depts["12 Corporate Departments (Human Heads + Scoped AI Employees)"]
        D_FIN["Finance (Head + AI)"]
        D_OPS["Operations (Head + AI)"]
        D_TECH["Tech/Dev/API (Heads + AI)"]
        D_REV["Customer Svc / Sales / Mkt (Heads + AI)"]
        D_CORP["HR / Academy / Exec (Heads + AI)"]
    end

    CoS <-->|"Task Assignment, KPI Collection, Blocker Tracking"| Depts
    CEO -.->|"Emergency Freeze / Direct Override"| Depts
    COMP_IND -.->|"Policy Audits & Freeze Recommendations"| Depts
```

---

## 3. Chief of Staff Architecture (Area E)

### 3.1 Role & System Boundary
The Chief of Staff layer consists of the **Human Chief of Staff** (executive operator role `chief_of_staff`) augmented by a strictly bounded **AI Chief of Staff Coordinator (`AI-EXEC-COS-01`)**. Both operate within hard technical guardrails enforced by `HacosGovernanceService`.

### 3.2 Explicit Responsibilities
1. **CEO Instruction Decomposition:** Translates CEO directives into linked `hacos_projects` and department `hacos_tasks` with owners, milestones, and deadlines.
2. **Cross-Department Coordination:** Resolves handoff dependencies (e.g., API outage in `API` → Customer notice draft in `CS` → Financial impact check in `FIN`).
3. **Task & Deadline Tracking:** Monitors overdue tasks, stalled dependencies, and manual desk / engineering SLA breaches.
4. **Report Collection & Synthesis:** Aggregates daily/weekly/monthly department reports into unified Executive Briefings (`hacos_reports`).
5. **Anomaly & Problem Detection:** Correlates signals from `AccountingBiService` alerts, `ServiceAvailabilityService` incidents, and AI budget alerts.
6. **Decision Recommendations:** Presents structured options (Option A/B, financial impact, risk rating, affected departments) for CEO decision.

### 3.3 Hard Technical Prohibitions (Enforced Server-Side)
Even with `chief_of_staff` permissions or `AI-EXEC-COS-01` execution, the backend **explicitly blocks**:
- Overriding, editing, or cancelling any `ceo_decision` or `ceo_locked` setting (`403 CEO_OVERRIDE_FORBIDDEN`).
- Approving restricted financial transactions (wallet adjustments, transfers, refunds, manual funding approvals, budget increases above threshold).
- Deploying code, modifying `.htaccess`/`.env`, or executing production DB changes.
- Granting, elevating, or creating RBAC roles/permissions (`users.role`, `hacos_employee_permissions`).
- Bypassing any Tier 3 (Human) or Tier 4 (CEO) approval workflow.
- Issuing final binding external commitments, legal policies, or M&A/partnership contracts reserved for the CEO.

### 3.4 Chief of Staff Workflow & Escalation Mechanism
```mermaid
sequenceDiagram
    participant CEO as CEO
    participant CoS as Chief of Staff (Human + AI-EXEC-COS-01)
    participant Dept as Department Heads & AI Teams
    participant Policy as HacosApprovalService

    CEO->>CoS: Issue Strategic Directive / Priority
    CoS->>Policy: Validate Permissions & Scope
    CoS->>Dept: Create Scoped Tasks & Deadlines
    loop Daily / Real-Time Telemetry
        Dept-->>CoS: Task Progress, KPI Snapshots, Blocker Flags
    end
    alt Operational Blocker / Deadline Risk
        CoS->>Dept: Reallocate Priority / Request Remediation Plan
        opt Unresolved > SLA or Cross-Dept Deadlock
            CoS->>CEO: Escalate Executive Alert + Recommended Options
        end
    else Restricted Action Needed (Money / Prod / RBAC / Contract)
        Dept->>Policy: Submit Approval Request (Tier 3/4)
        Policy->>CoS: Notify for Context Review (Advisory Only)
        Policy->>CEO: Route to CEO Approval Inbox (Final Sign-Off)
        CEO-->>Policy: Approve / Reject (MFA Verified)
    end
```

---

## 4. Department Reporting Architecture (Area F)

### 4.1 Five Structured Reporting Flows
1. **AI Employee → Human Supervisor (`on_task` & `daily`):** Every completed or escalated AI run generates an execution artifact with source citations, token cost, confidence/status, and pending action items reviewed by the department supervisor.
2. **Department Head / Team → Chief of Staff (`daily` / `weekly` / `monthly`):** Standardized department report template (`summary`, `kpis`, `completed_tasks`, `blockers`, `budget_used`, `risks_flagged`) stored in `hacos_reports`.
3. **Department ↔ Chief of Staff Operational Messaging:** Task-scoped comment threads (`hacos_task_comments`) and escalation flags—keeping every coordination decision traceable to a `task_id` or `project_id`.
4. **Chief of Staff → CEO (`daily 08:00 WAT`, `weekly Mon 08:00 WAT`, `monthly 1st 09:00 WAT`):** Consolidated **Executive Intelligence Briefing** synthesizing revenue/margin highlights (from `AccountingBiService`), SLA compliance, top 5 risks, pending CEO approvals, and AI spend efficiency.
5. **Independent Compliance & Incident Reporting (`real-time`):** Critical security alerts, P1 service outages, financial shortages, or policy breaches bypass normal scheduling to emit immediate `hacos_reports` + `notifications` / Web Push alerts to CEO, CoS, and Compliance.

### 4.2 Escalation SLA Matrix

| Severity | Trigger Examples | Initial Owner | Escalation Path & SLA |
|---|---|---|---|
| **SEV-1 (Critical)** | Financial shortage detected, suspected credential/data leak, payment gateway down, unauthorized privilege attempt | Compliance / Tech Lead | Immediate alert (< 5 min) to **CEO + CoS + Compliance** via In-App + Web Push + Email. |
| **SEV-2 (High)** | Primary VTU/NIMC provider down > 15m, AI provider outage with no fallback, > 95% dept AI budget consumed, overdue CEO directive | Dept Head + CoS | Escalate to **CoS within 30 min**; escalate to **CEO within 2 hours** if unresolved. |
| **SEV-3 (Medium)** | Manual desk queue backlog > SLA, repeated AI task formatting failure, non-critical webhook retries | Dept Supervisor | Handled within department within 4 hours; summarized in daily CoS briefing. |
| **SEV-4 (Low)** | Routine FAQ draft pending, minor UI polish request | Dept AI / Staff | Included in weekly department report. |

---

## 5. Quality & Integration Guarantees
- **Reused Existing Services:** Midday/periodic financial summaries continue reading `AccountingBiService` and `AccountingService` cleanly; urgent CEO/CoS alerts reuse `WebPushService` and `MailService`.
- **Testing & Monitoring:** Automated integration tests verify that `chief_of_staff` and `ai_employee` calls to Tier 3/4 endpoints deterministically fail with `403`. Report generation timestamps and missing-department submission flags are tracked in `hacos_reports` SLA monitors.
