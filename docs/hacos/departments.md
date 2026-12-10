# Area B — Corporate Department Architecture (`docs/hacos/departments.md`)

**Status:** Phase C + Phase E Implemented Locally (`hacos_departments`, `hacos_positions`, `hacos_human_employees`, `hacos_employee_transfers`, `hacos_ai_employees`, `HacosOrgService`, `HacosOrganizationPage.tsx`)

---

## 1. Critical Review of the 12 Proposed Departments

Reviewing the 12 proposed departments against HambakTech's verified operational footprint (Telecom VTU, NIMC/NIBSS Identity Verification & Modification Desk, Printing Services, NECO NCEE Registration, Paystack Wallet/DVA, Double-Entry Accounting & BI, and Tech Academy LMS):

| Assessment | Findings & Architectural Recommendations |
|---|---|
| **Retain all 12 core departments** | All 12 map cleanly to active or planned HambakTech business units. |
| **Clarify Executive Office vs. Compliance & Risk** | **Strongly recommend keeping independent.** Compliance & Risk (plus Auditors) must retain independent read access to audit trails and compliance blocking rights, reporting compliance exceptions directly to the CEO without operational filtration. |
| **Clarify Software Development vs. API & Integration vs. Tech & Infrastructure** | **Strongly recommend keeping distinct.** HambakTech's revenue depends on 7+ volatile third-party APIs (UlamaData, VTpass, 2SureVerify, Veripine, Randa, NIMC Partner, Paystack). Separating **API & Integration** (vendor onboarding, SLAs, webhook schemas, `ProviderManager` contracts, country expansion APIs) from **Software Development** (React/PHP feature engineering, QA, PR readiness) and **Technology & Infrastructure** (cPanel/staging/prod stability, cron/workers, AI gateway reliability, security ops) prevents operational incident handling from blocking product engineering. |
| **Cross-Department Coordination Rule** | Marketing and Sales & Business Development share customer acquisition funnels but have distinct boundaries: Marketing controls approved copy/campaigns/CMS drafts (never direct mass broadcasts without approval); Sales & BD manages agent/school/corporate pipelines and enterprise onboarding proposals (never unilateral pricing overrides outside `PricingSafeguardService`). |
| **Country Expansion Alignment** | Each department record carries `country_scope` (`NG` default, expandable to `["NG","GH",...]`) and `department_code` (`EXEC`, `FIN`, `OPS`, `CS`, `TECH`, `DEV`, `MKT`, `SALES`, `HR`, `COMP`, `ACAD`, `API`). |

---

## 2. Corporate Organizational Chart (Deliverable 2)

```mermaid
flowchart TD
    CEO["CEO (Supreme Executive Authority)"]
    CoS["Chief of Staff (Central Coordination & Intelligence)"]

    CEO -->|"Directives & Final Decisions"| CoS
    CEO -->|"Independent Oversight"| COMP["10. Compliance & Risk"]

    CoS -->|"Coordinates & Tracks"| EXEC["1. Executive Office"]
    CoS -->|"Coordinates & Tracks"| FIN["2. Finance"]
    CoS -->|"Coordinates & Tracks"| OPS["3. Operations"]
    CoS -->|"Coordinates & Tracks"| CS["4. Customer Service"]
    CoS -->|"Coordinates & Tracks"| TECH["5. Technology & Infrastructure"]
    CoS -->|"Coordinates & Tracks"| DEV["6. Software Development"]
    CoS -->|"Coordinates & Tracks"| MKT["7. Marketing"]
    CoS -->|"Coordinates & Tracks"| SALES["8. Sales & Business Development"]
    CoS -->|"Coordinates & Tracks"| HR["9. Human Resources"]
    CoS -->|"Coordinates & Tracks"| ACAD["11. Academy (HTDA LMS)"]
    CoS -->|"Coordinates & Tracks"| API["12. API & Integration"]
    COMP -->|"Compliance Briefings & Escalations"| CEO
    COMP -.->|"Advises / Flags"| CoS
```

---

## 3. Detailed Specification for All 12 Departments

### 1. Executive Office (`EXEC`)
- **Mission:** Support CEO strategic governance, company-wide OKR tracking, cross-department coordination, and board/executive briefing synthesis.
- **Responsibilities:** Executive calendar/priorities, Chief of Staff briefings, cross-departmental directive tracking, executive policy archival.
- **Scope:** Cross-company read visibility over summaries, KPIs, and escalations; no unilateral operational execution over Finance/Prod without explicit CEO approval.
- **Leadership & Reporting:** Led by Chief of Staff (reporting directly to CEO).
- **KPIs:** Directive completion SLA %, briefing timeliness (100% by 08:00 WAT), unresolved escalation age, cross-department blocker MTTR.
- **Required AI Employee Positions:**
  - `AI-EXEC-COS-01`: **AI Chief of Staff Coordinator** (synthesizes daily/weekly department reports, flags blockers, drafts CEO briefings).
  - `AI-EXEC-SEC-02`: **Executive Briefing & Policy Analyst** (organizes executive decisions, SOP tracking, KPI rollups).
