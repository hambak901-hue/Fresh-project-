# Deliverable 16 — Architecture Decision Records (`docs/hacos/architecture-decisions.md`)

**Status:** Phase B Architecture Design Baseline (All ADRs `PROPOSED` awaiting Owner/CEO Phase B sign-off)

---

### ADR-001: Integrate HACOS Directly Into Existing HambakTech PHP 8.3 + React 19 Platform
- **Decision ID:** ADR-001
- **Status:** Proposed
- **Context:** HambakTech already runs a production-proven React 19 + Vite 8 SPA and pure PHP 8.3 REST backend on cPanel with mature auth, RBAC, wallet ledger, BI accounting, and Web Push services.
- **Decision:** Build HACOS as modular `HambakTech\Services\Hacos\*` backend services + `/api/v1/hacos/*` controllers and React admin tabs inside the existing application rather than creating a separate Next.js/Node/FastAPI monolith.
- **Alternatives Considered:** Separate Node/TypeScript or Python microservice with separate auth & UI.
- **Consequences:** Single authentication/RBAC source of truth, direct reuse of `AdminAuditService`, `AccountingBiService`, `WebPushService`, and cPanel hosting compatibility; avoids split-brain user permissions.
- **Risks:** Shared PHP process pool could be impacted by slow AI HTTP calls unless bounded by timeouts and offloaded to async job queues (mitigated by ADR-006).

---

### ADR-002: Additive `hacos_*` Schema on Existing MySQL 8.0 InnoDB Database
- **Decision ID:** ADR-002
- **Status:** Proposed
- **Context:** Production runs MySQL `8.0.42` (`InnoDB`, `utf8mb4_unicode_ci`) with 60+ existing business tables.
- **Decision:** Store all HACOS operational, governance, budget, and audit tables in the existing MySQL 8.0 database under an additive `hacos_` table prefix, reusing `users`, `audit_logs`, `notifications`, and `system_settings` via foreign keys/logical references. Reject introducing PostgreSQL or Prisma.
- **Alternatives Considered:** Provisioning a secondary PostgreSQL + Prisma database solely for HACOS.
- **Consequences:** Transactional consistency across tasks/approvals/budgets/audit logs without distributed two-phase commit complexity or extra database hosting cost.
- **Risks:** Vector similarity scale on MySQL (addressed in ADR-005) and noisy background writes impacting interactive queries (mitigated via indexing and bounded cron batch sizes).

---

