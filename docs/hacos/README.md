# HACOS — HambakTech AI Company Operating System
## Master Architecture & Governance Documentation (Phases C–Y Staging-Verified; Phase Z Handover Completed)

**Document Version:** 3.0 (Phases A–Y Staging-Verified + **Phase Z** Final Audit & Handover `2026-12-13`; `76/76` Tests PASS)  
**Target Platform:** HambakTech Smart Digital Platform  
**Status:** Phases C–Y are implemented across MySQL `8.0.42` migrations/`SchemaSync` (**120** additive `hacos_*` tables, zero duplicate wallet/ledger tables), PHP `8.3.37` (`173/173` parse-clean files, **270** routes in `backend/index.php`), Express TypeScript parity, and React UI. Local build passes `tsc --noEmit` (`0` errors), `npm run lint`, Vite build, and **76/76** automated tests (`621.1 rps` Phase Y concurrent benchmark); live Staging (`https://staging.hambaktech.com.ng`, `qfqzpeqx_staging`, `qfqzpeqx_stg_rb`) passed PHP/MySQL symmetry, HTTPS functional & security checks, Phase Y HTTPS benchmark (`2.89 rps`), and SHA-256 audit chain integrity (`mismatch_count = 0`). Headless browser UI sweep for Phases T–Y remains `NOT VERIFIED` locally (`chromium` absent); local `.git` commits remain `BLOCKED` (no `.git`). All 6 mandatory safety locks remain closed; Production (`hambaktech.com.ng` / `qfqzpeqx_hambak`) untouched. See `hacos-a-z-traceability-matrix.md` and `phase-z-acceptance-report.md`.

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
