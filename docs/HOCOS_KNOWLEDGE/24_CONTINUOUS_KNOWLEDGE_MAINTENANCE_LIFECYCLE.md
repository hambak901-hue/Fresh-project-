# 24 — Continuous Knowledge Maintenance & Verification Lifecycle

> **Status:** Active Operating Standard (`2026-12-19`) | **Scope:** Internal / Executive (`internal_staff`)

## Mandatory Update Triggers
Every future change MUST trigger a corresponding knowledge update before closing the task:
1. **New or Modified Dashboard / Menu / Submenu / Portal** → Update `21_COMPLETE_PLATFORM_DASHBOARD_AND_MENU_INDEX.md` and `hacos_knowledge_documents`.
2. **New or Modified Service / Wholesale Cost / Customer Price** → Update provider mapping, refresh `hacos_developer_api_pricing`, and verify retail answers in HAMBAK Support.
3. **New or Modified API Endpoint / Controller / Migration** → Regenerate `API_ENDPOINT_INDEX.md` & `05_PRODUCTION_DATABASE_SCHEMA.md` via `./scripts/refresh_hocos_knowledge.sh`.
4. **New or Modified AI Employee / Tool / Approval Policy** → Update `22_ENTERPRISE_DEPARTMENT_AND_AI_EMPLOYEE_PROFILES.md`.
5. **Customer-Facing Service, Policy, or FAQ Change** → Update the relevant `customer_approved` / `public` document (`25`–`28` or `KB-CUST-FAQ-019`) — NEVER include internal costs, provider names, secrets, or AI/developer terminology.
6. **Defect Fix or Incident Resolution** → Update `23_CROSS_DEPARTMENT_DEPENDENCIES_AND_SYSTEM_QUALITY_AUDIT.md` status (`FIXED`, `MITIGATED`, `VERIFIED`).

## Publication & Indexing Checklist
1. Scan content for secrets, PII, API keys, passwords, and prompt-injection patterns (`HacosKnowledgeService::scanPromptInjection()`).
2. Create a new version in `hacos_knowledge_versions` (never silently overwrite historical versions).
3. Chunk & compute feature vectors into `hacos_knowledge_chunks`.
4. Mark status `published` only after review (dual-control enforced for non-CEO publishers).
5. Run conflict scan (`hacos_knowledge_conflicts`) and confirm `open_conflicts = 0`.
6. **Prove retrieval:**
   - Test Chief of Staff enterprise query (deterministic + live KB).
   - Test relevant department/developer query.
   - Test HAMBAK Support customer-facing query (confirm ZERO internal/AI jargon leakage and ZERO cross-customer data leakage).

## Safety Gates (Immutable Without CEO Approval)
- `customer_api_access_enabled`: must remain `false` until CEO unlocks.
- `live_wallet_billing_enabled`: must remain `false` until CEO unlocks.
- `runware_standalone_api_blocked`: must remain `true`.
- Customer selling prices, wallet balances, and historical orders are never altered by knowledge syncs.
