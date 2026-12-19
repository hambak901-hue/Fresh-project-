# HAMBAK HOCOS Knowledge Database

> **Last Audited:** `2026-12-19T02:52:46Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

Welcome to the **HAMBAK TECH & SERVICES** System Intelligence & Operational Knowledge Database, designed for upload into the **HOCOS Chief of Staff** knowledge repository (`/api/v1/hacos/knowledge/documents`) and shared across all authorised AI Staff departments.

## How to Use This Knowledge Package

1. **Start at [`01_MASTER_SYSTEM_KNOWLEDGE.md`](./01_MASTER_SYSTEM_KNOWLEDGE.md)** — the authoritative index linking every technical, database, hosting, provider, governance, and operational guide.
2. **For AI Prompt Efficiency**, do **not** load all 23 documents into every prompt. Use:
   - `python3 scripts/query_hocos_knowledge.py "<search term>"` (returns only matching sections/tables/endpoints/providers).
   - `export/knowledge_index.json` (machine-readable index of documents, sections, routes, tables, providers, and env references).
   - HOCOS built-in retrieval endpoint: `POST /api/v1/hacos/knowledge/retrieve`.
3. **For Single-File Upload into HOCOS**, use `export/HAMBAK_HOCOS_MASTER_BUNDLE.md` or upload individual Markdown files via `POST /api/v1/hacos/knowledge/documents` (or the Admin UI at *HOCOS → Knowledge Repository*).
4. **To Refresh After Future Deployments**, run:
   ```bash
   ./scripts/refresh_hocos_knowledge.sh [optional_path_to_live_audit.json]
   ```
   The generator automatically diffs against `manifest.json`, archives the previous Markdown snapshot under `_history/<timestamp>/`, updates `17_KNOWLEDGE_CHANGELOG.md`, scans all outputs for secret leaks, and rebuilds the ZIP, PDF overview, master bundle, and JSON index.

## Evidence Labels Used Throughout
- `[LIVE-VERIFIED]` — Confirmed directly against live production (`https://hambaktech.com.ng`, `qfqzpeqx_hambak`, cPanel host) during audit.
- `[CODE-VERIFIED]` — Confirmed directly from workspace source files (`backend/`, `src/`, `scripts/`, migrations).
- `[NEEDS-VERIFICATION]` — Requires cPanel UI, DNS panel, or CEO confirmation (e.g., cron schedule, external provider docs, or inactive subdomain intent).

## Export Artifacts
- `export/HAMBAK_HOCOS_MASTER_BUNDLE.md` — Consolidated Markdown bundle
- `export/HAMBAK_HOCOS_KNOWLEDGE_PACKAGE.zip` — Complete downloadable ZIP package
- `export/HAMBAK_HOCOS_OVERVIEW.pdf` — Executive overview PDF
- `export/knowledge_index.json` — Machine-readable AI retrieval index
- `manifest.json` — SHA-256 snapshot for automated change detection

## Enterprise & Customer-Approved Guides (2026-12 Expansion)
**Internal / Executive (`internal_staff`):**
- `21_COMPLETE_PLATFORM_DASHBOARD_AND_MENU_INDEX.md` (`HOCOS-21`) — All Admin, HACOS (24 modules), and role portals
- `22_ENTERPRISE_DEPARTMENT_AND_AI_EMPLOYEE_PROFILES.md` (`HOCOS-22`) — All 13 departments & 9 functional AI employee profiles
- `23_CROSS_DEPARTMENT_DEPENDENCIES_AND_SYSTEM_QUALITY_AUDIT.md` (`HOCOS-23`) — Cross-dept flows & prioritized defect register
- `24_CONTINUOUS_KNOWLEDGE_MAINTENANCE_LIFECYCLE.md` (`HOCOS-24`) — Mandatory knowledge sync triggers & safety gates

**Public / Customer-Approved (`customer_approved` — zero internal costs, provider names, secrets, or AI jargon):**
- `19_CUSTOMER_SUPPORT_FAQ_AND_ESCALATION.md` (`KB-CUST-FAQ-019`) — General FAQ, refund, PIN, KYC & escalation policy
- `25_CUSTOMER_GUIDE_IDENTITY_NIN_BVN_SERVICES.md` (`KB-CUST-ID-025`) — NIN, BVN, modification & enrolment guide
- `26_CUSTOMER_GUIDE_TELECOM_UTILITIES_NECO_PRINTING.md` (`KB-CUST-UTIL-026`) — Telecom, cable, electricity, exam, NECO/NCEE & printing
- `27_CUSTOMER_GUIDE_WALLET_PAYMENTS_REFERRALS_SECURITY.md` (`KB-CUST-WAL-027`) — Wallet, DVA, refunds, KYC, referrals & security
- `28_CUSTOMER_GUIDE_ACADEMY_PORTAL_AND_NAVIGATION.md` (`KB-CUST-ACAD-028`) — Academy courses, tuition status, registration & navigation

