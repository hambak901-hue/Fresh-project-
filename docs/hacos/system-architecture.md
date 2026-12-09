# Area A — Overall System Architecture (`docs/hacos/system-architecture.md`)

**Status:** Phase C Foundation Implemented Locally (`HacosController`, `HacosPermissionService`, `HacosFeatureFlagService`, `HacosFoundationService`, React `HacosWorkspace`); Future Phases D–F (AI Runtime, Gateway, RAG, Tasks, Approvals, Cron) remain locked/deferred.

---

## 1. System Boundaries & Verified Baseline Integration

### 1.1 Verified Existing System Facts
- **Frontend:** React 19 SPA compiled by Vite 8 + TypeScript 7 + Tailwind CSS 4 (`src/App.tsx`, `src/lib/api.ts`), deployed as static assets + PWA service worker (`dist/sw.js`) under cPanel `public_html/`.
- **Backend:** Pure PHP 8.3 REST API behind `backend/index.php` and `HambakTech\Core\Router`, returning the standard envelope from `HambakTech\Core\Response` (`{ success, status, message, data, timestamp }`).
- **Auth & Security:** `HambakTech\Core\Auth` enforces HS256 JWT tokens backed by MySQL `user_sessions` (`jti`), `token_version`, User-Agent fingerprint checks (`uaf`), and `DashboardConfigService` role/permission hydration. `RateLimitMiddleware` enforces tiered limits (`auth_strict`, `admin_financial_mutation`, `transactional_write`, `general_api`).
- **Database:** Single MySQL 8.0 (`InnoDB`, `utf8mb4_unicode_ci`) instance managed via `HambakTech\Core\Database`.

### 1.2 Proposed HACOS System Boundaries
HACOS sits **inside** the existing HambakTech administrative trust boundary as an internal corporate operating layer—never as a public customer-facing chatbot and never as an unconstrained autonomous server agent:
- **Boundary 1 — Human Executive & Admin Console Boundary:** React 19 SPA routes/tabs rendered only inside the authenticated internal console (`SuperAdminDashboard` / department workbenches), communicating over HTTPS Bearer JWT with `/api/v1/hacos/*`.
- **Boundary 2 — HACOS Core Orchestration & Policy Boundary (PHP 8.3):** New `HambakTech\Services\Hacos\*` modules executing inside the existing PHP backend. Controls department state, task workflows, 4-tier approval gates, corporate knowledge retrieval, tool policy enforcement, and audit chaining.
- **Boundary 3 — AI Provider Gateway Boundary:** Dedicated outbound HTTPS gateway (`AiProviderGateway`) translating standardized `AiRequest` contracts to external AI APIs (Runware, Gemini, OpenAI-compatible, Anthropic, TTS/STT, Embeddings) using encrypted credentials stored outside webroot (`system_settings` / `.env`).
- **Boundary 4 — HambakTech Domain Read/Action Boundary:** Read-only parameterized adapters reading existing operational tables (`accounting_entries`, `wallet_ledger`, `telecom_orders`, `verification_records`, `academy_*`, `service_availability_*`) and **approval-gated** service adapters invoking existing core services (`CustomerNotificationDispatcher`, `AccountingBiService`, `ServiceAvailabilityService`). Direct writes to `wallets`, `wallet_ledger`, `.env`, or production deployment scripts by AI are **strictly prohibited**.
- **Boundary 5 — Async Execution Boundary:** Stage 1 cPanel PHP CLI Cron runner (`backend/cron/hacos_worker.php`) with `flock` locking; Stage 2 optional external isolated worker runtime communicating exclusively via HMAC-SHA256 + request-signed internal callback endpoints.

---

## 2. System Architecture Diagram (Deliverable 1)

