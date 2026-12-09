# Area M — Tamper-Evident Audit Logging Architecture (`docs/hacos/audit-logging.md`)

**Status:** Phase B Architecture Design Specification

---

## 1. Integration with Verified Existing Audit Engine

- **Verified Existing System:** `HambakTech\Services\AdminAuditService` already implements append-only `INSERT` logging to MySQL `audit_logs` with:
  - Structured columns: `user_id`, `user_email`, `actor_role`, `action`, `entity_type`, `entity_id`, `outcome`, `request_reference`, `details` (JSON), `ip_address`, `user_agent`, `created_at`.
  - Built-in recursive redaction (`redactDetails()`) stripping passwords, PINs, API/webhook secrets, Bearer tokens, full NIN/BVN numbers (`Security::maskId()`), and binary base64 blobs (`[BINARY_OMITTED]`).
  - `buildDiff()` for redacted before/after value snapshots.
- **HACOS Audit Strategy:** Preserve `AdminAuditService` as the authoritative platform security log **and** add `hacos_audit_events` for high-volume, hash-chained AI & corporate governance telemetry—preventing bloat on `audit_logs` while providing cryptographic tamper-evidence.

---

## 2. Mandatory Fields & Hash-Chained Tamper-Evidence

### 2.1 Fields Captured on Every HACOS Event
| Field | Source & Purpose |
|---|---|
| `id` & `seq_no` | UUID primary key + strictly monotonic sequence ID (`AUTO_INCREMENT` / transactional sequence) enabling gap & tamper detection. |
| `actor_type` | `human | ai_employee | system | worker`. |
| `employee_id` | Nullable FK to `hacos_ai_employees.id` (populated whenever an AI employee acts or assists). |
| `human_user_id` | Nullable FK to `users.id` (populated for human initiators, supervisors, or approvers). |
| `department_id` & `country_code` | Operational scoping for department-level and country-level audit queries. |
| `action` | Canonical uppercase verb (e.g., `AI_RUN_COMPLETED`, `TOOL_INVOKED`, `TOOL_DENIED`, `APPROVAL_DECIDED`, `KNOWLEDGE_PUBLISHED`, `MODEL_PRICING_UPDATED`). |
| `resource_type` & `resource_id` | Target entity and UUID/code. |
| `request_id` | Propagated `X-Request-Id` / `REQ_*` correlation ID tracing HTTP → Orchestrator → Tool → AI Gateway. |
| `approval_id` | Reference to `hacos_approvals.id` whenever a gated action executes. |
| `before_after_diff_json` | Redacted snapshot computed via `AdminAuditService::buildDiff()`. |
| `result_status` | `success | denied | failed | escalated | blocked`. |
| `ip_address` & `device_info` | Safe client IP (`Security::resolveClientIp()`) and normalized `user_agent` for human actors (never raw auth headers). |
| `provider_id` & `model_id` | Populated for all AI model invocations (plus `usage_log_id`). |
| `prev_hash` & `event_hash` | `CHAR(64)` SHA-256 chain: `SHA256(prev_hash | seq_no | created_at_utc | actor_type | actor_id | action | resource_id | result_status | canonical_diff_hash)`. |

### 2.2 Tamper-Evident Guarantees (MySQL 8.0 Compatible)
1. **No UPDATE / DELETE Paths:** Application services expose `appendEvent()` and `verifyChain()` **only**—never update or delete methods. Production DB user privileges for web/worker pools should restrict `hacos_audit_events` and `audit_logs` to `SELECT, INSERT` (no `UPDATE`, `DELETE`, `DROP`).
2. **Nightly Hash Verification Job:** Scheduled cron job verifies sequential `prev_hash` → `event_hash` continuity over recent blocks and emits an immediate **SEV-1 Compliance & CEO alert** if any mismatch or sequence gap is detected.
3. **Dual Write for High-Severity Events:** Every Tier 2–4 approval, permission denial, RBAC change, security anomaly, and budget lock writes BOTH to `hacos_audit_events` (hash-chained) AND to existing `AdminAuditService::record()` (`audit_logs`) so existing `AuditLogsViewer` continues working seamlessly.

---

## 3. Strict Secret & PII Protection Policy
- All details pass through `AdminAuditService::redactDetails()` **plus** extended HACOS patterns redacting `X-Cron-Token`, `X-Worker-Signature`, Runware/Gemini/OpenAI/Anthropic API keys, VAPID private PEMs, and customer identity numbers before persistence.
- Prompts containing potentially sensitive operational inputs are stored summarized or hashed (`prompt_sha256`) in audit events unless Compliance debug retention is enabled with automatic 30-day purge.

---

## 4. Component Quality Profile
- **Permissions Required:** `hacos.audit.read` (`ceo`, `auditor`, `chief_of_staff` summary, `dept_head` own dept, `admin` with `audit`). **Zero roles—including CEO—may delete or alter audit history.**
- **Testing & Monitoring:** Unit tests verify tamper detection when a mock row is modified and assert zero secret leakage across nested payloads.
