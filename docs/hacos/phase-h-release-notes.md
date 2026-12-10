# HAMBAKTECH HACOS — Central Model Management (Parts 2–4) & Phase H Corporate Knowledge Repository Release Notes

**Release Date:** 2026-12-10  
**Scope:** Interrupted Session Recovery, Central Model Management (Parts 2–4), and Phase H Corporate Knowledge Repository  
**Production Safety:** Production (`https://hambaktech.com.ng` / `qfqzpeqx_hambak`) untouched; Phase I (`task_orchestration`) and Phase J (`cron_worker`) remain hard-locked (`false`).

---

## 1. Summary of Deliverables

### 1.1 Central Model Management (Parts 2–4)
- **Additive MySQL 8.0.42 Migration & Rollback:** `2026_12_hacos_central_model_catalog_part2_4_upgrade.sql` / `_rollback.sql` + `SchemaSync::syncHacosCentralModelCatalogPart24Schema()` using `INFORMATION_SCHEMA.COLUMNS` + `PREPARE/EXECUTE` (zero `ADD/DROP COLUMN IF EXISTS`).
- **Model Discovery, Schema & Capability Verification:** Added `GET /api/v1/hacos/models/:id`, `POST /api/v1/hacos/models/:id/verify-capabilities`, `POST /api/v1/hacos/commercial/providers/:id/discover-models` (paginated Runware `modelSearch` / provider discovery), and `GET /api/v1/hacos/commercial/models/:id/cost-snapshots`.
- **Gateway Staff Precedence & 10-Stage Workflow:** Wired `hacos_staff_model_assignments` into both PHP `AiProviderGateway::buildRoutingPlan()` and Express `server/services/aiGateway/gateway.ts` with precedence `human_user -> ai_employee -> role -> department`, request caps (`daily_request_limit`, `monthly_request_limit`), and 10-step readiness enforcement (`provider_ready -> catalogue_synced -> model_discovered -> schema_inspected -> cost_verified -> department_assigned -> employee_assigned -> ai_employee_assigned -> budget_configured -> activated`).
- **Immutable Usage Lineage:** Every usage log and gateway job now persists `cost_snapshot_id`, `pricing_version`, `pricing_basis`, `pricing_source`, `usage_units`, and `usage_unit_type` without inventing pricing.

### 1.2 Phase H — Corporate Knowledge Repository
- **Additive MySQL 8.0.42 6-Table Schema & Rollback:** `2026_12_hacos_phase_h_knowledge_upgrade.sql` / `_rollback.sql` + `SchemaSync::syncHacosPhaseHKnowledgeSchema()` adding `hacos_knowledge_documents`, `hacos_knowledge_versions`, `hacos_knowledge_chunks` (with `FULLTEXT KEY idx_hkc_text`), `hacos_knowledge_ingestion_jobs`, `hacos_knowledge_conflicts`, and `hacos_knowledge_retrieval_logs`.
- **Governance, Extraction & Security Pipeline (`HacosKnowledgeService` / `hacosKnowledgeService.ts`):**
  - Supports `txt`, `md`, `csv`, `json`, `html`, `pdf`, and `docx` up to `5 MiB`, failing truthfully if binary content cannot be extracted.
  - Heading-aware chunking, immutable version history, expiry/review freshness scanning, and overlapping topic conflict resolution.
  - Anti-self-approval publication (`403 SELF_APPROVAL_BLOCKED`) and `scanPromptInjection()` (`422 KNOWLEDGE_INJECTION_REVIEW_REQUIRED`).
  - Query intent classifier (`structured_db`, `live_api`, `knowledge_rag`), strict SQL pre-retrieval isolation (`published`, non-expired, `department_code`, `country_code`, `classification`, `audience_scope`), and `<untrusted_knowledge_data>` citation fencing.
- **Read-Only Customer Approved Portal:** `GET /api/v1/knowledge/public` & `/api/v1/hacos/knowledge/customer-portal` strictly limited to `lifecycle_status = 'published'`, `classification = 'public'`, `audience_scope = 'customer_approved'`, and non-expired articles; surfaced inside customer `SupportPage.tsx`.
- **RBAC & Feature Flags:** Registered 5 `hacos.knowledge.{view,read,write,publish,manage}` permissions, enabled `subsections.knowledge = true` and `future_phases.knowledge_rag = true`, and kept `task_orchestration` and `cron_worker` locked (`422 FUTURE_PHASE_UNAVAILABLE`).

---

## 2. Staging Deployment & Migration Checklist (Pending CEO Approval)
1. Take off-webroot pre-deploy backup of `qfqzpeqx_staging` and staging webroot.
2. Upload updated `dist/` + `backend/` to staging webroot (never production).
3. Run upgrade -> idempotent re-run -> rollback -> re-upgrade symmetry test on disposable `qfqzpeqx_stg_rb` for both `2026_12_hacos_central_model_catalog_part2_4_*.sql` and `2026_12_hacos_phase_h_knowledge_*.sql`.
4. Apply both upgrade migrations to `qfqzpeqx_staging` and run `SchemaSync::sync()` + PHP `token_get_all` check (`PHP 8.3.37`, `MySQL 8.0.42`).
5. Run live staging HTTPS checks (RBAC, Runware discovery/capabilities with credits if funded, Knowledge ingestion/publication/retrieval/public portal, Phase I/J lock `422`, and regression checks).

---

## 3. Verification Matrix Snapshot (2026-12-10)
- **Local Automated HACOS Tests:** `node --import tsx --test --test-concurrency=1 scripts/tests/hacos_*.test.ts` — **26/26 PASS**.
- **TypeScript & Production Bundle:** `npx tsc --noEmit` (**0 errors**), `npm run build` (**PASS** + `dist/sw.js`).
- **Static SQL / UI / Secret Scans:** **CLEAN** (`0` `ADD/DROP COLUMN IF EXISTS` in `2026_12_hacos_*`, `0` inline `style={{}}` / `window.alert` / `window.open` in updated UI, `0` hardcoded secrets).
- **Blocked in Container (Require Staging Environment / Headless Browser):** PHP `8.3` runtime syntax/execution, MySQL `8.0.42` upgrade/rollback execution, live Runware discovery/inference, and Playwright/Chromium multi-viewport UI verification.
