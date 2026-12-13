# Area P — API & Integration Contract Architecture (`docs/hacos/api-architecture.md`)

**Status:** Phases C–I Deployed & Verified on Staging (`/api/v1/hacos/*` & `/api/v1/knowledge/public`) — `task_orchestration` & `cron_worker` Locked (`false`)

---

## 1. Internal & External API Boundaries

### 1.1 Integration with Verified Existing HTTP Pipeline
- **Front Controller:** All routes dispatch through `backend/index.php` via `HambakTech\Core\Router`, returning `HambakTech\Core\Response` JSON envelopes (`{ success, status, message, data, timestamp }`).
- **Versioning Prefix:** HACOS routes live cleanly under **`/api/v1/hacos/*`** to prevent collisions with existing customer/admin routes (`/api/telecom/*`, `/api/verification/*`, `/api/neco/*`, `/api/admin/*`) and to enable future backward-compatible `/api/v2/hacos/*` evolution.
- **Boundary Split:**
  1. **Internal Console API (`/api/v1/hacos/*`):** Authenticated by human HS256 JWT (`HambakTech\Core\Auth::requireAuth()`) + `user_sessions` validation + `HacosPermissionService` granular permission, country & department scope checks.
  2. **Internal Worker Callback API (`/api/v1/hacos/worker/*`):** Reserved for **Phase F** (Stage 2 isolated external worker if enabled); secured via **HMAC-SHA256 request signing + timestamp replay window (`<= 60s`) + per-request nonce + IP/mTLS allowlist** (distinct from human JWTs).
  3. **External Webhooks Boundary:** Existing vendor webhooks stay isolated under `/api/wallet/paystack/webhook`, `/api/telecom/webhook`, etc. Future AI async media webhooks route to `/api/v1/hacos/webhooks/:provider` with signature verification + `webhook_deliveries` replay deduplication before touching any state.

---

## 2. Cross-Cutting API Contracts (Deliverable 14)

