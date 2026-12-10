# Area Q — Security Architecture & Threat Model (`docs/hacos/security-threat-model.md`)

**Status:** Phase C + Phase D + Phase E + **Phase F & Phase G Security Controls Implemented & Audited Locally** (AEAD HKDF+AES-256-GCM Provider Key Vault, DNS/IPv6/Port/Redirect SSRF-Hardened `AiProviderGateway` & Transport Redaction, Atomic `SELECT ... FOR UPDATE` Budget Reservations & Idempotency Locks, `HacosToolRegistryService` Hard-Blocked Safety Locks, `HacosApprovalService` Anti-Self-Approval + SHA-256 Payload Lock; Background RAG/Tasks/Cron & Phase H Remain Hard-Locked)

---

## 1. Security Architecture Principles & Backend Tool Policy Gateway

### 1.1 Hard Isolation Invariants
1. **Zero Direct Infrastructure Access:** AI employees **never** possess database credentials, PDO handles, shell execution (`exec`/`shell_exec`), cPanel/FTP/SFTP APIs, file-system write access outside sandboxed draft records, or plaintext secret stores. Phases D & E enforce non-interactive isolation via `hacos_ai_identity_registry` + `hacos_ai_employees` (`login_blocked = 1`), zero `users` rows, `FORBIDDEN_AI_PERMISSIONS`, and `403 AI_ACTOR_FORBIDDEN` in `HacosPermissionService::resolveActorContext()`.
2. **Backend Tool Registry & Approval Policy Gate (`HacosToolRegistryService` & `HacosApprovalService`, Phase E):** Every tool call emitted during supervised runs is checked deterministically before execution:
   - Employee `status === 'active'` and atomic pre-flight USD budget reservations (`hacos_budget_reservations` + `SELECT ... FOR UPDATE` on `hacos_budgets.reserved_usd`) enforce headroom before dispatch and across failover cost reallocations (`BUDGET_HARD_STOP_REACHED`), releasing on failure and deduplicating `idempotency_key` replays (`409 DUPLICATE_INFLIGHT_REQUEST`).
   - `tool_key` exists in `hacos_ai_tools`, is NOT marked `is_hard_blocked = 1` (`HARD_BLOCKED_TOOL`, e.g., `direct_wallet_mutation`, `modify_system_credentials`), and is assigned actively in `hacos_ai_employee_tools` for that `ai_employee_id`.
   - Required `department_code` and `country_code` match the caller's authorized scope, and provider endpoints in `HacosAiProviderService::assertSafeProviderUrl()` / `cryptoAndSsrf.ts` enforce HTTPS on port `443`, reject URL userinfo (`user:pass@`), reject internal TLDs (`.local`, `.internal`, `.localhost`), resolve DNS hostnames before dispatch against all private/reserved IPv4 & IPv6 CIDRs (`127.0.0.0/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `::1`, `fc00::/7`, `fe80::/10`, `::ffff:*`), disable HTTP redirects (`CURLOPT_FOLLOWLOCATION = false` / `redirect: 'manual'`), redact query-key/Bearer secrets from transport errors, and fail closed with `401 MISSING_CREDENTIALS` when encrypted keys are absent.
   - Action Tier classification: Tier 1 runs read/draft logic; Tier 2–4 halts unless a valid, unconsumed, payload-hashed (`payload_sha256`) `hacos_approvals` record is approved by a non-requestor human (`SELF_APPROVAL_BLOCKED` / `CEO_REQUIRED_TIER4`).
3. **Phase D Identity & Session Invariants:** `HacosIdentityService` blocks self-escalation (`403 SELF_ESCALATION_FORBIDDEN`), blocks non-CEO role rank escalation (`403 ROLE_RANK_ESCALATION_BLOCKED`), enforces explicit `deny` precedence over `allow` in `hacos_user_permission_overrides`, prevents non-superadmins from injecting `hacos.ceo.governance`/`hacos.role.ceo`, rotates `users.token_version` and revokes active `user_sessions` on every role/permission/CEO mutation, and dual-writes to `hacos_permission_history`, `hacos_audit_events` (SHA-256 hash chain), and `AdminAuditService`.