### ADR-003: Provider-Independent `AiProviderGateway` Using Adapter Contracts
- **Decision ID:** ADR-003
- **Status:** Proposed
- **Context:** HACOS requires text, structured JSON, image generation (e.g., Runware), audio, and embeddings across multiple external vendors without vendor lock-in.
- **Decision:** Introduce `AiProviderAdapterInterface` and `AiProviderGateway` (modeled directly on HambakTech's existing `ServiceProviderAdapterInterface` + `ProviderManager`) standardizing requests, responses, timeouts, retries, cost metering, and encrypted key resolution.
- **Alternatives Considered:** Direct vendor SDK calls embedded inside department controllers or frontend browser calls.
- **Consequences:** Zero frontend key exposure, swappable providers (Gemini, Runware, OpenAI, Anthropic, future vendors), and uniform cost/audit logging.
- **Risks:** Lowest-common-denominator feature mismatch across vendors (mitigated by explicit `capabilities_json` declaration per model).

---

### ADR-004: Database-Driven Model Registry & Capability-Checked Routing
- **Decision ID:** ADR-004
- **Status:** Proposed
- **Context:** AI model names, token limits, and prices change frequently; hardcoding model IDs or prices causes stale outages and unmonitored spend.
- **Decision:** Manage all models, pricing rates (`pricing_verified_at` required), limits, department restrictions, and primary/fallback employee bindings in `hacos_ai_models` and `hacos_employee_model_assignments`.
- **Alternatives Considered:** Static PHP config arrays or `.env` model strings.
- **Consequences:** Administrators can swap models, pause degraded endpoints, and enforce budget caps live with full audit diffs and zero code deploys.
- **Risks:** Misconfigured pricing rows could misstate internal cost dashboards (mitigated by `unverified_cost` activation lock matching `PricingSafeguardService`).

---

### ADR-005: Three-Tier Hybrid Corporate Knowledge Architecture (MySQL Hybrid RAG + Parameterized SQL + Live APIs)
- **Decision ID:** ADR-005
- **Status:** Proposed
- **Context:** Answering financial/operational queries via RAG alone risks hallucinated numbers; letting LLMs run free-form SQL risks data leaks and injection.
- **Decision:** Separate unstructured document RAG (`hacos_knowledge_documents` + `hacos_knowledge_chunks` using MySQL `FULLTEXT` pre-filtering + PHP float32 cosine re-ranking) from exact operational truth (pre-authored parameterized PHP SQL views and internal services), with strict `<untrusted_knowledge>` isolation behind `KnowledgeIndexAdapterInterface`.
- **Alternatives Considered:** External vector DB (Pinecone/Qdrant/pgvector) on Day 1, or LLM text-to-SQL.
- **Consequences:** Zero new infrastructure on cPanel while keeping future external vector index migration a one-adapter swap once chunks exceed ~100k; eliminates LLM SQL-injection risk.
- **Risks:** PHP cosine re-ranking latency if candidate cap `K` is set too high (mitigated by `FULLTEXT` + department/country pre-filters capping `K <= 150`).

---

### ADR-006: Two-Stage Background Execution Compatible With cPanel Cron & Optional External Workers
- **Decision ID:** ADR-006
- **Status:** Proposed
- **Context:** Shared cPanel hosting supports minute-level PHP CLI cron (`flock` lockable) but does not guarantee persistent daemonized workers, while multi-step AI runs exceed safe interactive PHP-FPM HTTP timeouts.
- **Decision:** Stage 1 runs interactive requests asynchronously via `hacos_jobs` drained by a `flock`-guarded 1-minute cPanel PHP CLI cron worker (`hacos_worker.php`). Stage 2 optionally attaches a stateless external worker via HMAC-signed `/api/v1/hacos/worker/*` APIs if throughput exceeds cPanel cron capacity.
- **Alternatives Considered:** Synchronous long-running HTTP requests inside Apache/PHP-FPM, or assuming unverified systemd daemons on cPanel.
- **Consequences:** Immediate compatibility with current cPanel hosting and clean horizontal escape hatch later without rewriting business logic.
- **Risks:** Up to ~60s queue pickup latency under Stage 1 cron (acceptable for async briefings, indexing, and background AI tasks; documented in SLAs).

---

### ADR-007: Four-Tier Approval Governance & Strict Anti-Self-Approval Engine
- **Decision ID:** ADR-007
- **Status:** Proposed
- **Context:** Autonomous AI actions touching money, customer records, security settings, or production deployments pose severe operational and legal risk.
- **Decision:** Enforce a 4-tier classification in `HacosApprovalService` requiring human/CEO approvals (`mfa_verified_at` + payload SHA-256 lock) for all 12 restricted categories, blocking AI self-approval and Chief of Staff bypasses at the PHP + DB boundary.
- **Alternatives Considered:** Prompt-only safety instructions telling the AI "ask before doing risky things."
- **Consequences:** Deterministic technical enforcement independent of LLM compliance.
- **Risks:** Approval queue latency for urgent operations (mitigated by explicit TTLs, SEV-1 Web Push alerts, and emergency escalation routing).

---

### ADR-008: Dual-Layer Tamper-Evident Audit Logging Bridging `AdminAuditService`
- **Decision ID:** ADR-008
- **Status:** Proposed
- **Context:** High-frequency AI runs and tool validations require full traceability without breaking or flooding existing `audit_logs`, while enterprise governance demands tamper-evidence.
- **Decision:** Record every AI/governance event in append-only `hacos_audit_events` linked by SHA-256 `prev_hash`/`event_hash` chains, dual-writing critical governance/security/approval events into existing `AdminAuditService` (`audit_logs`) with strict secret/PII redaction.
- **Alternatives Considered:** Overwriting existing `audit_logs` schema only, or logging to flat text files.
- **Consequences:** Existing `AuditLogsViewer` continues working seamlessly while Compliance gains cryptographic chain verification.
- **Risks:** Chain serialization contention under high concurrency (mitigated by dedicated lightweight audit append helper & sequential transaction lock or partitioned chain verification).

---

### ADR-009: Backend Tool Policy Gateway & Zero Direct Infrastructure Access for AI
- **Decision ID:** ADR-009
- **Status:** Proposed
- **Context:** Indirect prompt injection inside customer tickets or corporate docs could attempt to coerce an AI employee into calling dangerous tools.
- **Decision:** Route all AI tool calls through `HacosToolGatewayService` validating employee allowlists, JSON schemas, department/country scopes, and Tier 2–4 approval tokens; prohibit AI access to shell, cPanel, FTP, `.env`, or raw SQL.
- **Alternatives Considered:** Giving AI agents broad internal HTTP/DB client utilities gated only by system prompt rules.
- **Consequences:** Even a fully prompt-injected model cannot exfiltrate `.env` secrets, alter wallets, or run unauthorized mutations.
- **Risks:** New tools require explicit schema registration in `HacosToolRegistry` before use (intentional secure-by-default friction).

---

### ADR-010: Multi-Tenant & Multi-Country Readiness via Scope Keys & Currency Ledger Isolation
- **Decision ID:** ADR-010
- **Status:** Proposed
- **Context:** HambakTech plans expansion across additional countries, currencies, regulatory regimes, and subsidiaries beyond Nigeria (`NGN` / `Africa/Lagos`).
- **Decision:** Embed `tenant_id`, `country_code`, `currency_code`, and `hacos_country_configs` into core HACOS entities from Phase C schema creation, capturing both provider USD cost and dated local currency conversions, and filtering all queries/knowledge/tasks by actor country scope.
- **Alternatives Considered:** Retrofitting country/tenant columns after thousands of rows exist or deploying separate codebases per country.
- **Consequences:** Seamless regional expansion via DB config + scoped knowledge packs without code forks.
- **Risks:** Slightly wider composite indexes on HACOS tables (negligible overhead at MySQL 8.0 scale).

---

## Unresolved Technical Decisions (Requiring Owner Input Before Phase C)
1. **Primary & Fallback AI Vendors to Provision First:** Confirm exact approved vendor lineup (e.g., Gemini + Runware + OpenAI/Anthropic) and compliance data-retention tier before procuring/storing keys.
2. **Stage 1 vs. Stage 2 Worker Timing:** Confirm starting on cPanel 1-minute CLI cron (`Stage 1`) for initial Phase C rollout until job concurrency warrants an external worker.
3. **CEO Identity Mapping:** Confirm whether `ceo` maps directly to the primary `superadmin` user account (with mandatory TOTP MFA) or a dedicated `ceo` role/flag in `users`.
4. **First Expansion Country Target:** Confirm next planned `country_code` / currency after `NG`/`NGN` to finalize initial `hacos_country_configs` schema defaults.