```mermaid
flowchart TB
    subgraph Clients["1. Authenticated Client Layer (React 19 + Vite 8 + Tailwind 4 + PWA)"]
        CEOUI["CEO / Executive Cockpit"]
        COSUI["Chief of Staff Command Hub"]
        DeptUI["Department & Admin Workbenches"]
        CustPortal["Existing Customer / Student / Agent / Instructor Portals (Isolated)"]
    end

    subgraph Edge["2. Edge & API Security Gateway (Apache/LiteSpeed + PHP 8.3 backend/index.php)"]
        HTAccess[".htaccess HTTPS/HSTS & Security Denials"]
        RateLimit["RateLimitMiddleware (IP + HACOS User/Budget Tier)"]
        AuthCore["HambakTech\\Core\\Auth (HS256 JWT + user_sessions + MFA + RBAC)"]
        Router["HambakTech\\Core\\Router (/api/v1/hacos/*)"]
    end

    subgraph HACOS["3. HACOS Core Orchestration Layer (PHP 8.3 Services)"]
        GovEngine["Executive & Approval Engine (4-Tier Gates, Anti-Self-Approval)"]
        TaskEngine["Task, Project & Reporting Engine (CoS Briefings, SLAs)"]
        AgentRuntime["AI Employee Orchestrator (Role, Budget, Turn & Tool Caps)"]
        ToolGateway["Backend Tool Policy Gateway (Allowlist, Param Schema, Approval Token)"]
        KnowledgeSvc["Corporate Knowledge Engine (Hybrid RAG + Read-Only SQL Views)"]
        AiGateway["Central AI Provider Gateway (Routing, Retries, Cost, Failover)"]
        AuditLedger["Tamper-Evident Audit Bridge (AdminAuditService + Hash Chain)"]
        NotifBridge["Notification Router (CustomerNotificationDispatcher + WebPush + Mail)"]
    end

    subgraph ExistingCore["4. Existing HambakTech Platform Services (Preserved)"]
        AcctSvc["AccountingBiService & PricingSafeguardService"]
        AvailSvc["ServiceAvailabilityService & ProviderManager"]
        WalletSvc["WalletService (Human-Approved Only — AI Read-Only)"]
    end

    subgraph Data["5. MySQL 8.0 (InnoDB, utf8mb4_unicode_ci) & Private Storage"]
        HacosDB[("hacos_* Tables: depts, ai_employees, tasks, approvals, models, knowledge, budgets, audit_events")]
        CoreDB[("Existing Tables: users, roles, audit_logs, system_settings, accounting_*, telecom_orders, notifications")]
        PrivStore[("Outside Webroot Storage (.env, PRIVATE_STORAGE_ROOT / Knowledge Docs)")]
    end

    subgraph External["6. External AI & Operational Providers"]
        Runware["Runware Adapter (Image/Media)"]
        TextLLMs["Gemini / OpenAI / Anthropic Adapters"]
        EmbedAudio["Embedding & Audio/TTS Adapters"]
        OpsVendors["Existing Vendors (Paystack, UlamaData, VTpass, 2SureVerify, SMTP)"]
    end

    subgraph Workers["7. Asynchronous Processing Boundary"]
        CronWorker["Stage 1: cPanel PHP CLI Cron Runner (1-min step, flock lock)"]
        ExtWorker["Stage 2 (Optional): Isolated External Worker (Signed HMAC Worker API)"]
    end

    CEOUI & COSUI & DeptUI -->|"HTTPS + Bearer JWT"| HTAccess --> RateLimit --> AuthCore --> Router
    CustPortal -.->|"Blocked from /api/v1/hacos/*"| AuthCore
    Router --> GovEngine & TaskEngine & KnowledgeSvc
    TaskEngine --> AgentRuntime
    AgentRuntime --> KnowledgeSvc
    AgentRuntime -->|"Tool Call Request"| ToolGateway
    ToolGateway -->|"Verified & Approved"| ExistingCore
    ToolGateway -->|"Verified Notice"| NotifBridge
    AgentRuntime -->|"AiRequest"| AiGateway
    AiGateway --> Runware & TextLLMs & EmbedAudio
    ExistingCore --> OpsVendors
    GovEngine & TaskEngine & ToolGateway & AiGateway --> AuditLedger
    AuditLedger --> HacosDB & CoreDB
    KnowledgeSvc --> HacosDB & PrivStore
    KnowledgeSvc -->|"Parameterized Read-Only Views"| CoreDB
    CronWorker -->|"CLI Bootstrap"| TaskEngine
    ExtWorker -.->|"HTTPS + HMAC + Nonce"| Router
```

---

## 3. Component Interaction & Quality Specification

### 3.1 Frontend & Backend Responsibilities
- **Frontend (`src/components/admin/hacos/*`, future Phase):** Renders CEO cockpit, Chief of Staff briefing board, department queues, model/provider registries, knowledge manager, and approval inbox. Performs client-side form ergonomics only; **never** holds AI provider keys, cost secrets, or authoritative permission checks.
- **Backend (`backend/controllers/Hacos*`, `backend/services/Hacos/*`):** Owns all business state transitions, permission verification, tool allowlisting, token budgeting, prompt assembly, untrusted-data fencing, provider API calls, cost calculation, and audit emission.

