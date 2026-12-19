# 01 — HAMBAK Master System Knowledge

> **Last Audited:** `2026-12-19T04:24:56Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Executive Summary

**HAMBAK TECH & SERVICES** (`https://hambaktech.com.ng`) operates a unified digital identity, telecom/VTU, wallet/payments, manual fulfilment, academy LMS, NECO/NCEE portal, printing, referral, developer API, and **HOCOS (HAMBAK AI Operating System)** platform.

### Verified Ecosystem Snapshot
| Metric | Value | Source |
|---|---|---|
| Workspace Source Files (excl. `node_modules`/`dist`) | **889** | `[CODE-VERIFIED]` |
| Registered Backend API Routes | **1,099** (incl. 281 HOCOS routes) | `[CODE-VERIFIED]` |
| PHP Backend Controllers | **46** | `[CODE-VERIFIED]` |
| Core PHP Services / HOCOS Services | **58** / **39** | `[CODE-VERIFIED]` |
| Provider & AI Adapters | **27** | `[CODE-VERIFIED]` |
| SQL Migration Scripts (`upgrade` + `rollback`) | **138** | `[CODE-VERIFIED]` |
| Unique Backend Env Variable References | **81** | `[CODE-VERIFIED]` |
| Production MySQL Database | **`qfqzpeqx_hambak`** (MySQL `8.0.42`) | `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]` |
| Production Tables / Views / Foreign Keys | **353 tables, 2 views, 98 FKs** | `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]` |
| Active HOCOS Departments (live DB) | **13** | `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]` |
| Active HOCOS AI Employees (live DB) | **1** | `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]` |
| Hosting Stack | **LiteSpeed / PHP 8.3.38 / Linux** | `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]` |
| Disk Capacity | **550.2 GB free / 2699.55 GB total** *(last snapshot)* | `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]` |

## Complete Knowledge Index

### Core Documentation (01–17)
1. [`01_MASTER_SYSTEM_KNOWLEDGE.md`](./01_MASTER_SYSTEM_KNOWLEDGE.md) — This master index and executive overview
2. [`02_COMPLETE_PROJECT_DIRECTORY.md`](./02_COMPLETE_PROJECT_DIRECTORY.md) — Annotated full project directory tree and file inventory
3. [`03_BACKEND_ARCHITECTURE.md`](./03_BACKEND_ARCHITECTURE.md) — PHP backend core, middleware, controllers, services, cron, and HOCOS engine
4. [`04_FRONTEND_ARCHITECTURE.md`](./04_FRONTEND_ARCHITECTURE.md) — React/TypeScript/Vite/PWA frontend, dashboards, hooks, and Android wrapper
5. [`05_PRODUCTION_DATABASE_SCHEMA.md`](./05_PRODUCTION_DATABASE_SCHEMA.md) — Complete live MySQL schema (all 355 tables & views, columns, types, indexes, FKs)
6. [`06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md`](./06_CPANEL_AND_HOSTING_INFRASTRUCTURE.md) — LiteSpeed, PHP 8.3, MySQL 8.0, extensions, limits, storage, `.htaccess`, cron
7. [`07_DOMAINS_AND_SUBDOMAINS.md`](./07_DOMAINS_AND_SUBDOMAINS.md) — Complete domain, subdomain, and directory classification matrix
8. [`08_API_AND_PROVIDER_INTEGRATIONS.md`](./08_API_AND_PROVIDER_INTEGRATIONS.md) — Every identity, telecom, payment, SMS, email, and AI provider documented
9. [`09_WALLET_PAYMENT_AND_ACCOUNTING.md`](./09_WALLET_PAYMENT_AND_ACCOUNTING.md) — Wallets, row locking, idempotency, Paystack/Flutterwave, refunds, accounting
10. [`10_BUSINESS_SERVICES_AND_OPERATIONS.md`](./10_BUSINESS_SERVICES_AND_OPERATIONS.md) — End-to-end customer-to-provider workflows for every HAMBAK module
11. [`11_AI_STAFF_RESPONSIBILITIES.md`](./11_AI_STAFF_RESPONSIBILITIES.md) — Chief of Staff, 6 core roles, and 13 live HOCOS departments
12. [`12_CEO_APPROVAL_AND_SECURITY_POLICY.md`](./12_CEO_APPROVAL_AND_SECURITY_POLICY.md) — Backend-enforced CEO approvals, hard-blocked AI actions, PIN/MFA/RBAC
13. [`13_DEPLOYMENT_BACKUP_AND_RECOVERY.md`](./13_DEPLOYMENT_BACKUP_AND_RECOVERY.md) — SFTP/cPanel deployment, mirror sync, backups, opcache reset, rollback
14. [`14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md`](./14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md) — Production incidents, error codes, PIN 401→422, 2SureVerify/TheGreenDome guides
15. [`15_SECRET_CONFIGURATION_INVENTORY.md`](./15_SECRET_CONFIGURATION_INVENTORY.md) — Complete secret reference inventory (ZERO values exposed) + permission audit
16. [`16_FUTURE_DEVELOPMENT_GUIDELINES.md`](./16_FUTURE_DEVELOPMENT_GUIDELINES.md) — Conventions, safety guardrails, and 12-step Future Provider Integration Workflow
17. [`17_KNOWLEDGE_CHANGELOG.md`](./17_KNOWLEDGE_CHANGELOG.md) — Automated refresh history and structural change diffs

### Companion Reference Files
- [`README.md`](./README.md) — Usage and refresh guide
- [`SYSTEM_ARCHITECTURE.md`](./SYSTEM_ARCHITECTURE.md) — Mermaid system architecture & request flow diagrams
- [`API_ENDPOINT_INDEX.md`](./API_ENDPOINT_INDEX.md) — Complete index of all 1,099 REST endpoints
- [`DATABASE_RELATIONSHIP_DIAGRAM.md`](./DATABASE_RELATIONSHIP_DIAGRAM.md) — Mermaid ER diagrams & all 0 live foreign keys
- [`PROVIDER_CAPABILITY_MATRIX.md`](./PROVIDER_CAPABILITY_MATRIX.md) — Side-by-side verified provider capability matrix
- [`ENVIRONMENT_COMPARISON.md`](./ENVIRONMENT_COMPARISON.md) — Production vs staging vs test vs HambakAI vs legacy apps

## Key Immediate Governance & Security Priorities
1. **Tighten `.env` file permissions** (`[LIVE-VERIFIED]`): `/home/qfqzpeqx/.env` and `/home/qfqzpeqx/.env.production` are currently `0666` (world-writable/readable), and `/home/qfqzpeqx/hambakai_app/.env` is `0644`. Recommend `chmod 600` (requires CEO approval).
2. **Audit `.cache.zip` (2.52 GB)** in `/home/qfqzpeqx/` — verify whether safe to prune/archive offsite.
3. **Upload this Knowledge Package into HOCOS**: Live `hacos_knowledge_documents` currently has `0` rows.
4. **Verify cPanel Cron Jobs**: PHP cannot read `/var/spool/cron/qfqzpeqx`; verify all 5 scripts in `backend/cron/` are scheduled properly in cPanel UI.
5. **TheGreenDome `/personalization/` upstream**: Returns HTTP 500 `"Missing s8v credentials."` on status checks (provider-side configuration issue).
