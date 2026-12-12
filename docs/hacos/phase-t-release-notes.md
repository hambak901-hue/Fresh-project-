# HACOS Phase T Release Notes — Reporting, Schedules & Workflow Automation

**Phase Scope**: Executive & Departmental Reporting, Report Builder, Formula-Safe CSV & Client PDF Exports, DST-Safe IANA Scheduling Engine, Governed Workflow Automation, Approval Enforcement, AI Automation Guardrails, Dead-Letter Queue Replay, and Audit Integration.

## Architectural & Governance Guarantees
- **Zero Competing Engines**: Reuses authoritative `users`, `transactions`, `manual_funding_requests`, `hacos_budgets`, `hacos_approvals`, `hacos_executive_alerts`, `hacos_department_tasks`, `hacos_project_tasks`, `hacos_finance_discrepancies`, `hacos_commercial_invoices`, and `hacos_audit_events`. No duplicate wallet, accounting ledger, customer, or task tables created.
- **No Fabricated Metrics**: Uncollected external feeds (such as live external provider wallet balances) explicitly resolve to `N/A (not collected)` with structured source citations.
- **Hard-Locked Safety Gates Preserved**: `customer_api_access_enabled=false`, `live_wallet_billing_enabled=false`, `runware_standalone_api_blocked=true`, `runware_written_permission_verified=false`, `task_orchestration=false`, and `cron_worker=false`.
- **Formula-Safe Exports**: Leading `=`, `+`, `-`, `@`, `\t`, and `\r` characters are neutralized with a leading apostrophe inside RFC-4180 CSV cells (`exportReport` & `csv_download`). Client PDF rendering uses `jspdf` and logs audited export events.
- **DST-Safe Scheduling & Idempotency**: IANA timezones (e.g., `Africa/Lagos`, `Europe/London`, `America/New_York`) are converted to UTC with iterative wall-clock offset convergence across DST shifts, blocking duplicate triggers within the same `window_key` and enforcing `run_once_catchup` vs `skip_to_next`.
- **Workflow Governance & Dead-Letter Replay**: Workflows support schema validation, bounded retry limits (`retry_max_attempts`), AI cost caps (`budget_cap_usd`), hard-blocked AI mutation prevention (`wallet_debit`, `deploy`, `ddl_execute`, etc.), Tier 1–4 `hacos_approvals` gating, and operator dead-letter replay via `hacos_job_dead_letters`.

## Schema & Code Artifacts
- SQL Upgrade / Rollback:
  - `backend/database/migrations/2026_12_hacos_phase_t_reporting_automation_upgrade.sql`
  - `backend/database/migrations/2026_12_hacos_phase_t_reporting_automation_rollback.sql`
- PHP 8.3 Backend:
  - `backend/services/Hacos/HacosReportingAutomationService.php`
  - `backend/controllers/HacosReportingAutomationController.php`
  - `backend/core/SchemaSync.php` (`syncHacosPhaseTReportingAutomationSchema`)
  - `backend/services/Hacos/HacosFeatureFlagService.php` (`reports_automation` subsection; future locks untouched)
  - `backend/services/Hacos/HacosPermissionService.php` & `backend/services/DashboardConfigService.php` (8 granular permissions)
  - `backend/index.php` (12 `/api/v1/hacos/reporting/*` routes)
- Express Parity & Frontend UI:
  - `server/services/hacosReportingAutomationService.ts` & `server/routes/hacos.ts`
  - `src/pages/admin/hacos/HacosReportsAutomationPage.tsx`, `src/types/hacos/index.ts`, `src/lib/hacos/permissions.ts`, `src/lib/hacos/api.ts`, `HacosWorkspace.tsx`, `HacosSectionNav.tsx`, `HacosBreadcrumbs.tsx`, `SuperAdminDashboard.tsx`
- Automated Verification:
  - `scripts/tests/hacos_phase_t_reporting_automation.test.ts`

## Environment & Runtime Verification Notes
- Verified locally via TypeScript (`npx tsc --noEmit`), Vite production build (`npm run build`), and `node --import tsx --test` Express + static invariant suites.
- `php`, `mysql`, `playwright`, and `git` binaries are absent in the container runtime; PHP syntax linting, live MySQL migration execution, headless browser automation, and staging deployment require an external PHP/MySQL/Chromium runner or Staging SSH host.