- **Access Restrictions:** Cannot execute wallet transfers, approve Tier 3/4 human gates autonomously, alter production files, or mutate user RBAC roles.

### 2. Finance (`FIN`)
- **Mission:** Protect HambakTech solvency, margin integrity, double-entry reconciliation, AI/vendor spend control, and financial reporting accuracy.
- **Responsibilities:** Reconcile `accounting_entries`, `wallet_ledger`, Paystack settlements, DVA inflows, NECO/Academy tuition ledgers, operating expenses, AI token/media budgets, and shortage alerts (`AccountingBiService`).
- **Scope:** Financial read analytics, reconciliation anomaly triage, budget utilization tracking, export preparation.
- **Leadership & Reporting:** Head of Finance (Human `admin`/`manager` with `accounting` + `accounting_reconcile`); reports to CoS operationally and CEO for financial sign-off.
- **KPIs:** Zero unreconciled ledger drift (`wallet_ledger` vs `wallets`), 0% negative-margin leakage, shortage alert MTTR < 2h, AI spend variance ≤ budget cap.
- **Required AI Employee Positions:**
  - `AI-FIN-REC-01`: **AI Reconciliation & Margin Analyst** (runs read-only checks on `AccountingBiService`, classifies drift/shortage alerts, drafts daily/weekly finance summaries).
  - `AI-FIN-BUD-02`: **AI FinOps & Provider Cost Controller** (monitors AI token/media spend and telecom wholesale margins, triggers budget warnings).
- **Access Restrictions:** **Strict read-only on `wallets`, `wallet_ledger`, `accounting_adjustments`.** AI employees CANNOT credit/debit wallets, issue refunds, create manual funding approvals, or alter `PricingSafeguardService` overrides.

### 3. Operations (`OPS`)
- **Mission:** Ensure timely, error-free daily service fulfilment across Telecom VTU, Manual Identity Desk (NIN/BVN modification/enrolment), Printing Orders, and NECO NCEE batch processing.
- **Responsibilities:** SLA queue monitoring, manual desk bottleneck detection, service availability tracking (`ServiceAvailabilityService`), NECO registration tracking, printing logistics QA.
- **Scope:** Operational workflow statuses, manual queue ageing metrics, provider outage incident triage.
- **Leadership & Reporting:** Head of Operations (`manager`/`admin` with `manual_fulfilment.manage`, `services`); reports to CoS.
- **KPIs:** Manual verification/modification turnaround time, VTU order success rate ≥ 99%, NECO batch validation accuracy, incident recovery SLA.
- **Required AI Employee Positions:**
  - `AI-OPS-MON-01`: **AI Service Operations Monitor** (tracks `service_availability_incidents`, pending manual desk SLAs, NECO/printing backlogs, drafts outage summaries).
  - `AI-OPS-QA-02`: **AI Fulfilment Quality Auditor** (checks batch spreadsheet validation errors, missing documents, stuck `processing` orders).
- **Access Restrictions:** Cannot release unverified identity documents (`identity_result_documents` gate preserved), cannot mark customer orders refunded, cannot access raw NIN/BVN images unless explicitly scoped & redacted.

### 4. Customer Service (`CS`)
- **Mission:** Deliver fast, accurate, empathetic resolution for customer inquiries, disputes, and status updates while safeguarding sensitive data.
- **Responsibilities:** Ticket triage (`support_tickets`), draft responses grounded in corporate knowledge & verified order status, escalation of billing/identity disputes, FAQ improvement proposals.
- **Scope:** Customer ticket metadata, masked order/transaction summaries, knowledgebase SOPs.
- **Leadership & Reporting:** Head of Customer Service (`support`/`manager` lead); reports to CoS.
- **KPIs:** First-response time, ticket resolution SLA, customer satisfaction/reopen rate, escalation accuracy.
- **Required AI Employee Positions:**
  - `AI-CS-TRI-01`: **AI Support Triage & Draft Specialist** (classifies tickets, detects outage patterns, drafts policy-compliant replies for human agent review).
  - `AI-CS-KB-02`: **AI Help-Center & FAQ Curator** (identifies recurring ticket topics, proposes FAQ updates).
- **Access Restrictions:** **Never** allowed to view unmasked NIN/BVN/secrets, issue wallet refunds, override KYC status, or send unreviewed sensitive customer communications.

