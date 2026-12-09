# Area P — API & Integration Contract Architecture (`docs/hacos/api-architecture.md`)

**Status:** Phase B Architecture Design Specification (**Design Only — Zero Endpoints Implemented**)

---

## 1. Internal & External API Boundaries

### 1.1 Integration with Verified Existing HTTP Pipeline
- **Front Controller:** All routes dispatch through `backend/index.php` via `HambakTech\Core\Router`, returning `HambakTech\Core\Response` JSON envelopes (`{ success, status, message, data, timestamp }`).
- **Versioning Prefix:** HACOS routes live cleanly under **`/api/v1/hacos/*`** to prevent collisions with existing customer/admin routes (`/api/telecom/*`, `/api/verification/*`, `/api/neco/*`, `/api/admin/*`) and to enable future backward-compatible `/api/v2/hacos/*` evolution.
- **Boundary Split:**
  1. **Internal Console API (`/api/v1/hacos/*`):** Authenticated by human HS256 JWT (`HambakTech\Core\Auth::requireAuth()`) + `user_sessions` validation + `HacosRbacService` granular permission & department scope checks.
  2. **Internal Worker Callback API (`/api/v1/hacos/worker/*`):** Used ONLY if Stage 2 isolated external worker is enabled; secured via **HMAC-SHA256 request signing + timestamp replay window (`<= 60s`) + per-request nonce + IP/mTLS allowlist** (distinct from human JWTs).
  3. **External Webhooks Boundary:** Existing vendor webhooks stay isolated under `/api/wallet/paystack/webhook`, `/api/telecom/webhook`, etc. Future AI async media webhooks (e.g., async Runware/video jobs) route to `/api/v1/hacos/webhooks/:provider` with signature verification + `webhook_deliveries` replay deduplication before touching any state.

---

## 2. Cross-Cutting API Contracts (Deliverable 14)

### 2.1 Standard Headers & Correlation
- **Request:** `Authorization: Bearer <jwt>`, `X-Request-Id: <uuid-or-ref>` (generated server-side via `AdminAuditService::resolveRequestReference()` if omitted), `X-Idempotency-Key` (mandatory on state-mutating `POST` task/approval/budget writes), `X-Country-Scope` (optional filter, clamped strictly to actor's permitted countries).
- **Rate Limits (`RateLimitMiddleware` Extension):**
  - `hacos_read`: `180 req / 60s` per user/IP
  - `hacos_ai_invoke`: `20 req / 60s` per user (plus employee budget & concurrency caps)
  - `hacos_governance_write` (approvals, model/permission mutations): `30 req / 60s` fail-closed (`503` if limiter storage unavailable)
  - `hacos_worker_internal`: `300 req / 60s` signed worker pool

### 2.2 Standard Error Contract
Extends `Response::error()` cleanly:
```json
{
  "success": false,
  "status": "error",
  "code": "APPROVAL_REQUIRED",
  "message": "This action requires Tier 4 CEO approval before execution.",
  "request_id": "REQ_9F2A81C04B17D0E2",
  "errors": {
    "approval_id": "apr_0194b1e2-...",
    "required_tier": 4
  },
  "timestamp": "2026-12-09T12:30:00+01:00"
}
```

---

## 3. Representative Endpoint Specifications (Proposed Only)

| Method & Route | Purpose | Required Role / Permission | Rate Tier |
|---|---|---|---|
| `GET /api/v1/hacos/executive/overview` | CEO & CoS executive cockpit KPIs & pending Tier 4 count | `ceo` or `chief_of_staff` | `hacos_read` |
| `GET /api/v1/hacos/departments` | List 12 departments & KPIs (filtered to actor scope) | `hacos.data.read` | `hacos_read` |
| `GET/POST /api/v1/hacos/employees` | List/propose AI employee definitions | `hacos.data.read` / `ceo` (`POST` Tier 4) | `hacos_read` / `hacos_governance_write` |
| `POST /api/v1/hacos/tasks` | Create & assign a human or AI task | `hacos.tasks.create` + `assign` | `hacos_governance_write` |
| `POST /api/v1/hacos/tasks/:id/run` | Trigger bounded AI employee execution (enqueues `hacos_jobs`) | `hacos.tools.execute` + Dept Scope | `hacos_ai_invoke` |
| `GET /api/v1/hacos/approvals` | List approvals pending actor's review | `hacos.approvals.decide` or Requestor | `hacos_read` |
| `POST /api/v1/hacos/approvals/:id/decide` | Approve/Reject Tier 2–4 request (MFA check on Tier 3/4) | Designated Approver (Human != Requestor) | `hacos_governance_write` |
| `GET/POST /api/v1/hacos/models` | Manage AI model catalogue & verified pricing | `hacos.models.read` / `manage` | `hacos_read` / `hacos_governance_write` |
| `POST /api/v1/hacos/knowledge/documents` | Upload/index policy or SOP draft | `hacos.knowledge.write` | `hacos_governance_write` |
| `POST /api/v1/hacos/knowledge/query` | Permission-filtered hybrid RAG query with citations | `hacos.knowledge.read` | `hacos_read` |
| `GET /api/v1/hacos/reports/:type` | Daily/Weekly/Monthly/Compliance briefings (`?format=json\|csv`) | Scoped Report Perm | `hacos_read` |
| `GET /api/v1/hacos/audit/events` | Query hash-chained `hacos_audit_events` | `hacos.audit.read` (`auditor`/`ceo`) | `hacos_read` |

### 3.1 Representative Request / Response Example: `POST /api/v1/hacos/approvals/:id/decide`
**Request:**
```json
{
  "decision": "approved",
  "decision_note": "Verified staging regression 18/18 PASS and backup snapshot ready.",
  "mfa_code": "482910",
  "expected_payload_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
}
```
**Response (`200 OK`):**
```json
{
  "success": true,
  "status": "success",
  "message": "Approval granted and single-use execution token issued.",
  "data": {
    "approval_id": "apr_7c1d88a2-4a2b-4d0e-9a44-1f8e90c331ab",
    "status": "approved",
    "tier": 4,
    "decided_by_user_id": "usr_ceo_01",
    "mfa_verified_at": "2026-12-09T12:35:10+01:00",
    "expires_at": "2026-12-09T16:35:10+01:00",
    "audit_event_id": "haud_9012f..."
  },
  "timestamp": "2026-12-09T12:35:10+01:00"
}
```

### 3.2 Internal AI Gateway Contract (`AiRequest` → `AiResponse`)
```json
// Internal PHP DTO Input
{
  "request_id": "REQ_9F2A81C04B17D0E2",
  "employee_id": "AI-FIN-REC-01",
  "department_id": "FIN",
  "country_code": "NG",
  "capability": "text",
  "primary_model_id": "mdl_gemini_flash_latest",
  "fallback_model_id": "mdl_openai_mini",
  "max_output_tokens": 1500,
  "temperature": 0.1,
  "response_schema": "FinanceBriefingV1"
}
// Normalized PHP DTO Output (Zero raw vendor secrets/headers)
{
  "ok": true,
  "provider_code": "GEMINI",
  "model_id": "mdl_gemini_flash_latest",
  "failover_used": false,
  "content_text": "...",
  "structured_json": { "summary": "...", "anomalies": [] },
  "usage": { "input_tokens": 2140, "output_tokens": 418, "cost_usd": 0.00124, "cost_ngn": 1.98 },
  "latency_ms": 842
}
```
