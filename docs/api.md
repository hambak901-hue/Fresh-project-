# HAMBAKTECH — REST API Surface Reference

**Primary Entry Point:** `backend/index.php` (PHP `8.3.37`) with Express TypeScript Parity (`server.ts`, `server/routes/*`)  
**Total HACOS / Public / Mobile v1 Routes:** **270 registered routes** in `backend/index.php`

---

## 1. Core Operational & Identity Endpoints
- `/api/health`, `/api/system/status`, `/api/system/settings`, `/api/system/sync-schema`
- `/api/auth/*` (`login`, `register`, `me`, `logout`, `forgot-password`, `verify-otp`, `reset-password`, `mfa/*`)
- `/api/customer/*`, `/api/wallet/*`, `/api/verification/*`, `/api/telecom/*`, `/api/printing/*`, `/api/modifications/*`, `/api/neco/*`, `/api/academy/*`
- `/api/admin/*` (including hardened Super Admin password reset & audit trail `/api/admin/customers/:id/reset-password`, `/api/admin/accounting/*`)
- `/api/v1/knowledge/public` (approved non-expired `public` knowledge help articles)

---

## 2. HACOS Governance & Enterprise Namespace (`/api/v1/hacos/*`)

All HACOS endpoints enforce JWT (`Auth::requireAuth`), `must_change_password` block (`403 PASSWORD_CHANGE_REQUIRED`), non-portal/non-AI actor isolation (`HacosPermissionService::resolveActorContext`), server-side `hacos.*` permissions, `HacosFeatureFlagService` subsection gates, and SHA-256 hash-chained `hacos_audit_events`:

| Prefix | Domain | Key Controller |
|---|---|---|
| `/api/v1/hacos/overview`, `/settings/*`, `/audit*`, `/access-context` | Phase C Foundation, Flags & Hash Chain | `HacosController` |
| `/api/v1/hacos/identity/*` | Phase D CEO Appointments, Scoped Roles, Overrides, Sessions | `HacosIdentityController` |
| `/api/v1/hacos/org/*` | Phase E Departments, Positions, Human Workforce & Transfers | `HacosOrgController` |
| `/api/v1/hacos/ai-employees*`, `/providers*`, `/models*`, `/tools*`, `/gateway*` | Phase E–G AI Workforce, Providers, Models, Routing, Tools | `HacosAiController` |
| `/api/v1/hacos/approvals*`, `/budgets*`, `/usage-logs*`, `/performance` | Phase E–G Approvals, Atomic Reservations & Usage | `HacosGovernanceController` |
| `/api/v1/hacos/commercial/*`, `/billing/*`, `/developer-portal/*` | Phase F/G/R/S Commercial Pricing, Plans, Billing, Portal Admin | `HacosCommercialController`, `HacosBillingCommercialController`, `HacosDevPortalController` |
| `/api/v1/hacos/developer/*` | Phase O Codebase Intelligence, 12 Dev Roles, CRs, Test Runs | `HacosDeveloperController` |
| `/api/v1/hacos/knowledge/*` | Phase H Corporate Knowledge, Upload/Chunk, Hybrid RAG, Conflicts | `HacosKnowledgeController` |
| `/api/v1/hacos/command-centre/*` | Phase I 12 Executive Widgets, CoS Chat, Briefs, Tasks, Alerts | `HacosCommandCentreController` |
| `/api/v1/hacos/projects*`, `/tasks*` | Phase J Central Task/Project DAG & Anti-Self-Verification | `HacosTaskProjectController` |
| `/api/v1/hacos/workflows*`, `/position-templates*` | Phase K 40 Position Templates & Approval-Gated Workflows | `HacosDepartmentWorkflowController` |
| `/api/v1/hacos/integrations/*` | Phase L Read-Only Adapters & Phase P Outbound Provider Vault | `HacosIntegrationsController` |
| `/api/v1/hacos/customer-service/*` | Phase M Ticket Triage, Draft Replies & Human Review Gate | `HacosCustomerServiceController` |
| `/api/v1/hacos/finance/*` | Phase N Discrepancy Scans, Correction Proposals & Audit Briefs | `HacosFinanceController` |
| `/api/v1/hacos/public-gateway/*` | Phase Q Public API Gateway Admin & Keys | `PublicApiGatewayController` |
| `/api/v1/hacos/reporting/*` | Phase T Report Definitions, Schedules, Workflows & DLQ | `HacosReportingAutomationController` |
| `/api/v1/hacos/security/*` | Phase U Security Events, Privacy Flows, DSAR, Retention & Reviews | `HacosSecurityComplianceController` |
| `/api/v1/hacos/resilience/*` | Phase V Drills, Circuit Breakers, Benchmarks & Policies | `HacosResilienceController` |
| `/api/v1/hacos/operations/*` | Phase X Incidents, Postmortems, Changes, Releases & Reviews | `HacosOperationsController` |
| `/api/v1/hacos/platform/*` | Phase Y Multi-Tenant Isolation, Countries, Multi-Currency Pricing & Contracts | `HacosScaleMultiTenantController` |

---

## 3. External Customer Developer Portal, Public API & Mobile v1

- **Developer Portal (`/api/v1/developer-portal/*`):** Self-service profile onboarding, sandbox apps/keys, sandbox request explorer, analytics, feedback (`HacosDevPortalController`).
- **Inbound Public API (`/api/v1/public/openapi.json`, `/api/v1/public/v1/*`):** Dynamically generated OpenAPI 3.1 specification + fail-closed consumer gateway (`customer_api_access_enabled = false`, `PublicApiGatewayController`).
- **Mobile API v1 (`/api/v1/mobile/v1/bootstrap`, `/devices/register`, `/devices/:id/revoke`):** Client version `426` enforcement (`>= 1.0.0`), `X-API-Version: mobile/v1` + rate-limit headers, masked push tokens, strict tenant + anti-IDOR device ownership (`HacosScaleMultiTenantController`).