---

## 2. Security Architecture Diagram (Deliverable 9)

```mermaid
flowchart TB
    User["Human Actor (CEO / CoS / Dept Head / Staff)"] -->|"HTTPS TLS + HS256 JWT + MFA"| Edge["Apache/LiteSpeed .htaccess + RateLimitMiddleware"]
    Edge --> Auth["HambakTech\\Core\\Auth + user_sessions + Token Version"]
    Auth --> RBAC["HacosRbacService (Role + Dept + Country Scope)"]

    RBAC --> Orch["HacosAgentOrchestrator"]
    Orch --> Fence["Untrusted Data Fence (<untrusted_data> + Injection Scanner)"]
    Fence --> AiGw["AiProviderGateway (TLS, Timeout, Encrypted Keys Vault)"]
    AiGw -.->|"Untrusted Model Text / JSON"| Orch

    Orch -->|"Proposed Tool Call"| ToolGw{"HacosToolGatewayService (Policy Gate)"}
    ToolGw -->|"Schema / Allowlist / Scope Violation"| Block["403 Block + SEV-1/Compliance Alert + Audit"]
    ToolGw -->|"Tier 2/3/4 Restricted"| ApprGate["HacosApprovalService (Human/CEO + Payload SHA-256)"]
    ApprGate -->|"Approved + Consumed"| SafeHandlers
    ToolGw -->|"Tier 1 Permitted Read/Draft"| SafeHandlers["Scoped PHP Tool Handlers (Parameterized SQL Views / Service Facades)"]

    SafeHandlers & ToolGw & ApprGate --> Audit["AdminAuditService + hacos_audit_events (SHA-256 Chain, Secret/PII Redacted)"]
```

---

## 3. Comprehensive Threat Model (Deliverable 15 — All 13 Threat Vectors)