### 5. Technology and Infrastructure (`TECH`)
- **Mission:** Maintain platform availability, cPanel/hosting stability, cron/worker execution health, database performance, backup integrity, and security posture.
- **Responsibilities:** System health monitoring, error-log trend review, cron job verification, backup readiness checks, AI Gateway latency/uptime governance, staging verification coordination.
- **Scope:** Infrastructure telemetry, `hacos_worker_heartbeats`, `provider_logs` summaries, deployment readiness checklists.
- **Leadership & Reporting:** Head of Technology & Infrastructure (CTO/Lead Infra Admin); reports to CoS & CEO on P1 outages/security events.
- **KPIs:** API uptime ≥ 99.9%, zero uncontained `error_log` fatals, 100% backup verification pass rate, worker job lag < 60s.
- **Required AI Employee Positions:**
  - `AI-TECH-SRE-01`: **AI Reliability & Log Analyst** (inspects sanitized error metrics, queue lag, provider uptime, proposes incident runbooks).
  - `AI-TECH-SEC-02`: **AI Security Posture Monitor** (monitors failed logins, rate-limit spikes, `.htaccess`/exposure probes, flags anomalies).
- **Access Restrictions:** **Zero direct shell, cPanel, FTP, `.env`, or production database write/DDL access.** All fixes generate proposals/runbooks requiring authorized human Developer + CEO/Human Approval.

### 6. Software Development (`DEV`)
- **Mission:** Design, build, test, and maintain reliable React/TypeScript/PHP/MySQL software features and architecture standards.
- **Responsibilities:** Technical specs, code review checklists, automated test planning, bug triage, UI/UX accessibility & performance analysis, ADR drafting.
- **Scope:** Repository documentation, sanitized bug reports, test suite coverage tracking, architecture specs.
- **Leadership & Reporting:** Head of Engineering / Lead Developer (`developer` / senior engineer); reports to CoS & TECH lead on release engineering.
- **KPIs:** Build/lint pass rate (100%), staging regression pass rate, defect escape rate, PR review turnaround.
- **Required AI Employee Positions:**
  - `AI-DEV-ARC-01`: **AI Systems Architect & Spec Writer** (produces technical designs, test matrices, schema diff reviews).
  - `AI-DEV-QA-02`: **AI QA & Regression Analyst** (synthesizes staging test results, flags edge cases/type regressions).
- **Access Restrictions:** **Cannot deploy to staging or production, cannot commit unreviewed code directly to `main`, cannot read production `.env` secrets.**

### 7. Marketing (`MKT`)
- **Mission:** Grow brand awareness, customer retention, and Academy/service adoption through compliant, high-conversion communications and visual media.
- **Responsibilities:** Campaign copy, CMS landing page/announcement drafts, promotional push/email drafts, creative image asset generation (via Runware/image gateway), campaign analytics.
- **Scope:** Public CMS metrics, campaign performance, approved brand guidelines, image generation models.
- **Leadership & Reporting:** Head of Marketing; reports to CoS.
- **KPIs:** Campaign conversion rate, Academy enrollment leads, announcement CTR, brand-compliance 100%.
- **Required AI Employee Positions:**
  - `AI-MKT-COP-01`: **AI Campaign & Content Strategist** (drafts announcements, onboarding emails, SEO copy).
  - `AI-MKT-MED-02`: **AI Visual Creative Producer** (generates promotional banners/thumbnails via Runware adapter under asset/cost caps).
- **Access Restrictions:** Cannot publish live broadcasts, Web Push promos, or CMS homepage edits without human Marketing Head / Admin approval; cannot query customer PII lists directly.

### 8. Sales and Business Development (`SALES`)
- **Mission:** Expand revenue across Agent/Reseller networks, NECO partner schools, B2B verification clients, and regional/country expansion partnerships.
- **Responsibilities:** Lead qualification, reseller onboarding proposals, school bulk NECO outreach packs, country expansion market briefs, churn/retention analysis (aggregate).
- **Scope:** Partner pipeline tasks, aggregate volume trends, public service tier schedules.
- **Leadership & Reporting:** Head of Sales & Business Development; reports to CoS.
- **KPIs:** Active agent retention, B2B/school batch signups, proposal-to-close conversion, reseller GMV growth.
- **Required AI Employee Positions:**
  - `AI-SALES-B2B-01`: **AI Partnership & Reseller Analyst** (prepares onboarding proposals, analyzes reseller tier activation trends).
- **Access Restrictions:** Cannot offer custom discounts below `PricingSafeguardService` floors, cannot sign external commitments/contracts without CEO/Human approval.

