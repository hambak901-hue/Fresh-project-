# HAMBAK HOCOS Knowledge Database

> **Last Audited:** `2026-12-18T22:50:05Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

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
