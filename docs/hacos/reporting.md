# Area O — Dashboards & Reporting Architecture (`docs/hacos/reporting.md`)

**Status:** Phase B Architecture Design Specification

---

## 1. Design Principles & Reuse of Existing BI Patterns

- **Verified Existing Pattern:** `AccountingBiService` + `AccountingBiDashboardView.tsx` already standardize `Africa/Lagos` period buckets (`today`, `yesterday`, `7d`, `30d`, `this_month`, `prev_month`, `this_year`, `custom`), KPI integrity (never inventing live provider balances or simulated revenue), deduplicated `accounting_periodic_report_logs`, and formula-safe CSV/XLS exports (`=`, `+`, `-`, `@`, `\t`, `\r` neutralization + `X-Content-Type-Options: nosniff` + `Cache-Control: no-store`).
- **HACOS Reporting Engine (`HacosReportingService`):** Extends this exact verified BI pattern to corporate operations, AI spend, task SLAs, incident MTTR, and executive decision governance (`hacos_reports`).

---

## 2. Role-Tailored Dashboards & Core Metrics

| Role / Audience | Primary Dashboard & Access Scope | Core Metrics, KPIs & Visual Views |
|---|---|---|
| **CEO** | Executive Cockpit (Company-wide + Multi-Country Filter) | Total Business Revenue/Net Profit (from `AccountingBiService`), Cash/Wallet Liability Health, Pending Tier 4 Approvals (with SLA timers), Chief of Staff Daily Briefing, Company-wide AI Spend vs. Cap, SEV-1 Incidents, Department Health Heatmap (12 depts), Country Rollups. |
| **Chief of Staff** | Executive Coordination Command Hub | Unresolved Directive/Task Backlog across 12 Depts, Overdue Milestones, Cross-Department Dependency Bottlenecks, Pending Tier 2–4 Escalations, Department Briefing Submission Compliance, Top Operational Anomalies. |
| **Department Heads** | Department Workbench (Assigned Dept + Country Only) | Dept Task Completion Rate & SLA %, Pending Dept Approvals (Tier 2), AI Employee Utilization & Accuracy, Dept Budget Burn Rate (USD & NGN), Escalated Tickets/Incidents, Dept Knowledge Freshness. |
| **AI Employees** | Execution Telemetry Card (Viewed by Supervisors/Admins) | Completed Runs, Avg Steps/Tokens per Run, Tool Allowlist Denial Count, Approval Acceptance Rate, Escalation Rate, Avg Cost per Task, Error Streak. |
| **Finance (`FIN`)** | FinOps & Accounting BI Suite | All 16 `AccountingBiService` KPIs + AI Token/Image/Audio Cost Breakdown by Dept/Model/Provider, FX Conversion Impact, Budget Variance Alerts, Provider Credit/Wallet Reconciliation Status. |
| **Operations (`OPS`)** | Fulfilment & Availability Operations Board | Service Uptime (`ServiceAvailabilityService`), Open `service_availability_incidents`, Manual NIN/BVN Modification & Enrolment SLA Queue, NECO Batch Processing Rate, Printing Fulfilment Turnaround. |
| **Technology (`TECH` / `API`)** | Reliability & AI Gateway Telemetry Board | API p95 Latency & `error_log` Trends, AI Provider Health & Circuit Breaker States (`Gemini`, `Runware`, `OpenAI`, etc.), Worker Heartbeat & Queue Lag, Dead-Letter Job Queue Depth, Cron Execution Status. |
| **Compliance (`COMP` / `auditor`)** | Governance, Risk & Immutable Audit Board | `hacos_audit_events` Hash-Chain Integrity Status, Blocked Prompt-Injection & `403` Attempts, Pending Access Reviews, Expiring Knowledge Policies, Unapproved Bypass Attempts (`0` target), Financial Shortage Alerts. |

---

## 3. Scheduled Briefings, Snapshots & Formula-Safe Exports

1. **Snapshot Immutability (`hacos_reports`):** Generated daily/weekly/monthly/incident reports persist a frozen JSON KPI snapshot (`metrics_snapshot_json`), narrative summary with citations, and `generated_by` metadata so historical briefings cannot drift retroactively when source records change later.
2. **Schedule Parity (`Africa/Lagos` default + `country_config.timezone`):**
   - `08:00 WAT` Daily: Department Operational Snapshots → Chief of Staff Briefing → CEO Executive Digest.
   - `12:00 WAT` Daily: Existing `daily_accounting_report.php` preserved 100% untouched.
   - `Monday 08:00 WAT` Weekly & `1st of Month 08:30 WAT` Monthly: Executive KPI + FinOps + Compliance Trend Report.
3. **Export Controls:** All CSV/Excel exports inherit `AccountingBiService::buildSafeExport()` spreadsheet formula-injection escaping, `nosniff`, `no-store`, and `AdminAuditService` download logging (`action = 'HACOS_REPORT_EXPORTED'`).
4. **Data Accuracy Rule:** Missing provider metrics or unconfigured AI billing feeds display `"N/A (not collected)"`—never zero-filled or fabricated estimates.

---

## 4. Component Quality Profile
- **Data Owned:** `hacos_reports`, `hacos_employee_metrics_daily`.
- **Permissions Required:** Scoped by role matrix (`hacos.reports.read.all`, `hacos.reports.read.dept`, `hacos.finance.read`, `hacos.audit.read`).
- **Testing & Monitoring:** Export tests verify CSV formula neutralization; cron report monitor alerts CoS/Tech if any scheduled `08:00 WAT` briefing fails to complete by `08:15 WAT`.