### 9. Human Resources (`HR`)
- **Mission:** Manage human staff onboarding/offboarding checklists, role governance hygiene, training compliance, and AI workforce roster documentation.
- **Responsibilities:** Staff access review schedules, onboarding SOPs, shift/manual desk workload balancing metrics, policy acknowledgment tracking, AI employee job spec lifecycle reviews.
- **Scope:** Staff metadata (non-financial), AI employee catalogue, workload reports.
- **Leadership & Reporting:** Head of HR (`staff` governance coordinator); reports to CoS.
- **KPIs:** Access-review completion rate (100% quarterly), staff onboarding SLA, policy compliance %.
- **Required AI Employee Positions:**
  - `AI-HR-OPS-01`: **AI Workforce & Onboarding Coordinator** (tracks onboarding checklists, prepares access-review reminders, drafts internal SOPs).
- **Access Restrictions:** Cannot grant/revoke `users.role` or `assigned_permissions`, cannot modify payroll/salaries or view unrelated customer PII.

### 10. Compliance and Risk (`COMP`)
- **Mission:** Enforce Nigerian & target-country regulatory compliance (NDPA/NIMC identity data handling, financial auditability, anti-fraud, AI governance) and maintain enterprise risk posture.
- **Responsibilities:** Audit log reviews (`audit_logs`, `hacos_audit_events`), prompt-injection/data-leakage oversight, KYC/AML policy verification, vendor compliance checks, mandatory approval audits.
- **Scope:** Read-only access across audit trails, security alerts, risk registers, policy documents, and approval logs.
- **Leadership & Reporting:** Head of Compliance & Risk; **independent escalation line directly to CEO** (also coordinates remediations with CoS).
- **KPIs:** Zero unresolved critical compliance findings > 24h, 100% audit trail completeness, periodic access-audit completion, policy violation detection rate.
- **Required AI Employee Positions:**
  - `AI-COMP-AUD-01`: **AI Compliance & Risk Auditor** (reviews audit patterns, flags policy deviations, checks privacy/redaction compliance, prepares regulatory checklists).
- **Access Restrictions:** Strict **read-only** on financial/operational data; cannot alter/delete audit logs (impossible by design), cannot grant permissions or approve risky actions it flagged.

### 11. Academy (`ACAD`)
- **Mission:** Operate and grow HAMBAK Tech Digital Academy (HTDA LMS) covering student admissions, cohorts, practical labs, assessments, tuition integrity, and verified certificates.
- **Responsibilities:** Curriculum & lesson structuring, cohort scheduling intelligence, student engagement/dropout early warnings, instructor workload analytics, FAQ/study aid drafting.
- **Scope:** `academy_courses`, `academy_cohorts`, `academy_assessments` metadata, aggregated attendance/completion stats.
- **Leadership & Reporting:** Head of Academy (`academy` admin lead); reports to CoS.
- **KPIs:** Enrollment-to-completion rate, assignment grading SLA, practical lab utilization, tuition collection timeliness.
- **Required AI Employee Positions:**
  - `AI-ACAD-CUR-01`: **AI Curriculum & Learning Designer** (drafts lesson outlines, rubrics, lab guides for instructor approval).
  - `AI-ACAD-SUC-02`: **AI Student Retention Analyst** (flags attendance drops or overdue assignments to instructors/admin).
- **Access Restrictions:** Cannot issue or revoke certificates (`academy_certificates`), cannot alter grades or verify tuition payments autonomously.

### 12. API and Integration (`API`)
- **Mission:** Govern external vendor integrations (Telecom, Identity, Payment, AI providers), webhook reliability, adapter health, and multi-country provider onboarding.
- **Responsibilities:** Provider adapter specifications (`ServiceProviderAdapterInterface` & `AiProviderAdapterInterface`), webhook failure analysis, latency/error benchmarking, country expansion vendor readiness packs.
- **Scope:** `providers` / `IntegrationProvider` health metrics, `hacos_ai_providers` diagnostics, sanitized webhook logs.
- **Leadership & Reporting:** Head of API & Integration; reports to CoS & coordinates with TECH/DEV.
- **KPIs:** Webhook processing success ≥ 99.9%, provider failover latency, adapter contract test coverage (100%), zero secret leaks in logs.
- **Required AI Employee Positions:**
  - `AI-API-INT-01`: **AI Integration Diagnostics Specialist** (analyzes adapter latency/error clusters, verifies schema drift against provider docs, prepares sandbox test plans).
- **Access Restrictions:** Cannot modify live provider keys, cannot switch production primary payment/telecom providers (`routing_config` requires authorized human + CEO/Admin approval), cannot call live financial/vending endpoints autonomously.

---

## 4. Department Component Architecture Requirements
- **Ownership:** Department records owned by `hacos_departments` table, managed only by CEO / SuperAdmin (with HR/CoS proposal workflows).
- **Error Handling & Scaling:** Cross-department requests use typed task handoffs (`hacos_tasks` with `origin_department_id` and `target_department_id`), preventing circular authority loops and scaling seamlessly as new country business units are added via `(tenant_id, country_code, department_code)`.
