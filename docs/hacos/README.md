# HACOS — HambakTech AI Company Operating System
## Master Architecture & Governance Documentation (Phases C–G, Commercial & Developer Workforce Active on Staging)

**Document Version:** 1.6 (Phase F/G AI Provider Gateway, Model Routing, Commercial Pricing & Developer Workforce Verified on Staging `2026-12-10`)  
**Target Platform:** HambakTech Smart Digital Platform  
**Status:** Phases C (Foundation), D (Identity & Access Governance), E (Organisation, Human/AI Workforce, Tools, 4-Tier Approvals & AI Budgets), F (Centralized AI Provider Gateway), and G (Model Registry, Routing Rules, Commercial Pricing & Cost Snapshots, Developer Workforce) are implemented, deployed, and API/schema-verified on Staging (`https://staging.hambaktech.com.ng`, `qfqzpeqx_staging`: 272 tables / 44 `hacos_*` tables). Live Email OTP SMTP + IMAP inbox delivery (`info@hambaktech.com.ng`) and Runware API v1 TLS/Bearer authentication (`RUNWARE`, `prv_d8fa8e75b3f17391`) are verified `200` on Staging; Customer AI commercialization flags remain CEO-locked (`customer_api_access_enabled=0`, `live_wallet_billing_enabled=0`, `runware_standalone_api_blocked=1`). Paid Runware generation inference (`Insufficient credits < 0.2 credits`), Termii SMS OTP (`TERMII_API_KEY` absent), other AI provider keys, and live headless browser checks are `BLOCKED` pending external credit top-up/credentials/browser tooling. Phase H is NOT started; Production (`hambaktech.com.ng` / `qfqzpeqx_hambak`) remains untouched.

---

## 1. Evidence Separation: Verified Existing Baseline vs. Proposed HACOS Layer

All specifications in `docs/hacos/` preserve the accepted Phase A / A0 baseline without introducing Next.js, Prisma, PostgreSQL, or a replacement authentication stack.

| Layer | Verified Existing System (Inspected in Repo) | Proposed HACOS Integration Layer (Phase B Spec) |
|---|---|---|
| **Frontend SPA** | React `19.0.1`, Vite `8.3.0`, TypeScript `7.0.2`, Tailwind CSS `4.3.3`, `vite-plugin-pwa ^2.0.0`, `src/lib/api.ts`, `src/components/admin/*` | New administrative console modules mounted inside existing Admin/SuperAdmin SPA behind RBAC feature gates (Phase C+). |
| **Backend Runtime** | Pure PHP `8.3.37` (cPanel Apache/LiteSpeed PHP-FPM), custom PSR-4 autoloader (`backend/core/autoload.php`), **zero Composer runtime dependencies** | Modular `HambakTech\Services\Hacos\*` services and `HambakTech\Controllers\Hacos*Controller` classes integrated behind `backend/index.php`. |
| **Database** | MySQL `8.0.42` (`InnoDB`, `utf8mb4_unicode_ci`), `Database::getInstance()` with `withTransaction()`, `UUID VARCHAR(36)/(64)` | Additive `hacos_*` tables reusing existing `users`, `roles`, `permissions`, `audit_logs`, `notifications`, `push_*`, `system_settings`, and `accounting_*`. |
| **Authentication** | HMAC-SHA256 JWT (`HambakTech\Core\Auth`), `user_sessions` (`jti` revocation, UA fingerprint `uaf`, idle timeout), `token_version`, bcrypt cost 12/10, `MfaService` | Reused 100% for all human actors. AI employees use non-interactive service identities (`hacos_ai_employees`) with zero human login/session privileges. |
| **Authorization (RBAC)** | Console roles (`support`, `staff`, `manager`, `admin`, `superadmin`) + portal roles (`customer`, `student`, `agent`, `instructor`), 37 `ALLOWED_PERMISSIONS` in `DashboardConfigService` | Extended via additive `hacos.*` permission namespace, department/country scopes, and `hacos_employee_permissions` ceiling enforced server-side. |
| **Audit & Footprints** | `AdminAuditService` → append-only `audit_logs` (with secret/PII/binary redaction & `buildDiff()`); `FootprintService` → `activity_footprints` | Preserved and bridged with hash-chained `hacos_audit_events` for AI runs, tool calls, model usage, and approvals. |
| **Notifications** | `CustomerNotificationDispatcher`, pure-PHP `WebPushService` (RFC 8291/8292), `MailService`, `AvailabilityNotificationService`, Termii SMS | Reused directly as the underlying transport layer for HACOS approval, CEO/Chief of Staff, incident, and scheduled briefing alerts. |
| **Scheduled Jobs** | `backend/cron/daily_accounting_report.php` and `periodic_accounting_reports.php` (CLI + `X-Cron-Token` HTTP fallback) | Stage 1 cPanel CLI cron worker with `flock` lock; optional Stage 2 external worker connected via signed `/api/v1/hacos/worker/*` APIs if throughput exceeds cPanel limits. |

