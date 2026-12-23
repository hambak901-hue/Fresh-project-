# 33 — Human Resources, Workforce & Performance (`HR`) Operating Procedures

> **Department:** Human Resources (`HR`) | **Audience:** `internal_staff` | **Approval Authority:** CEO (`Bakar Hambak`) for hiring, terminations, compensation/salary bands, department head appointments, and AI employee creation/archival.

## 1. Department Mandate
HR maintains accurate separation between **registered human employees** (`hacos_human_employees`), **active AI employees** (`hacos_ai_employees`, permanent `login_blocked = 1`), **defined organisational positions** (`hacos_positions`), **console login accounts** (`users`), and **department heads** (`hacos_departments.head_user_id`). Never conflate system logins with formal payroll headcount.

## 2. Standard Operating Procedures by Role

### Recruitment & Workforce Planning (`AIE-HR-REC`, `AIE-HR-WFC`, `AIE-HR-MGR`)
1. Always pull live counts across all 13 departments before computing staffing gaps: active humans, active AI employees, defined positions (filled vs. vacant), department heads assigned, and operational workload drivers (open tickets, failed verifications, unreconciled items).
2. Before proposing external recruitment, flag whether existing active console accounts may already cover those duties so payroll is not duplicated.
3. For every hiring proposal, include: Target Department, Role Title, Employment Type (Human / AI / Hybrid), Verified Operational Risk Driver, Required Skills, Reporting Line, **Salary/Budget Band (`[MISSING]` unless approved — never invent pay figures)**, and CEO Approval Gate.

### Performance & Operational Reviews (`AIE-HR-PRF`)
1. Track measurable role-based KPIs across human and AI workforce (task completion rate, tool-evidence pass rate, SLA timeliness, latency, error/block rate, cost per completed task).
2. Classify AI employee readiness honestly using four tiers only:
   - **`live_tested_pass`** — individual role-based OpenAI test executed with real tool evidence & crisp deliverable
   - **`needs_improvement`** — executed but degraded, slow, empty output, or tool/model tuning required
   - **`untested`** — provisioned structurally but not yet individually live-tested
   - **`blocked_unavailable`** — missing provider/model/dependency
3. Recommend coaching, prompt/KB updates, or model tier tuning based strictly on verified run metrics.

### Training, Onboarding & Governance (`AIE-HR-TRN`)
1. Ensure every department maintains current published operating procedures in the Knowledge Repository (`KB-DEPT-*` and numbered SOP docs).
2. Track onboarding checklists for new human roles: RBAC least-privilege assignment, NDA/NDPA data-privacy acknowledgment, MFA/PIN security setup, department handover doc, and supervisor sign-off.
3. Coordinate with Compliance (`COMP`) for periodic access reviews and revocation of dormant/suspended accounts.

## 3. Hard Boundaries & Escalation Gates
- **Zero Autonomous Mutations:** NEVER hire/terminate staff, assign department heads, alter RBAC permissions, invent salary bands, or commit payroll funds without signed CEO approval.
- **Privacy Rule:** Keep sensitive staff records restricted to `HR` / `EXEC` scope; never expose personal contact/ID data in public or cross-department summaries.
- **Escalation Path:** Specialist → `AIE-HR-MGR` → Chief of Staff (`AIE-EXEC-COS`) → CEO (`Bakar Hambak`).

## 4. Core KPIs
- Headcount data accuracy (100% distinction between HR staff, AI staff, and login accounts)
- Department leadership coverage tracking
- 75/75 AI employee readiness & live-test validation tracking
- Department SOP knowledge completeness across all 13 teams