| # | Threat Vector | Severity | Likelihood | Preventive & Architectural Mitigations | Detection & Alerting | Residual Risk |
|---|---|---|---|---|---|---|
| 1 | **Unauthorized Access** | Critical | Medium | Reuse hardened HS256 JWT + `user_sessions` (`jti` revocation, UA binding, idle timeout) + MFA for Tier 3/4 + `.htaccess` HTTPS/HSTS + strict block on customer/portal roles entering `/api/v1/hacos/*`. | `RateLimitMiddleware` `429`, `Auth` hijack revocation logs (`ua_mismatch`), `401`/`403` bursts trigger Security alert. | Low (depends on user credential hygiene & rotation). |
| 2 | **Privilege Escalation** | Critical | Medium | Server-side `HacosRbacService` checks on every route; AI employees excluded from `users` table; anti-self-escalation rules block modifying own role/permissions/tools (`403`). | Immediate SEV-1 alert on denied `staff`/`permissions`/`role` mutation attempts in `hacos_audit_events`. | Low. |
| 3 | **Prompt Injection (Direct & Indirect)** | High | High | Strict instruction/data boundary (`<untrusted_knowledge>` tags), ingestion sanitizer stripping hidden Unicode/pseudo-tool tags, zero raw SQL/shell tools, Tier 2–4 mutations require deterministic human approval bound to `payload_sha256`. | Tool Gateway pattern-matches injection markers & unauthorized tool attempts → auto-aborts run + flags `AI-TECH-SEC-02` & Compliance. | Medium (novel phrasing can still confuse summaries, but **cannot** execute unauthorized actions). |
| 4 | **Data Leakage (PII / Margins / Secrets)** | Critical | Medium | Knowledge retrieval pre-filters `department_id`, `country_code`, and `classification`; customer NIN/BVN masked via `Security::maskId()`; telecom/vendor wholesale costs isolated from non-FIN scopes; `AdminAuditService::redactDetails()` strips secrets/binaries. | Regex DLP scan on AI outputs & audit records before persistence/notification dispatch. | Low–Medium (mitigated by strict field projection in SQL views). |
| 5 | **API Abuse / Token Exhaustion** | High | High | Tiered `RateLimitMiddleware` (`hacos_ai_invoke`, `hacos_governance_write`), per-employee `max_tokens_per_run`, `max_steps_per_run`, daily/monthly USD budget hard stops (`hacos_budgets`). | Alert at 80% budget burn; auto-lock at 100%; `X-RateLimit-*` 429 spikes logged. | Low. |
| 6 | **Credential Exposure** | Critical | Medium | All AI/provider keys stored strictly in outside-webroot `.env` or AES-256-CBC encrypted (`Hambak\Core\Encryption`); `.htaccess` blocks `.env*`, `php.ini`, `.user.ini`, `Paste_*`, backups; zero keys returned to SPA or logged. | Scheduled security audit script + redaction checks; Phase A0 cleanup closes existing paste exposure once deployed. | Low (once leaked cPanel/FTP creds are rotated). |
| 7 | **Model / Provider Compromise** | High | Low | `AiProviderGateway` treats provider responses as untrusted text/JSON; strict JSON schema validation; zero direct execution of model code; Compliance `data_retention` policy restricts sensitive depts (`FIN`/`COMP`/`HR`) to vetted enterprise endpoints; instant provider pause toggle. | Provider error/latency anomaly monitor + unexpected tool-call burst alerts. | Low–Medium. |
| 8 | **Malicious Documents** | High | Medium | Uploaded knowledge docs pass MIME/magic-byte check, size cap, quarantined private storage outside `public_html` (`PRIVATE_STORAGE_ROOT`), active HTML/JS stripping, and human publish approval (`pending_review` → `published`). | Scanner flags active scripts/suspicious instructions during ingestion and blocks publishing. | Low. |
| 9 | **Insecure Tool Execution** | Critical | Medium | Zero dynamic code eval, zero raw shell, zero raw SQL from LLM; every tool uses typed PHP allowlist + parameterized PDO + SSRF domain allowlist (outbound HTTP tools restricted to registered gateway endpoints). | Every tool call & rejected argument schema logged with `request_id` in `hacos_audit_events`. | Low. |
| 10 | **Insider Threats (Admin / CoS / Staff)** | High | Medium | Separation of duties (`auditor` read-only; `chief_of_staff` blocked from financial/prod/RBAC approvals); dual control on Tier 4 money/deploy/RBAC; step-up MFA; tamper-evident SHA-256 hash-chained `hacos_audit_events`. | Nightly audit chain verifier + un-mutable CEO alerts on permission/budget/export spikes. | Medium (mitigated by hash-chaining & dual control). |
| 11 | **Cross-Department Data Exposure** | High | Medium | Mandatory SQL predicate `(department_id = :actor_dept OR id IN (:shared_depts))` and `country_code IN (:allowed)` injected in PHP service layer; knowledge chunks inherit document classification & dept IDs. | Cross-dept `403` violation logs reviewed by Compliance (`COMP`). | Low. |
| 12 | **Financial Abuse (Wallets / Refunds / Cost)** | Critical | Medium | AI employees have **strict read-only** access to financial views (`AccountingBiService`) and **zero** access to `WalletService::credit/debit` or `RefundGuardService`. Any financial adjustment/refund/transfer requires Tier 4 CEO + Human Finance approval + `PricingSafeguardService` floor checks. | `AccountingBiService::runShortageDetectionScan()` hourly scan + immediate CEO/Finance alert. | Low. |
| 13 | **Unauthorized Production Changes** | Critical | Medium | Zero cPanel/FTP/deploy tools exposed to AI or CoS; production deploys & SQL migrations require Tier 4 CEO approval token + prior staging verification checklist + off-webroot backup snapshot. | Integrity/hash monitor + Git baseline drift audit. | Low. |