---

## 2. Architecture Document Index (20 Deliverables)

| # | File | Coverage (Prompt Areas & Deliverables) |
|---|---|---|
| 1 | `README.md` | Master overview, verified vs proposed matrix, navigation index, readiness checklist |
| 2 | `system-architecture.md` | Area A + Deliverable 1 (System Architecture Diagram), boundaries, multi-tenant/country strategy |
| 3 | `departments.md` | Area B + Deliverable 2 (Organizational Chart), review of 12 departments, KPIs, AI positions, restrictions |
| 4 | `ai-employee-architecture.md` | Area C + Deliverable 4 (AI Employee Lifecycle Diagram), 17-attribute schema, execution loop |
| 5 | `executive-governance.md` | Areas D, E, F + Deliverable 3 (CEO & Chief of Staff Authority Diagram), reporting cadences & prohibitions |
| 6 | `permissions.md` | Area G + Deliverable 13 (Role & Permission Matrix), 9 roles × 14 domains, least privilege |
| 7 | `ai-provider-gateway.md` | Area H + Deliverable 5 (AI Provider Gateway Diagram) & Contracts, Runware/Gemini/OpenAI/Anthropic/Audio/Embeddings |
| 8 | `model-management.md` | Area I, model catalogue, pricing/limits, routing caps, zero-hardcoding admin governance |
| 9 | `knowledge-architecture.md` | Area J + Deliverable 6 (Knowledge Architecture Diagram), 3-tier hybrid RAG + parameterized SQL + live APIs, prompt-injection defense |
| 10 | `task-management.md` | Area K + Deliverable 7 (Task Execution Workflow Diagram), projects, DAG dependencies, state machine |
| 11 | `approval-workflows.md` | Area L + Deliverable 8 (Approval Workflow Diagram), 4-tier matrix, 12 mandatory human/CEO gates, anti-self-approval |
| 12 | `audit-logging.md` | Area M, immutable/hash-chained trail, `AdminAuditService` integration, zero-secret guarantee |
| 13 | `notifications.md` | Area N, centralized channels, delivery tracking, preferences, CEO urgent escalation |
| 14 | `reporting.md` | Area O, role-tailored BI & operational dashboards, `Africa/Lagos` / multi-TZ parity, export safety |
| 15 | `api-architecture.md` | Area P + Deliverable 14 (Integration Contracts), `/api/v1/hacos/*` specs, request/response examples |
| 16 | `security-threat-model.md` | Area Q + Deliverables 9 & 15 (Security Architecture Diagram & Threat Model), 13 threat vectors, Tool Policy Gateway |
| 17 | `database-architecture.md` | Area R + Deliverable 10 (Database ER Diagram), 20+ proposed `hacos_*` tables + verified existing reuse map |
| 18 | `deployment-architecture.md` | Area S + Deliverable 11 (Deployment Architecture Diagram), cPanel PHP-FPM/cron realities, Stage 1/2 workers, rollback |
| 19 | `monitoring-recovery.md` | Area T + Deliverable 12 (Monitoring & Recovery Diagram), DLQ, circuit breakers, backups, RPO/RTO, DR |
| 20 | `architecture-decisions.md` | Deliverable 16 (ADRs 001–012), verified alternatives, consequences, and unresolved decisions |

---

## 3. Core Architectural Invariants (Non-Negotiable)

1. **Zero Bypass of CEO & Human Authority:** AI employees and the Chief of Staff cannot override CEO directives, self-escalate permissions, self-approve restricted actions, or mutate production code/DB/wallets/credentials directly.
2. **Backend Tool Policy Gateway:** AI models never execute raw SQL, shell commands, cPanel APIs, or read secret stores. Every tool invocation passes through a deterministic PHP policy validator (`HacosToolGatewayService`) checking role, scope, budget, rate limit, and approval tokens.
3. **Provider & Model Independence:** Business workflows call `AiProviderGateway` using abstract capabilities and policy rules, never vendor-specific payloads.
4. **Evidence-Grounded Operations:** Operational metrics and financial balances come exclusively from parameterized read-only MySQL views or verified backend services (`AccountingBiService`, `WalletService`, `ServiceAvailabilityService`), never hallucinated from unstructured text.
5. **Untrusted Data Isolation:** All retrieved documents, customer inputs, external webhooks, and third-party API strings are treated as untrusted data and encapsulated outside system/tool authority boundaries.
