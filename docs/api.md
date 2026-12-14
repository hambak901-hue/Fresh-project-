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

---

## 4. Upstream Identity Provider Contract: TheGreenDome API Gateway

- **Base URL:** `https://thegreendome.com.ng/api`
- **Authorization:** `Authorization: Bearer <THEGREENDOME_API_KEY>` (`Content-Type: application/json`, `Accept: application/json`)
- **Adapter Implementations:** `TheGreenDomeAdapter` in `server/adapters/verification/VerificationAdapter.ts` (Express TS) and `backend/adapters/verification/TheGreenDomeAdapter.php` (PHP `8.3.37`).

| Service / Action | Method & Endpoint | Request Payload | Wholesale Cost | Response / Behavior Notes |
|---|---|---|---|---|
| **BVN Verification** (`bvn_v1..v3`) | `POST /bvn/` | `{ "number": "22123456789" }` | `₦55` | Returns `{ status, reportID, message, price: 55, data: { bvn, firstName, middleName, lastName, nameOnCard, dateOfBirth, gender, phoneNumber1, watchListed, nationality, base64Image, ... } }` |
| **NIN Verification** (`nin_v1..v3`, `vnin_verification`) | `POST /nin/` | `{ "number": "12345678901" }` | `₦90` | Returns `RecordObject` or `404 { status: "error", message: "No record found" }` |
| **Phone to NIN** (`phone_v1..v3`) | `POST /phone/` | `{ "number": "08012345678" }` | `₦80` | Normalizes `234...` to `0...`; extracts balanced JSON cleanly if PHP warning lines precede response body |
| **Demographic Lookup** (`demo_v1..v3`) | `POST /demographic/` | `{ "firstName": "...", "lastName": "...", "gender": "m" \| "f", "dob": "DD-MM-YYYY" }` | `₦90` | Auto-formats ISO dates to `DD-MM-YYYY`; handles `MultiResultResponse` (`multiple_results`, `results_count`, array `data`) and preserves all `matched_records` |
| **IPE Clearance** (`ipe_clearance`) | `POST /ipe/` | `{ "tracking_id": "..." }` | `₦295` | Queued async response OR `{ status: "duplicate", duplicate: true, ... }` (auto-queries `/ipe/ipe-webhook.php` to resolve latest status) |
| **IPE Status Check** | `POST /ipe/ipe-webhook.php` | `{ "tracking_id": "..." }` | Free | Returns `{ tracking_id, response, status }` |
| **NIN Validation** (`validation`, `nin_validation`) | `POST /validation/` | `{ "nin": "12345678901" }` | `₦350` | Returns `{ status: "success", message: "Validation inprogress", reportID, price: 350, data: { nin, response: { user_id, nin, error, status: "New", api, id } } }` (treated strictly as `pending`) |
| **Validation Status Check** | `POST /validation/val-webhook.php` | `{ "nin": "12345678901" }` | Free | Returns `{ nin, status, reply, tracking_id }` |
| **Personalisation** (`personalization`, `personalization_2`, `nin_personalization`, `nin_personalization_2`) | `POST /personalization/` | `{ "tracking_id": "..." }` | `₦140` | Returns `{ success: true, id, tracking_id, status: "In-Progress", message }` (treated strictly as `pending`) |
| **Personalisation Status Check** | `POST /personalization/personalization_check.php` | `{ "tracking_id": "..." }` | Free | Checks live personalisation status; treats HTTP `500 Missing s8v credentials.` cleanly as `pending` (`upstream_unavailable: true`) without false failure/refund |