### 2.1 Standard Headers & Correlation
- **Request:** `Authorization: Bearer <jwt>`, `X-Request-Id: <uuid-or-ref>` (generated server-side via `AdminAuditService::resolveRequestReference()` if omitted), `X-Idempotency-Key` (mandatory on state-mutating `POST` task/approval/budget writes), `X-Country-Scope` (optional filter, clamped strictly to actor's permitted countries).
- **Rate Limits (`RateLimitMiddleware` Extension):**
  - `hacos_read`: `180 req / 60s` per user/IP
  - `hacos_ai_invoke`: `20 req / 60s` per user (plus employee budget & concurrency caps)
  - `hacos_governance_write` (approvals, model/permission/identity mutations): `30 req / 60s` fail-closed (`503` if limiter storage unavailable)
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

## 3. Implemented Phase C, D & E Endpoints

### 3.1 Phase C + D Foundation & Identity Endpoints
| Method & Route | Purpose | Required Role / Permission | Rate Tier |
|---|---|---|---|
| `GET /api/v1/hacos/access-context` | Resolved actor role, dept/country scopes, capabilities & flags | Active console role + HACOS grant | `hacos_read` |
| `GET /api/v1/hacos/overview` | Executive summary metrics, AI counts, budgets, approvals & audit chain status | `hacos.overview.view` | `hacos_read` |
| `GET /api/v1/hacos/organization` | Departments, 9 canonical roles & scoped staff bindings | `hacos.organization.view` | `hacos_read` |
| `GET/PUT /api/v1/hacos/departments/:code` | Inspect or mutate department governance record | `hacos.organization.view` / `ceo` | `hacos_read` / `hacos_governance_write` |
| `POST/DELETE /api/v1/hacos/organization/scopes` | Assign or revoke department scope bindings | `ceo` | `hacos_governance_write` |
| `GET /api/v1/hacos/settings` & `PUT /flags` | Inspect/toggle kill switch & subsection flags (Phase F flags remain hard-locked) | `hacos.settings.view` / `ceo` | `hacos_read` / `hacos_governance_write` |
| `GET /api/v1/hacos/audit` | Query SHA-256 hash-chained `hacos_audit_events` | `hacos.audit.read` | `hacos_read` |
| `GET /api/v1/hacos/identity/directory` | Employee directory, active roles, overrides, policies & AI boundaries | `hacos.identity.view` (+ Dept/Country Scope) | `hacos_read` |
| `GET /api/v1/hacos/identity/users/:id` | Inspect resolved permissions, explicit denies, active sessions & history | `hacos.identity.view` (+ Scope) | `hacos_read` |
| `POST /api/v1/hacos/identity/ceo/appoint` & `DELETE /ceo/:id` | Appoint or revoke Global / Regional CEOs | Primary Super Admin CEO only | `hacos_governance_write` |
| `POST /api/v1/hacos/identity/roles` & `DELETE /roles/:id` | Assign or revoke department/country-scoped HACOS role bindings | `hacos.roles.manage` (+ Rank/Scope Check) | `hacos_governance_write` |
| `POST /api/v1/hacos/identity/permissions` & `DELETE /permissions/:id` | Apply or revoke explicit `allow`/`deny` permission overrides | `hacos.permissions.manage` | `hacos_governance_write` |
| `POST /api/v1/hacos/identity/ai-identities` | Register non-login AI identity ceiling placeholder (`login_blocked = 1`) | `ceo` | `hacos_governance_write` |
| `GET /api/v1/hacos/identity/sessions` & `DELETE /sessions/:id` | Inspect/revoke active console sessions or force-logout user | `hacos.identity.view` / `hacos.sessions.manage` | `hacos_read` / `hacos_governance_write` |
| `PUT /api/v1/hacos/identity/session-policy` | Update console idle timeout, concurrent cap, UA/MFA/rotation rules | `ceo` | `hacos_governance_write` |
| `GET /api/v1/hacos/identity/history` | Query immutable `hacos_permission_history` change stream | `hacos.identity.view` | `hacos_read` |

### 3.2 Phase E Organisation, AI Workforce, Providers, Models, Tools, Approvals & Budgets Endpoints
| Method & Route | Purpose | Required Role / Permission | Rate Tier |
|---|---|---|---|
| `POST /api/v1/hacos/org/departments` & `PUT /org/departments/:code` | Full department create & governance/hierarchy/status edit | `hacos.org.manage` | `hacos_governance_write` |
| `GET/POST/PUT /api/v1/hacos/org/positions` | List/create/update corporate positions with hierarchy cycle validation | `hacos.organization.view` / `hacos.org.manage` | `hacos_read` / `hacos_governance_write` |
| `GET/POST/PUT /api/v1/hacos/org/human-employees`, `PATCH/POST /status` | List (paginated/filtered), create/edit structured human employees & status lifecycle | `hacos.organization.view` / `hacos.employees.manage` | `hacos_read` / `hacos_governance_write` |
| `POST /api/v1/hacos/org/transfers` & `GET /org/chart` | Execute audited department/position/manager transfer & query Org Chart tree | `hacos.employees.manage` / `hacos.organization.view` | `hacos_governance_write` / `hacos_read` |
| `GET/POST/PUT /api/v1/hacos/ai-employees`, `PATCH/POST /:id/status` | Provision, inspect, edit, and transition non-login AI employees (`login_blocked = 1`) | `hacos.ai_employees.view` / `hacos.ai_employees.manage` | `hacos_read` / `hacos_governance_write` |
| `POST /api/v1/hacos/ai-employees/:id/permissions` | Set explicit AI employee `allow`/`deny` permission matrix (blocks forbidden system/money keys) | `hacos.ai_employees.manage` | `hacos_governance_write` |
| `GET/POST /api/v1/hacos/ai-employees/:id/tools` | Inspect or manage per-AI-employee tool allowlists | `hacos.tools.view` / `hacos.tools.manage` | `hacos_read` / `hacos_governance_write` |
| `POST /api/v1/hacos/ai-employees/:id/run` & `GET /ai-task-runs` | Run supervised AI task through `AiProviderGateway` + budget & tool enforcement | `hacos.tools.execute` / `hacos.ai_employees.view` | `hacos_ai_invoke` / `hacos_read` |
| `GET/POST/PUT /api/v1/hacos/providers` & `POST /:id/health-test` | Manage encrypted AI providers (never returns `api_key_encrypted`) & live TLS health test | `hacos.models.view` / `hacos.providers.manage` | `hacos_read` / `hacos_governance_write` |
| `GET/POST/PUT /api/v1/hacos/models` & `GET/POST /model-policies` | Zero-hardcoding model catalogue & department model/fallback routing policies | `hacos.models.view` / `hacos.models.manage` | `hacos_read` / `hacos_governance_write` |
| `GET/POST/PUT /api/v1/hacos/tools` & `GET /tool-logs` | Central AI tool registry (`is_hard_blocked` enforced) & execution audit logs | `hacos.tools.view` / `hacos.tools.manage` | `hacos_read` / `hacos_governance_write` |
| `GET/POST /api/v1/hacos/approvals`, `/:id/decide`, `/:id/cancel`, `/:id/execute`, `/:id/history` | 4-tier approval queue with anti-self-approval, CEO Tier 4 enforcement, & SHA-256 payload check | `hacos.approvals.view` / `hacos.approvals.decide` | `hacos_read` / `hacos_governance_write` |
| `GET/POST/PUT /api/v1/hacos/budgets` & `POST /:id/request-increase` | Multi-scope AI spending ceilings & approval-gated increase requests | `hacos.budgets.view` / `hacos.budgets.manage` | `hacos_read` / `hacos_governance_write` |
| `GET /api/v1/hacos/usage-logs`, `POST /:id/reconcile`, `GET /performance` | Estimated vs provider-reported/`unknown`/reconciled USD usage ledger (delta-syncs matching `hacos_budgets.spent_actual_usd`) & analytics | `hacos.usage.view` / `hacos.budgets.manage` | `hacos_read` / `hacos_governance_write` |

### 3.3 Phase F & Phase G AI Provider Gateway, Model Routing & Budget Safety Endpoints
| Method & Route | Purpose | Required Role / Permission | Rate Tier |
|---|---|---|---|
| `POST /api/v1/hacos/models/:id/health-test` | Probe provider & record per-model telemetry (`health_status`, `consecutive_failures`, `avg_latency_ms`) | `hacos.models.manage` | `hacos_governance_write` |
| `GET/POST/PUT/DELETE /api/v1/hacos/routing-rules` | Task, department, country, & AI-employee scoped routing rules with ordered fallback chains & capability gates | `hacos.models.view` / `hacos.models.manage` | `hacos_read` / `hacos_governance_write` |
| `POST /api/v1/hacos/routing/simulate` | Non-executing dry-run resolver returning selected model, fallback chain, matched rule/policy, and skipped candidates | `hacos.models.view` | `hacos_read` |
| `GET /api/v1/hacos/gateway/adapters` & `GET /gateway/jobs` | Inspect normalized adapter capabilities (`openai_compatible`, `google_gemini`, `anthropic`, `runware`, `mock_sandbox`) & recent jobs (`is_department_scoped` enforced) | `hacos.models.view` | `hacos_read` |
| `POST /api/v1/hacos/gateway/execute` | Execute normalized sync/async request with `idempotency_key` replay/`409` guard, atomic budget reservation, 429 retry, & failover reallocation | `hacos.tools.execute` / console write | `hacos_ai_invoke` |
| `POST /api/v1/hacos/gateway/poll` | Poll async tasks (e.g., Runware `videoInference` via `getResponse`) and idempotently settle usage logs & budget reservations | `hacos.tools.execute` / console read | `hacos_read` |
| `GET /api/v1/hacos/budgets/alerts` & `POST /budgets/alerts/:id/ack` | List & acknowledge deduplicated warning/hard-stop/employee/request limit alerts (`unread` -> `acknowledged`) | `hacos.budgets.view` / `hacos.budgets.manage` | `hacos_read` / `hacos_governance_write` |

**Contract Additions (Phase F/G Audit Remediation):**
- `models`: `pricing_verified` (`boolean`, defaults `false`) distinguishes vendor-verified catalog pricing from unverified `0` rates (which log `cost_basis: "unknown"` when provider omits cost).
- `budgets`: `reserved_usd` tracks active pre-flight reservations so `utilization_pct` reflects `max(spent_estimated_usd, spent_actual_usd) + reserved_usd`.
- `gateway/execute`: optional `idempotency_key` deduplicates concurrent inflight executions (`409 DUPLICATE_INFLIGHT_REQUEST`) and replays settled outputs (`idempotent_replay: true`).

### 3.4 Central Model Management (Parts 2–4) & Phase H Corporate Knowledge Endpoints
| Method & Route | Purpose | Required Role / Permission | Rate Tier |
|---|---|---|---|
| `GET /api/v1/hacos/models/:id` | Single-model detail with schema, supported parameters, pricing & verification metadata | `hacos.models.view` | `hacos_read` |
| `POST /api/v1/hacos/models/:id/verify-capabilities` | Verify & record capability/schema inspection audit (`capabilities_verified`, `capability_source`) | `hacos.models.manage` | `hacos_governance_write` |
| `POST /api/v1/hacos/commercial/providers/:id/discover-models` | Paginated live/provider catalogue discovery (Runware `modelSearch` / vendor listing) | `hacos.commercial.manage` | `hacos_governance_write` |
| `GET /api/v1/hacos/commercial/models/:id/cost-snapshots` | Historical immutable `hacos_provider_cost_snapshots` timeline for a model | `hacos.commercial.view` | `hacos_read` |
| `GET /api/v1/hacos/knowledge/overview` | Knowledge stats, ingestion jobs, open conflicts, and retrieval audit logs | `hacos.knowledge.view` | `hacos_read` |
| `GET /api/v1/hacos/knowledge/documents` & `GET /documents/:id` | Scope-filtered document listing & full version/chunk/job inspector | `hacos.knowledge.view` / `hacos.knowledge.read` | `hacos_read` |
| `POST /api/v1/hacos/knowledge/documents` & `POST /documents/:id/versions` | Ingest/upload document or immutable version (`txt/md/csv/json/html/pdf/docx`), chunk, scan prompt injection | `hacos.knowledge.write` | `hacos_governance_write` |
| `POST /api/v1/hacos/knowledge/documents/:id/submit`, `/publish`, `/archive` | Governance approval transitions enforcing anti-self-approval (`403 SELF_APPROVAL_BLOCKED`) & injection block | `hacos.knowledge.write` / `hacos.knowledge.publish` | `hacos_governance_write` |
| `POST /api/v1/hacos/knowledge/retrieve` | Query classifier (`structured_db`/`live_api`/`knowledge_rag`) + SQL pre-filtered retrieval + `<untrusted_knowledge_data>` fencing | `hacos.knowledge.read` (+ `knowledge_rag` flag) | `hacos_read` |
| `POST /api/v1/hacos/knowledge/scan-freshness` & `POST /conflicts/:id/resolve` | Mark stale/expired documents & resolve/dismiss overlapping topic conflicts | `hacos.knowledge.manage` | `hacos_governance_write` |
| `GET /api/v1/knowledge/public` & `GET /api/v1/hacos/knowledge/customer-portal` | Read-only portal articles strictly scoped to `published` + `public` + `customer_approved` + non-expired | Public / Customer Auth | `hacos_read` |

**Phase I/J Lock Status:** Attempting to enable `future_phases.task_orchestration` or `future_phases.cron_worker` returns `422 FUTURE_PHASE_UNAVAILABLE`.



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

### 3.3 Phase I Chief of Staff & CEO Command Centre Endpoints (`/api/v1/hacos/command-centre/*`)
| Method & Route | Purpose | Required Permission |
|---|---|---|
| `GET /api/v1/hacos/command-centre/overview` | Aggregates all 12 Appendix A Executive Overview widgets from live MySQL tables | `hacos.command_centre.view` |
| `GET/POST /api/v1/hacos/command-centre/threads` | List or create executive Chief of Staff advisory threads | `hacos.command_centre.view` / `hacos.cos.chat` |
| `GET/POST /api/v1/hacos/command-centre/threads/:id/messages` | Inspect or submit grounded CoS queries (returns `verified_facts`, `missing_data_gaps`, `citations`, `tool_trace`, or `policy_refusal`) | `hacos.command_centre.view` / `hacos.cos.chat` |
| `GET /api/v1/hacos/command-centre/briefs` | List generated daily/weekly/monthly/ad-hoc executive briefs | `hacos.command_centre.view` |
| `POST /api/v1/hacos/command-centre/briefs/generate` | Generate brief with missing-department-report coverage across 12 canonical departments | `hacos.briefs.generate` |
| `GET/POST /api/v1/hacos/command-centre/reports` | List or submit department reports (`red` risk auto-creates `hacos_executive_alerts`) | `hacos.command_centre.view` / `hacos.reports.submit` |
| `GET/POST /api/v1/hacos/command-centre/tasks` | List or create cross-department executive tasks | `hacos.tasks.view` / `hacos.tasks.manage` |
| `PATCH/POST /api/v1/hacos/command-centre/tasks/:id/status` | Transition department task lifecycle state | `hacos.tasks.manage` |
| `POST /api/v1/hacos/command-centre/tasks/:id/escalate` | Escalate task and auto-raise executive alert | `hacos.tasks.manage` |
| `GET/POST /api/v1/hacos/command-centre/decisions` | Record executive decisions (validates optional `approval_id` SHA-256 digest & enforces CEO authority for `critical` risk) | `hacos.command_centre.view` / `hacos.decisions.record` |
| `GET /api/v1/hacos/command-centre/alerts` | List open/acknowledged/resolved executive alerts | `hacos.command_centre.view` |
| `POST /api/v1/hacos/command-centre/alerts/:id/ack` | Acknowledge or resolve executive alert (`action`: `acknowledge` or `resolve`) | `hacos.tasks.manage` / `hacos.decisions.record` |

### 3.4 Phase O Software Development Department Endpoints (`/api/v1/hacos/developer/*`)
| Method & Route | Purpose | Required Permission |
|---|---|---|
| `GET /api/v1/hacos/developer/overview` | Full Phase O snapshot (roles, repos, CRs, test runs, intelligence, 10 task categories, metrics) | `hacos.developer.view` |
| `GET /api/v1/hacos/developer/intelligence` | Codebase index across routes, services, adapters, `.env.example` names, schema, and tests | `hacos.developer.view` |
| `POST /api/v1/hacos/developer/intelligence/query` | Citation-grounded repo query engine (blocks secret/credential exfiltration `403`) | `hacos.developer.view` |
| `GET /api/v1/hacos/developer/roles` & `PUT\|PATCH /roles/:code` | List/assign 12 engineering roles (blocks AI on review/release roles `403`) | `hacos.developer.view` / `execute` |
| `GET/POST /api/v1/hacos/developer/repositories` | Configure protected branches (`main`/`production`) & mandatory merge gates | `hacos.developer.view` / `execute` |
| `GET/POST /api/v1/hacos/developer/change-requests` | List/propose feature-branch diffs with rollback plan (`422` on protected branch) | `hacos.developer.view` / `execute` |
| `POST /api/v1/hacos/developer/change-requests/:id/transition` | Advance CR stage; blocks staging/release on failing mandatory tests or missing human reviews | `hacos.developer.execute` / `release` |
| `POST /api/v1/hacos/developer/change-requests/:id/review` | Record human Code/Security review (blocks AI `403` and self-review `422`) | `hacos.developer.review` |
| `POST /api/v1/hacos/developer/change-requests/:id/request-release` | Generate Tier 4 SHA-256 CEO release approval request | `hacos.developer.release` |
| `GET/POST /api/v1/hacos/developer/test-runs` | Inspect/log 10-category test runs with `failed_count > 0` honesty guard | `hacos.developer.view` / `execute` |

### 3.5 Phase P Outbound Provider Integrations (`/api/v1/hacos/integrations/outbound/*`)
| Method & Route | Purpose | Required Permission |
|---|---|---|
| `GET /api/v1/hacos/integrations/outbound/overview` | Outbound provider registry summary, 9 providers, 12 routes, logs, and pending proposals | `hacos.integrations.view` |
| `POST /api/v1/hacos/integrations/outbound/providers` & `PUT /providers/:key` | Register or update outbound provider metadata/SSRF-checked URL/AEAD secrets (Tier 3/4 gate on production/ceiling raise) | `hacos.integrations.manage` (+ `hacos.providers.manage`) |
| `POST /api/v1/hacos/integrations/outbound/providers/:key/credentials/rotate` | Rotate outbound provider credentials and increment `key_version` | `hacos.providers.manage` |
| `POST /api/v1/hacos/integrations/outbound/providers/:key/credentials/revoke` | Purge encrypted credentials and set provider availability to `paused` | `hacos.providers.manage` |
| `POST /api/v1/hacos/integrations/outbound/providers/:key/health-test` | Execute outbound adapter readiness/health probe (`unconfigured` vs `simulated_sandbox`) | `hacos.integrations.view` |
| `POST /api/v1/hacos/integrations/outbound/providers/:key/circuit-reset` | Manually close tripped provider circuit breaker | `hacos.integrations.manage` |
| `POST /api/v1/hacos/integrations/outbound/routes` | Upsert service-to-provider routing priorities and failover bindings | `hacos.integrations.manage` |
| `POST /api/v1/hacos/integrations/outbound/execute` | Idempotent outbound sandbox/dry-run/live dispatch with bounded retry, circuit trip, failover, and scrubbing | `hacos.integrations.execute` |

### 3.6 Phases Q–S Public API Gateway, Customer Developer Portal & Commercial Billing
| Namespace | Purpose | Governance & Locks |
|---|---|---|
| `/api/v1/public/openapi.json` & `/api/v1/public/v1/*` | Dynamic OpenAPI 3.1 schema + fail-closed consumer API gateway (`PublicApiGatewayController`) | `customer_api_access_enabled = false`, scope/CIDR/rate limits |
| `/api/v1/developer-portal/*` & `/api/v1/hacos/developer-portal/*` | Self-service onboarding, sandbox keys, API explorer & admin portal controls (`HacosDevPortalController`) | Production app promotion gated behind `hacos_approvals` |
| `/api/v1/hacos/billing/*` | Plans, allowances, 5-part rating, draft invoices & wallet recon (`HacosBillingCommercialController`) | `live_wallet_billing_enabled = false`, zero parallel wallet ledger |

### 3.7 Phases T–X Reporting, Security, Resilience & Operations
| Namespace | Purpose | Key Controls |
|---|---|---|
| `/api/v1/hacos/reporting/*` | Report definitions, IANA-timezone schedules, automation workflows & DLQ (`HacosReportingAutomationController`) | CSV formula neutralization, N/A labeling, DLQ replay |
| `/api/v1/hacos/security/*` | Security events, privacy flows, compliance evidence, access reviews, DSAR & retention (`HacosSecurityComplianceController`) | NIN/BVN AI exfiltration block, anti-self review, Tier-4 canonical hash |
| `/api/v1/hacos/resilience/*` | Resilience drills, circuit breakers, benchmarks & load shedding (`HacosResilienceController`) | Department/country scope isolation, circuit persistence |
| `/api/v1/hacos/operations/*` | Incidents, postmortems, Tier-3/4 change records, releases & periodic reviews (`HacosOperationsController`) | SEV-1 postmortem gate, anti-self-approval (`403`), canonical SHA-256 execution |

### 3.8 Phase Y Multi-Tenant Scale, Country Configs & Mobile API v1
| Method & Route | Purpose | Key Controls |
|---|---|---|
| `GET /api/v1/hacos/platform/overview` | Paginated, 15s cached multi-tenant & country overview | Strict tenant context (`403 HACOS_TENANT_SCOPE_DENIED`) |
| `POST\|PUT /api/v1/hacos/platform/tenants` & `POST /memberships` | Create/update tenants & assign user memberships | Primary `tnt_hambaktech` protected (`422 DEFAULT_TENANT_LOCKED`) |
| `POST\|PUT /api/v1/hacos/platform/countries` | DB-driven country config (currency, IANA TZ, locale, tax) | Invalid TZ `422 INVALID_TIMEZONE`; CEO-only `regulatory_approved` |
| `POST /api/v1/hacos/platform/pricing` & `POST\|PUT /contracts` | Versioned multi-currency pricing & adapter contracts | Silent FX rejected (`422 SILENT_CURRENCY_CONVERSION_FORBIDDEN`) |
| `GET /api/v1/mobile/v1/bootstrap`, `POST /devices/register`, `POST /devices/:id/revoke` | Mobile v1 client bootstrap & push device registry | `426` `< 1.0.0` gate, `X-API-Version: mobile/v1`, masked push tokens, anti-IDOR revoke |