### 3.2 Internal Service Communication
- **In-Process Service Invocation (cPanel PHP-FPM):** Services call typed PHP service classes (`HacosTaskService`, `HacosApprovalService`, `HacosToolGatewayService`, `AiProviderGateway`) sharing `Database::getInstance()` for transactional consistency (`withTransaction()`).
- **Zero Duplicate Cross-Module Logic:** Reporting calls `AccountingBiService`; emails/in-app/Web Push call `CustomerNotificationDispatcher` and `WebPushService`; audit writes bridge into `AdminAuditService::record()`; provider availability reads `ServiceAvailabilityService`.

### 3.3 Database Access Strategy
- All queries use parameterized PDO prepared statements through `HambakTech\Core\Database`.
- **Separation of Write Scope:**
  - Interactive customer/payment/accounting tables (`wallets`, `wallet_ledger`, `accounting_entries`, `telecom_orders`, `users.role`) remain owned by existing HambakTech services.
  - HACOS services own `hacos_*` operational tables.
  - AI employees **never** get raw SQL access; structured business queries run only via pre-authored, department-scoped read-only PHP query methods in `HacosStructuredDataTool`.

### 3.4 AI Provider Communication & External Integrations
- Outbound AI calls route exclusively through `AiProviderGateway` via PHP `cURL` with explicit connect/read timeouts, TLS verification (`CURLOPT_SSL_VERIFYPEER = true`), response size bounds, redacted error logs, and `hacos_ai_usage_logs` metering.
- Operational external providers (Paystack, UlamaData, VTpass, 2SureVerify, Veripine, Randa, Termii, SMTP) remain encapsulated behind existing adapters (`ServiceProviderAdapterInterface`, `ProviderManager`, `MailService`) and are unreachable by AI without explicit policy + approval gates.

### 3.5 Background Processing
- Interactive HTTP requests from the React admin console **must not** block on multi-step AI agent loops or document chunking/embedding batches.
- Long-running tasks enqueue jobs in `hacos_jobs` inside MySQL.
- **Stage 1 (cPanel native):** Minute-level PHP CLI cron (`backend/cron/hacos_worker.php`) protected by `flock` processes bounded batches within PHP memory/time budgets.
- **Stage 2 (Scale-out option):** When job volume/latency demands continuous workers, an isolated external worker polls/receives signed work units over `/api/v1/hacos/worker/*` without direct MySQL exposure over the public internet unless tunneled/allowlisted.

### 3.6 Multi-Tenant & Multi-Country Expansion Strategy
To support additional countries (e.g., Ghana, Kenya, UK, regional subsidiaries) and multi-entity tenants without rewriting schemas:
1. **Tenant & Country Scope Keys:** Core HACOS tables carry `tenant_id VARCHAR(36) DEFAULT 'hambak_ng'` and `country_code CHAR(2) DEFAULT 'NG'`, plus `currency_code CHAR(3) DEFAULT 'NGN'` and `timezone VARCHAR(64) DEFAULT 'Africa/Lagos'`.
2. **Country Regulatory & Knowledge Packs:** Compliance rules, tax/fee rules, KYC ID formats, and operating hours live as versioned rows in `hacos_country_configs` and scoped `hacos_knowledge_documents` (`country_code` + `department_id`).
3. **Currency-Safe Metering & Budgeting:** AI provider costs are captured in provider billing currency (`USD`) and converted via dated FX snapshot (`fx_rate_applied`, `cost_local`, `currency_code`) into `hacos_ai_usage_logs` and `hacos_budgets`.
4. **Hard Isolation Filtering:** Every query, knowledge retrieval, and task assignment enforces mandatory `WHERE tenant_id = :tid` and `country_code IN (:allowed_countries)` predicates derived from the caller's verified JWT/department scope—never from unvalidated client input.

---

## 4. Architecture Quality Checklist (Overall System)
- **Error Handling:** Typed exceptions mapped to `Response::error()` with correlation `request_id`; background job failures retry with backoff and land in `hacos_job_dead_letters`.
- **Security:** Default-deny RBAC, tool policy gateway, secret zero-trust (keys only decrypted inside `AiProviderGateway`), prompt-injection sanitization.
- **Scaling:** Stateless PHP HTTP layer, composite-indexed MySQL `hacos_*` tables, read-replica/external-worker-ready job contract, optional external vector store swap behind `KnowledgeIndexAdapterInterface`.
- **Testing:** Unit tests on policy rules/state machines/redaction, contract mocks for AI adapters, integration tests on staging DB (`qfqzpeqx_staging`) before any prod promotion.
- **Monitoring:** Heartbeat records (`hacos_worker_heartbeats`), AI provider circuit states, queue lag gauges, budget burn-rate alerts, and `error_log` hygiene.
