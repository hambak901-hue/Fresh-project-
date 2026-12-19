# HAMBAK HOCOS — Consolidated Master Knowledge Bundle

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.




---

# 01 — HAMBAK Master System Knowledge

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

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


---

# System Architecture Diagrams

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## High-Level Ecosystem Architecture

```mermaid
flowchart TB
  C[Customer / Staff / CEO<br/>Web PWA & Android Wrapper] -->|HTTPS| LS[LiteSpeed Web Server<br/>hambaktech.com.ng]
  LS -->|Static SPA| FE[React + Vite + PWA<br/>public_html/index.html & assets/]
  LS -->|/api/*| BE[PHP 8.3 API Router<br/>backend/ & api/ mirror]
  BE --> AUTH[Auth / JWT / MFA / PIN<br/>422 on invalid PIN]
  BE --> CORE[Core Services<br/>Wallet, Orders, Accounting, KYC, LMS, NECO]
  BE --> ROUTER[FulfilmentRouterService]
  BE --> HOCOS[HOCOS AI Operating System<br/>261 endpoints · 122 tables · 13 depts]
  BE --> DB[(MySQL 8.0.42<br/>qfqzpeqx_hambak · 355 tables/views)]
  BE --> PRIV[Private Storage<br/>hambak_private_storage/]
  ROUTER --> P1[2SureVerify]
  ROUTER --> P2[TheGreenDome]
  ROUTER --> P3[Veripine]
  ROUTER --> P4[UlamaData]
  ROUTER --> P5[VTpass]
  ROUTER --> P6[HAMBAK Manual Desk]
  CORE --> PAY[Paystack Live / Flutterwave Inactive]
  CORE --> MAIL[SMTP mail.hambaktech.com.ng:465]
  HOCOS --> AI[AI Provider Gateway<br/>Runware / Gemini / Anthropic / OpenAI]
  HOCOS --> GOV[CEO Approval Gate<br/>18 Hard-Blocked Actions]
```

## Transactional Request Lifecycle

```mermaid
sequenceDiagram
  actor U as Customer
  participant UI as React SPA (api.ts)
  participant API as PHP Controller
  participant PIN as PinSecurityService
  participant W as WalletService (MySQL)
  participant PR as External Provider
  U->>UI: Submit service order + PIN
  UI->>API: POST + Bearer JWT + X-Idempotency-Key
  API->>PIN: Verify Transaction PIN
  alt Wrong PIN
    PIN-->>UI: HTTP 422 INVALID_PIN (NO logout!)
  else Valid PIN
    API->>W: BEGIN + SELECT ... FOR UPDATE + Debit
    API->>PR: Dispatch request via Adapter
    alt Provider Success
      PR-->>API: Result / Slip / Reference
      API-->>UI: 200 Success + Receipt/Email
    else Confirmed Failure
      API->>W: RefundGuardService atomic refund
      API-->>UI: Friendly error (refunded)
    end
  end
```


---

# 06 — cPanel & Hosting Infrastructure

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Server & Runtime Environment `[LIVE-VERIFIED]`
| Property | Value |
|---|---|
| Web Server | `LiteSpeed` |
| Operating System | `Linux` |
| PHP Version / SAPI | **`unknown`** / `litespeed` |
| OPcache | `Disabled` (reset after every PHP deploy!) |
| Memory Limit / Max Exec | `?` / `?s` |
| Upload / Post Max Size | `?` / `?` |
| Server Timezone | `UTC` |
| HTTPS Active | `True` |
| `open_basedir` | `none` |
| Loaded Extensions | `?` total — key:  |
| Disk Free / Total | **? GB free / ? GB total** |

### Disabled PHP Functions (`disable_functions`) `[LIVE-VERIFIED]`
```text
not collected
```
> **Operational Impact:** `mail()`, `exec()`, `shell_exec()`, `system()`, `passthru()`, `popen()`, `proc_open`, and `php_uname()` are disabled. Therefore:
> - **Email MUST use authenticated SMTP** (`MailService.php` + `SmtpTransport.php`), never PHP `mail()`.
> - **Deploy/diagnostic scripts MUST NOT call `php_uname()` or `exec()`**.

## Storage & Private Document Directories `[LIVE-VERIFIED]`
- `/home/qfqzpeqx/hambak_private_storage/` — Outside webroot; contains `academy_lms/`, `neco_uploads/`, `results/`, `uploads/`, `.tmp/`, protected by `index.php` and `.htaccess` (`Require all denied`).
- `/home/qfqzpeqx/hambak_private_storage_staging/` — Staging private storage (`academy_lms/`, `index.php`, `Require all denied`).
- `/home/qfqzpeqx/public_html/` — Main webroot (`backend/`, `api/`, `assets/`, `downloads/`, `images/`, `index.html`, `sw.js`, `.well-known/`).

### `public_html/.htaccess` Key Rules (Preview)
```apache
# Not available
```

### `hambak_private_storage/.htaccess`
```apache
# Not available
```

## Cron Scripts & Background Processing
- **Discovered Scripts in `backend/cron/`** `[CODE-VERIFIED]` `[LIVE-VERIFIED]`: `backend/cron/admin_ops_daily_report.php`, `backend/cron/daily_accounting_report.php`, `backend/cron/hacos_worker.php`, `backend/cron/periodic_accounting_reports.php`, `backend/cron/poll_pending_identity_orders.php`
- **cPanel Crontab (`/var/spool/cron/qfqzpeqx`):** `[NEEDS-VERIFICATION]` — Not readable from web PHP (`spool_readable: false`). Verify exact schedule frequencies in **cPanel → Cron Jobs** (expected: `poll_pending_identity_orders.php` every 2–5 min, `hacos_worker.php` every 1–5 min, daily/periodic accounting & admin ops reports).

## DNS, SSL & cPanel Account Metadata
- Main host SSL/HTTPS verified active (`https://hambaktech.com.ng`, HTTP 200).
- `.cpanel/userdata/qfqzpeqx/` was not populated/readable from web PHP `[NEEDS-VERIFICATION]` — confirm addon domains, DNS A/MX/TXT (SPF/DKIM/DMARC), and AutoSSL renewals directly in cPanel UI.
- **Email SMTP host verified in `/home/qfqzpeqx/.env`:** `mail.hambaktech.com.ng` port `465` (SSL/TLS).


---

# 07 — Domains, Subdomains & Installation Map

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

> **Safety Rule:** Every subdomain belongs to the HAMBAK organisational ecosystem, **but never assume two subdomains share a database or that any subdomain is safe to overwrite.** Verify `.env` and document root before every deployment.

## Verified Installation Classification Matrix `[LIVE-VERIFIED]`

| Directory | Domain / Role | Classification | Exists (Entries) | Database | Notes |
|---|---|---|---|---|---|
| `/home/qfqzpeqx/public_html` | `hambaktech.com.ng` (main) | **PRODUCTION** | No (-) | `qfqzpeqx_hambak` | Active live React SPA + PHP API (`backend/` & `api/` mirror) |
| `/home/qfqzpeqx/staging.hambaktech.com.ng` | `staging.hambaktech.com.ng` | **STAGING** | No (-) | Check `.env.staging` `[NEEDS-VERIFICATION]` | Synced mirror of `public_html` (has `backend/`, `api/`, `sw.js`, `.env.staging`) |
| `/home/qfqzpeqx/hambaktech_staging` | *(non-webroot support dir)* | **STAGING** | No (-) | `qfqzpeqx_staging` (`0600`) | Isolated staging `.env` (`APP_ENV=staging`) and backups |
| `/home/qfqzpeqx/test.hambaktech.com.ng` | `test.hambaktech.com.ng` | **TESTING / LEGACY** | No (-) | Unknown `[NEEDS-VERIFICATION]` | 72 entries; older Next.js export (`_next/`) + `api/`/`backend/` |
| `/home/qfqzpeqx/hambakai.hambaktech.com.ng` | `hambakai.hambaktech.com.ng` | **SUBDOMAIN SHELL** | No (-) | N/A (no app files in docroot) | 6 entries (`.htaccess`, `.user.ini`, `php.ini`, `cgi-bin`) — redirects HTTPS |
| `/home/qfqzpeqx/hambakai_app` | *(non-webroot Node/React app)* | **DEVELOPMENT / STANDALONE** | No (-) | JSON file `hambakai_data/hambakai-db.json` | Separate Express+React AI app (`server.ts`, `server.cjs`, `.env` `0644`) |
| `/home/qfqzpeqx/hambak_app` | *(non-webroot Node app)* | **LEGACY / UNKNOWN** | No (-) | Unknown `[NEEDS-VERIFICATION]` | 4 entries (`public/`, `server.js`, `stderr.log`, `tmp/`) |
| `/home/qfqzpeqx/business.hambaktech.com.ng` | `business.hambaktech.com.ng` | **PLACEHOLDER / EMPTY** | No (-) | None | 1 entry (`.htaccess` setting PHP 8.3 handler only) |
| `/home/qfqzpeqx/hambak_private_storage` | *(private outside webroot)* | **PRODUCTION STORAGE** | No (-) | N/A | Protected customer/KYC/NECO/Academy documents (`Require all denied`) |
| `/home/qfqzpeqx/hambak_private_storage_staging` | *(private outside webroot)* | **STAGING STORAGE** | No (-) | N/A | Protected staging documents (`Require all denied`) |

## Environment Isolation Warning
- **Only `/home/qfqzpeqx/public_html/`** serves live production traffic for `https://hambaktech.com.ng` using database **`qfqzpeqx_hambak`**.
- `hambaktech_staging/.env` is properly isolated to **`qfqzpeqx_staging`** with safe `0600` permissions.
- `staging.hambaktech.com.ng` contains `.env.staging` — verify it does **not** fall back to `/home/qfqzpeqx/.env` (`qfqzpeqx_hambak`) before running destructive staging tests `[NEEDS-VERIFICATION]`.
- `test.hambaktech.com.ng` contains an older Next.js build (`_next/`) — do not deploy Vite bundles over it unless intentionally retiring the legacy test site.


---

# Environment Comparison Matrix

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

| Dimension | Production (`public_html`) | Staging (`staging.hambaktech.com.ng`) | Test (`test.hambaktech.com.ng`) | HambakAI (`hambakai_app`) | Local / AI Studio |
|---|---|---|---|---|---|
| URL / Host | `https://hambaktech.com.ng` | `staging.hambaktech.com.ng` | `test.hambaktech.com.ng` | Non-webroot app dir | `localhost:3000` |
| Runtime | LiteSpeed + PHP 8.3 | LiteSpeed + PHP 8.3 | Next.js export + PHP | Node/Express + React | Node/Express + Vite |
| Database | `qfqzpeqx_hambak` | Check `.env.staging` (`hambaktech_staging/.env`=`qfqzpeqx_staging`) | Unknown `[NEEDS-VERIFICATION]` | `hambakai-db.json` | Mock/local |
| `.env` Perms | **`0666` (FIX!)** | `0600` (in `hambaktech_staging`) | Unknown | **`0644` (FIX!)** | `.env.example` |
| Private Storage | `hambak_private_storage/` | `hambak_private_storage_staging/` | Unknown | N/A | N/A |
| Safe to Modify? | **CEO Approval Required** | Verify DB first | Legacy — avoid | Separate app | Yes |


---

# 08 — API & Provider Integrations

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Live `providers` Database Registry `[LIVE-VERIFIED]`
| Provider ID | Display Name | Base URL | Status | Last Updated |
|---|---|---|---|---|
| `2sureverify` | 2SureVerify Gateway (Primary) | `https://2sureverify.com` | **Active** | `2026-12-17 21:44:20` |
| `flutterwave` | Flutterwave Enterprise Gateway | `https://api.flutterwave.com/v4` | **Inactive** | `2026-12-16 09:17:44` |
| `hambak_manual` | HAMBAK Internal Fulfilment Desk | `internal://hambak-manual` | **Active** | `2026-12-16 09:17:48` |
| `paystack` | Paystack Merchant Checkout | `https://api.paystack.co` | **Active** | `2026-12-17 11:32:06` |
| `thegreendome` | TheGreenDome Gateway | `https://thegreendome.com.ng/api` | **Active** | `2026-12-17 21:44:20` |
| `ulamadata` | UlamaData Telecom API (Primary) | `https://www.ulamadata.ng` | **Active** | `2026-12-16 09:17:31` |
| `veripine` | Veripine Identity API (Secondary Failover) | `https://veripine.com/api` | **Active** | `2026-12-16 10:51:34` |
| `vtpass` | VTpass Gateway (Secondary Telecom) | `https://api-service.vtpass.com/api` | **Active** | `2026-12-16 09:17:35` |

> **Note:** Credentials (`api_key`, `secret_key`, `public_key`) exist as columns in `providers` and in `/home/qfqzpeqx/.env`, but **no values are exported here**.

## Detailed Integration Notes (Verified Live & From Code)

### 1. 2SureVerify (`2sureverify`) — Primary Identity & Additional NIN Services `[LIVE-VERIFIED]`
- **Base URL:** `https://2sureverify.com/api/v1` | **Docs:** `https://2sureverify.com/api_docs.php`
- **Adapters:** `backend/adapters/verification/TwoSureVerifyAdapter.php` (primary v2, ~2,750 lines), `backend/services/TwoSureVerifyAdapter.php` (legacy/shared).
- **Auth:** Bearer/API key via `TWOSUREVERIFY_API_KEY` (aliases: `2SUREVERIFY_API_KEY`, `SUREVERIFY_API_KEY`).
- **Dynamic Subtypes/Categories (Fixed & Live-Verified 2026-12-18):**
  - `ipe_clearance` (`sub_type`): `normal`, `nc_or_hit`, `block`, `modification`
  - `nin_validation` (`sub_type`): `fast`, `no_record`, `sim`, `v.nin_validation`, `update_records`, `bank_validation`, `modification`, `photo_error`
  - `nin_personalization_2` (`type`): `info`, `standard`, `premium`
  - `modification_clearance` (`modification_type`): `name`, `dob`, `phone`, `address`, `gender`, `over_age`, `dob_name`, `name_phone`
  - `nin_delinking` (`sub_type`): `email_retrieval`, `delinking`
- **Known Status:** `nin_personalization` returned HTTP 403 (`"This service is not available via the API right now."`) during live audit; auto-failover routes to `thegreendome`.
- **Webhooks:** `TWOSUREVERIFY_WEBHOOK_SECRET`; signature verified in `verifyWebhookSignature()`.

### 2. TheGreenDome (`thegreendome`) — Secondary Additional NIN Services `[LIVE-VERIFIED]`
- **Base URL:** `https://thegreendome.com.ng/api`
- **Adapter:** `backend/adapters/verification/TheGreenDomeAdapter.php`
- **Auth:** `THEGREENDOME_API_KEY` (+ optional `THEGREENDOME_WEBHOOK_SECRET`).
- **Registered Services:** `nin_validation`, `ipe_clearance`, `nin_personalization`, `nin_personalization_2` (no `sub_type`/`type` category required by TheGreenDome `/personalization/`).
- **Known Upstream Issue (2026-12-18):** `POST /personalization/` accepts orders (HTTP 200), but `POST /personalization/personalization_check.php` currently returns upstream **HTTP 500 `"Service configuration error: Missing s8v credentials."`** — confirmed genuine provider-side error; orders remain safely queued as `pending`.

### 3. Veripine (`veripine`) — Secondary Identity Failover `[LIVE-VERIFIED]`
- **Base URL:** `https://veripine.com/api` | **Docs:** `https://veripine.com/documentation`
- **Adapters:** `backend/adapters/verification/VeripineAdapter.php`, `backend/services/VeripineAdapter.php`.
- **Auth:** `VERIPINE_API_KEY`.
- **Known Issue:** Verify merchant wallet funding and endpoint availability before routing `demo_v1` (`/nin-demography` returned HTTP 503 previously).

### 4. UlamaData (`ulamadata`) — Primary Telecom / VTU `[LIVE-VERIFIED]`
- **Base URL:** `https://www.ulamadata.ng` (`https://ulamadata.ng/api`)
- **Adapters:** `backend/adapters/telecom/UlamaDataAdapter.php`, `backend/services/UlamadataAdapter.php`.
- **Auth:** `Authorization: Token` via `ULAMADATA_API_KEY` (alias: `OLAMICONNECT_API_KEY`).
- **Known Issue:** GET Data PIN catalogue endpoints returned HTTP 401 on reseller token auth; purchasing via `POST /api/data_card` uses mapped plan IDs.
- **Webhook Protection:** Optional `ULAMADATA_ALLOW_REQUERY_WEBHOOK`.

### 5. VTpass (`vtpass`) — Secondary Telecom / Bills / Exam PINs `[LIVE-VERIFIED]`
- **Base URL:** `https://api-service.vtpass.com/api`
- **Adapters:** `backend/adapters/telecom/VtpassAdapter.php`, `backend/services/VtpassAdapter.php`.
- **Auth:** `VTPASS_API_KEY`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`, `VTPASS_ENV`.
- **Webhook Protection:** Optional `VTPASS_ALLOW_REQUERY_WEBHOOK`.

### 6. Paystack (`paystack`) — Primary Payment Gateway & DVA `[LIVE-VERIFIED]`
- **Base URL:** `https://api.paystack.co`
- **Adapter:** `backend/adapters/payment/PaystackAdapter.php`
- **Auth:** `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_WEBHOOK_SECRET` (HMAC SHA-512 webhook verification).

### 7. Flutterwave (`flutterwave`) — Inactive Payment Gateway `[LIVE-VERIFIED]`
- **Base URL:** `https://api.flutterwave.com/v4` (`is_active = 0` in live DB).
- **Adapter:** `backend/adapters/payment/FlutterwaveAdapter.php`
- **Note:** Env vars are configured in `.env`, but gateway is disabled in production (`410` on non-Paystack funding initiation).

### 8. HAMBAK Internal Fulfilment Desk (`hambak_manual`) `[LIVE-VERIFIED]`
- **Base URL:** `internal://hambak-manual` (`is_active = 1`).
- **Routes:** `/api/admin/manual-fulfilment/*` (`HambakManualController.php`). Handles manual operator processing without external provider calls.

### 9. Legacy / Optional / Messaging / AI Providers `[CODE-VERIFIED]`
- **RandaVerify (`RandaAdapter.php`)**: Code references `RANDAVERIFY_API_KEY` / `RANDA_API_KEY`; **not** registered in live `providers` table.
- **NIMC Partner (`NimcPartnerAdapter.php`)**: Adapter skeleton/interface; **not** registered as active in live `providers` table.
- **Dojah / NIBSS / AuthNIN**: Confirm via code search — no dedicated active live `providers` row exists; do **not** assume live integration unless added via adapter + DB row.
- **SMTP Email (`MailService.php` + `SmtpTransport.php`)**: Primary host `mail.hambaktech.com.ng:465`. Mandatory because PHP `mail()` is disabled.
- **Termii SMS (`SmsService.php`)**: References `TERMII_API_KEY`, `TERMII_SENDER_ID` (check live `.env` — currently NOT present in `/home/qfqzpeqx/.env`!).
- **HOCOS AI Providers (`backend/services/Hacos/Adapters/`)**: `RunwareAiAdapter` (`RUNWARE_API_KEY` **configured** in live `.env`), `GeminiAiAdapter` (`GEMINI_API_KEY`), `AnthropicAiAdapter` (`ANTHROPIC_API_KEY`), `OpenAiCompatibleAdapter` (`OPENAI_API_KEY`), `MockAiAdapter` (sandbox only).

## Complete Adapter File Inventory (27 files)
### `FlutterwaveAdapter` — `backend/adapters/payment/FlutterwaveAdapter.php` (33,284 B)
- **URLs in code:** `https://api.flutterwave.com/v3`, `https://api.flutterwave.com/v4`, `https://developer.flutterwave.com/docs/authentication`, `https://developer.flutterwave.com/docs/ngn-virtual-accounts`, `https://developer.flutterwave.com/docs/quickstart`, `https://developer.flutterwave.com/docs/transaction-verification`, `https://developer.flutterwave.com/docs/webhooks`, `https://hambaktech.com.ng/logo.png`
- **Env Vars:** `FLUTTERWAVE_BASE_URL`, `FLUTTERWAVE_ENCRYPTION_KEY`, `FLUTTERWAVE_ENV`, `FLUTTERWAVE_PUBLIC_KEY`, `FLUTTERWAVE_SECRET_HASH`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_SECRET`, `FLW_SECRET_HASH`
- **Key Methods:** `isV4Credentials()`, `getName()`, `getId()`, `getStatus()`, `initializePayment()`, `verifyPayment()`, `validateWebhookSignature()`, `testConnection()`

### `PaymentGatewayInterface` — `backend/adapters/payment/PaymentGatewayInterface.php` (698 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getName()`, `getId()`, `getStatus()`, `initializePayment()`, `verifyPayment()`, `validateWebhookSignature()`

### `PaystackAdapter` — `backend/adapters/payment/PaystackAdapter.php` (26,726 B)
- **URLs in code:** `https://api.paystack.co`, `https://api.paystack.co/transaction/initialize`, `https://api.paystack.co/transaction/verify/`, `https://paystack.com/docs/`
- **Env Vars:** `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_SECRET_KEY`
- **Key Methods:** `getName()`, `getId()`, `getStatus()`, `hasSecretKey()`, `checkDvaCapability()`, `fetchCustomer()`, `createOrFetchCustomer()`, `updateCustomer()`, `listBanks()`, `validateCustomerIdentification()`, `assignDedicatedVirtualAccount()`, `createDedicatedAccount()`

### `TelecomAdapterInterface` — `backend/adapters/telecom/TelecomAdapterInterface.php` (1,697 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getName()`, `getId()`, `checkBalance()`, `purchaseData()`, `topupAirtime()`, `vendAirtimePin()`, `vendDataPin()`, `processAirtimeSwap()`, `validateSmartcard()`, `renewCable()`, `validateMeter()`, `vendElectricity()`

### `UlamaDataAdapter` — `backend/adapters/telecom/UlamaDataAdapter.php` (102,597 B)
- **URLs in code:** `https://api.example.com`, `https://www.ulamadata.ng`, `https://www.ulamadata.ng/documentation/`
- **Env Vars:** `ULAMADATA_API_KEY`, `ULAMADATA_BASE_URL`
- **Key Methods:** `getName()`, `getId()`, `hasCredentials()`, `fetchDataPlansSnapshot()`, `getNetworkId()`, `getSwapNetworkId()`, `getCableId()`, `getDiscoId()`, `getExamId()`, `checkBalance()`, `topupAirtime()`, `getNetworks()`

### `VtpassAdapter` — `backend/adapters/telecom/VtpassAdapter.php` (28,801 B)
- **URLs in code:** `https://api-service.vtpass.com/api`, `https://api.example.com`, `https://sandbox.vtpass.com/api`
- **Env Vars:** `VTPASS_API_BASE_URL`, `VTPASS_API_KEY`, `VTPASS_BASE_URL`, `VTPASS_ENV`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`
- **Key Methods:** `getName()`, `getId()`, `checkBalance()`, `purchaseData()`, `topupAirtime()`, `vendAirtimePin()`, `vendDataPin()`, `processAirtimeSwap()`, `validateSmartcard()`, `renewCable()`, `validateMeter()`, `vendElectricity()`

### `TheGreenDomeAdapter` — `backend/adapters/verification/TheGreenDomeAdapter.php` (64,202 B)
- **URLs in code:** `https://thegreendome.com.ng/api`
- **Env Vars:** `THEGREENDOME_API_KEY`, `THEGREENDOME_BASE_URL`
- **Key Methods:** `getName()`, `hasCredentials()`, `getAuthHeaders()`, `getAllAdditionalMappingSpecs()`, `getAdditionalMappingSpec()`, `getCatalogTariffs()`, `getStatusEndpointForService()`, `ping()`, `verify()`, `submitAdditionalService()`, `checkStatus()`

### `TwoSureVerifyAdapter` — `backend/adapters/verification/TwoSureVerifyAdapter.php` (124,646 B)
- **URLs in code:** `https://2sureverify.com`, `https://2sureverify.com/api_docs.php`, `https://api.example.com`
- **Env Vars:** `SUREVERIFY_API_KEY`, `TWOSUREVERIFY_API_KEY`, `TWOSUREVERIFY_BASE_URL`, `TWOSUREVERIFY_WEBHOOK_SECRET`
- **Key Methods:** `getName()`, `hasCredentials()`, `getSupportedSpec()`, `resolveIdentityEndpoint()`, `verify()`, `ping()`, `executeGet()`, `getServicesCatalog()`, `getBvnModificationBanks()`, `getBvnEnrollmentBanks()`, `matchCatalogEntry()`, `getStatusEndpointForService()`

### `VerificationAdapterInterface` — `backend/adapters/verification/VerificationAdapterInterface.php` (371 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getName()`, `verify()`, `ping()`

### `VeripineAdapter` — `backend/adapters/verification/VeripineAdapter.php` (27,378 B)
- **URLs in code:** `https://veripine.com/api`
- **Env Vars:** `VERIPINE_API_KEY`, `VERIPINE_BASE_URL`
- **Key Methods:** `getName()`, `hasCredentials()`, `getAuthHeaders()`, `checkBalance()`, `ping()`, `verify()`, `submitModification()`, `checkStatus()`

### `BaseProviderAdapter` — `backend/services/BaseProviderAdapter.php` (11,268 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `APP_ENV`, `ENCRYPTION_KEY`, `JWT_SECRET`, `NODE_ENV`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getBaseUrl()`, `isSandbox()`, `decrypt()`, `encrypt()`, `authenticate()`, `healthCheck()`, `verify()`, `requery()`, `getBalance()`

### `AiAdapterRegistry` — `backend/services/Hacos/Adapters/AiAdapterRegistry.php` (1,138 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `resolve()`, `listCapabilities()`

### `AiProviderAdapterInterface` — `backend/services/Hacos/Adapters/AiProviderAdapterInterface.php` (2,309 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `AnthropicAiAdapter` — `backend/services/Hacos/Adapters/AnthropicAiAdapter.php` (9,568 B)
- **URLs in code:** `https://api.anthropic.com/v1`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `BaseHttpAiAdapter` — `backend/services/Hacos/Adapters/BaseHttpAiAdapter.php` (8,061 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** *(see file)*

### `GeminiAiAdapter` — `backend/services/Hacos/Adapters/GeminiAiAdapter.php` (12,667 B)
- **URLs in code:** `https://generativelanguage.googleapis.com/v1beta`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `MockAiAdapter` — `backend/services/Hacos/Adapters/MockAiAdapter.php` (7,019 B)
- **URLs in code:** `https://example.invalid/sandbox-video.mp4`
- **Env Vars:** `APP_ENV`, `HAMBAK_ENV`
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `isProductionEnvironment()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `OpenAiCompatibleAdapter` — `backend/services/Hacos/Adapters/OpenAiCompatibleAdapter.php` (10,212 B)
- **URLs in code:** `https://api.openai.com/v1`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `RunwareAiAdapter` — `backend/services/Hacos/Adapters/RunwareAiAdapter.php` (23,696 B)
- **URLs in code:** `https://api.runware.ai/v1`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `NimcPartnerAdapter` — `backend/services/NimcPartnerAdapter.php` (10,053 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `APP_ENV`, `NODE_ENV`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verifyCustomer()`, `verifyNin()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`

### `RandaAdapter` — `backend/services/RandaAdapter.php` (26,859 B)
- **URLs in code:** `https://api.randaverify.com`, `https://docs.randaverify.com`, `https://randaverify.com`
- **Env Vars:** `APP_ENV`, `NODE_ENV`, `RANDAVERIFY_API_KEY`, `RANDAVERIFY_BASE_URL`, `RANDA_API_KEY`, `RANDA_BASE_URL`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getEnvironment()`, `isLive()`, `getSupportedServices()`, `authenticate()`, `healthCheck()`, `getBalance()`, `queryBalance()`, `runFixtureTests()`, `isSlipRequired()`

### `ServiceProviderAdapterInterface` — `backend/services/ServiceProviderAdapterInterface.php` (3,570 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getSupportedServices()`, `authenticate()`, `healthCheck()`, `verify()`, `requery()`, `getBalance()`, `getDocument()`, `verifyWebhookSignature()`, `handleWebhook()`

### `TwoSureVerifyAdapter` — `backend/services/TwoSureVerifyAdapter.php` (45,124 B)
- **URLs in code:** `https://2sureverify.com/api/v1`, `https://2sureverify.com/api/v1/`
- **Env Vars:** `2SUREVERIFY_API_KEY`, `2SUREVERIFY_BASE_URL`, `SUREVERIFY_API_KEY`, `TWOSUREVERIFY_API_KEY`, `TWOSUREVERIFY_BASE_URL`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getEnvironment()`, `isLive()`, `getSupportedServices()`, `mapNinTier()`, `mapNinSlipType()`, `mapPhoneTier()`, `mapBvnTier()`, `authenticate()`, `healthCheck()`

### `UlamadataAdapter` — `backend/services/UlamadataAdapter.php` (18,035 B)
- **URLs in code:** `https://ulamadata.ng/api`
- **Env Vars:** `OLAMICONNECT_API_KEY`, `ULAMADATA_API_KEY`, `ULAMADATA_BASE_URL`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getSupportedServices()`, `authenticate()`, `queryBalance()`, `resolveNetworkId()`, `getNetworks()`, `getDataPlans()`, `verifyCustomer()`, `executeTransaction()`, `purchaseAirtime()`

### `VeripineAdapter` — `backend/services/VeripineAdapter.php` (35,628 B)
- **URLs in code:** `https://veripine.com/api`, `https://veripine.com/documentation`
- **Env Vars:** `VERIPINE_API_KEY`, `VERIPINE_BASE_URL`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verify()`, `verifyCustomer()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`, `verifyNin()`, `searchNinByPhone()`, `trackNin()`, `searchNinDemography()`, `verifyBvn()`

### `VtpassAdapter` — `backend/services/VtpassAdapter.php` (3,843 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `VTPASS_API_BASE_URL`, `VTPASS_API_KEY`, `VTPASS_BASE_URL`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verifyCustomer()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`

### `VtuProviderAdapter` — `backend/services/VtuProviderAdapter.php` (14,348 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `APP_ENV`, `NODE_ENV`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verifyCustomer()`, `fulfillAirtime()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`



---

# Provider Capability Matrix

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

| Provider | Domain | Live Status | NIN/BVN Instant | Add'l NIN (Subtypes) | Mod/Enrol | Telecom/Bills | Payments | AI | Webhooks |
|---|---|---|---|---|---|---|---|---|---|
| `2sureverify` | Identity | **Active** | Yes | Yes (5 services) | Yes | No | No | No | Yes (HMAC) |
| `thegreendome` | Identity | **Active** | Limited | Yes (no subtypes) | Check | No | No | No | Optional |
| `veripine` | Identity | **Active** | Yes (check balance) | Limited | Partial | No | No | No | No |
| `ulamadata` | Telecom | **Active** | No | No | No | Data/Airtime/PINs | No | No | Requery flag |
| `vtpass` | Telecom/Bills | **Active** | No | No | No | Airtime/Cable/Power/Exam | No | No | Requery flag |
| `paystack` | Payments | **Active** | No | No | No | No | Checkout/DVA | No | Yes (SHA-512) |
| `flutterwave` | Payments | **Inactive** | No | No | No | No | Disabled (410) | No | Env present |
| `hambak_manual` | Internal | **Active** | No | Manual queue | Manual | No | Manual funding | No | Internal |
| `randa` | Identity | Code only | Adapter exists | No | No | No | No | No | No |
| `nimc_partner` | Identity | Code only | Skeleton | No | No | No | No | No | No |
| `termii` | SMS | Env ref only | No | No | No | SMS/OTP | No | No | No |
| `smtp` | Email | **Configured** | No | No | No | Transactional mail | No | No | No |
| `runware` | AI | Env configured | No | No | No | No | No | Image/Video | No |
| `gemini`/`openai`/`anthropic` | AI | Adapter ready | No | No | No | No | No | LLM/Text | No |


---

# 09 — Wallet, Payment & Accounting Architecture

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Financial Integrity Safeguards `[CODE-VERIFIED]`
1. **ACID Transactions & Row Locking:** `Database::withTransaction()` + `Database::lockWalletForUpdate($userId)` (`SELECT ... FOR UPDATE` on `wallets`) prevents race-condition double spending.
2. **Idempotency Protection:** `X-Idempotency-Key` header (`src/lib/api.ts`) + `transactions.idempotency_key` unique checks prevent duplicate debits on retries or network timeouts.
3. **Automatic Refunds:** `RefundGuardService.php` prevents double-refunds and executes atomic wallet credits on confirmed upstream failures.
4. **Pricing Safeguards:** `PricingSafeguardService.php` prevents selling below wholesale provider cost and flags stale costs.
5. **Transaction PIN Enforcement:** `PinSecurityService.php` & `SecurityControlService.php` validate hashed 4-digit PINs before debits across telecom, verification, enrolment, modification, additional services, printing, digital services, NECO, and withdrawals. Wrong PIN returns HTTP `422 INVALID_PIN` (never `401`).
6. **Ledger Mirroring:** `wallets` (current balance + `ledger_version`), `transactions` (business events with `balance_before` / `balance_after`), `wallet_ledger` (immutable debit/credit entries), and 11 `accounting_*` tables.

## Core Services
- `WalletService.php` — Atomic credits, debits, transfers, holds, DVA reconciliation.
- `RefundGuardService.php` — Refund eligibility, duplicate-refund prevention, reversal logging.
- `AccountingService.php` (214 KB), `AccountingReconciliationService.php`, `AccountingBiService.php` — Journal entries, P&L, balance sheet, provider cost reconciliation, BI dashboards.
- `AdminOpsWalletService.php` — Admin ops wallet, provider cost options, dynamic 2SureVerify category options.
- `PaystackAdapter.php` — Checkout initialization, webhook HMAC SHA-512 validation, Dedicated Virtual Account (DVA) funding.

## Daily & Periodic Reporting Cron Scripts
- `backend/cron/daily_accounting_report.php`
- `backend/cron/periodic_accounting_reports.php`
- `backend/cron/admin_ops_daily_report.php`

## Key Tables `[LIVE-VERIFIED]`
- `wallets` (~56 rows in live schema), `transactions` (~130 rows), `wallet_ledger` (~114 rows), plus `accounting_*` (11 tables), `pricing_*` (3 tables), and `manual_funding*` tables.


---

# 10 — Business Services & Operational Workflows

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

Every transactional flow follows the standard HAMBAK lifecycle:
**Customer Request → Auth & Email/KYC Gate → Transaction PIN Check (`422` on error) → Idempotency Check → Atomic Wallet Debit (`FOR UPDATE`) → Provider Routing (`FulfilmentRouterService`) → DB Update & Slip/Document Save → Email/Push Notification → Auto-Refund on Confirmed Failure (`RefundGuardService`)**.

## Discovered Platform Modules `[CODE-VERIFIED]`
1. **Authentication & Security** (`AuthController.php`, `MfaService.php`, `PinSecurityService.php`): Registration, email OTP verification, login, MFA (TOTP/email), password reset, session management, compulsory PIN setup/change/reset.
2. **NIN & BVN Instant Verification** (`VerificationController.php`, `IdentityNormalizationService.php`, `ResultDocumentService.php`): `nin_v1`, `phone_v1`, `demo_v1`, `bvn_v1`, `bvn_retrieval` with PDF/official slip normalization, preview, download, and print.
3. **Additional NIN Services** (`AdditionalServicesController.php`): `nin_validation`, `ipe_clearance`, `nin_personalization`, `nin_personalization_2`, `modification_clearance`, `nin_delinking`. Dynamic provider-specific category injection for `2sureverify` vs `thegreendome` vs `hambak_manual`.
4. **NIN & BVN Modifications** (`ModificationController.php`): Name/DOB/phone/address/gender/over-age/child modifications; BVN modification bank sync from 2SureVerify.
5. **Enrolments** (`EnrolmentController.php`): New NIN/BVN enrolment submissions and tracking.
6. **HAMBAK Manual Fulfilment Desk** (`HambakManualController.php`): Internal operator queues, document previews, workload assignment, history, manual cost tracking.
7. **Telecom & VTU** (`TelecomController.php`): Data, airtime, airtime pins, data pins, airtime swap, cable TV, electricity, exam PINs, bulk SMS (primary `ulamadata`, secondary `vtpass`).
8. **KYC & Compliance** (`CustomerController.php`, `AdminKycManagement.tsx`): Tier 1–3 upgrades, secure document storage outside webroot.
9. **Printing Services** (`PrintingController.php`, `PrintingService.php`): Custom slip/card print orders and fulfilment queue.
10. **Academy (HTDA LMS)** (`AcademyController.php`, `AcademyLmsController.php`, 21 `academy_*` tables): Applications, cohorts, labs, faculty, tuition, certificates, student ID cards.
11. **NECO / NCEE Exam Portal** (`NecoNceeController.php`, 9 `neco_*` tables): Bulk Excel import, multi-passport workbench, photocard fulfilment, payment batches.
12. **Referrals & Rewards** (`ReferralController.php`, `ReferralEngineService.php`, 7 `referral_*` tables): Codes, commissions, withdrawals.
13. **Digital Services & Store** (`DigitalServicesController.php`, `StoreManagement.tsx`): Digital product catalogue & order tracking.
14. **Developer Portal & Public API Gateway** (`HacosDevPortalController.php`, `PublicApiGatewayController.php`): External API keys, `/api/v1/public/*` (12 endpoints), usage metering.
15. **Notifications, Email, SMS & Web Push** (`MailService.php`, `SmsService.php`, `WebPushService.php`, `AnnouncementEmailService.php`, `AvailabilityNotificationService.php`).
16. **Support & Messaging** (`SupportController.php`, `MessagesPage.tsx`, `SupportManagement.tsx`).
17. **CMS & Website Management** (`WebsiteManagement.tsx`, `CmsStudioModal.tsx`, `cms_*` tables).


---

# 11 — HOCOS AI Staff Responsibilities & Operating Model

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Live HOCOS Organisation State `[LIVE-VERIFIED]`
### Active Departments in `hacos_departments` (0)
| ID | Department | Status |
|---|---|---|
| *(none loaded)* | | |

### Active AI Employees in `hacos_ai_employees` (0)
| ID | Department Code | Status |
|---|---|---|
| *(none loaded)* | | |

---

## Operational Knowledge & Authority Profiles

### 1. Chief of Staff (Executive Office — `dept_exec`)
- **Responsibilities:** Triage CEO directives, coordinate cross-department AI staff, retrieve targeted system knowledge via `scripts/query_hocos_knowledge.py` or `POST /api/v1/hacos/knowledge/retrieve`, compile approval packets, enforce scope.
- **Modules / Tables:** `HacosCommandCentreService`, `HacosKnowledgeService`, `HacosApprovalService`, `hacos_executive_*`, `hacos_approvals`, `hacos_knowledge_*`.
- **Must NEVER do without CEO approval:** Deploy code, modify DB schema, adjust wallets/refunds, rotate credentials, toggle providers, alter auth/RBAC, or execute destructive ops.

### 2. Technical / Development Staff (`dept_dev`, `dept_tech`, `dept_api`)
- **Responsibilities:** Codebase investigation, adapter design, bug fixes, non-destructive testing, preparing PRs/deployment plans, refreshing HOCOS knowledge docs after deploys.
- **Code Locations:** `backend/controllers/`, `backend/services/`, `backend/adapters/`, `src/`, `scripts/`.
- **Tables:** `service_catalogue`, `providers`, `hacos_dev_*`, `hacos_developer_*`, `hacos_outbound_*`.
- **Escalation:** Production deploys, DDL migrations, credential changes, and third-party activations require explicit CEO approval via `hacos_approvals`.

### 3. Finance & Accounting Staff (`dept_fin`)
- **Responsibilities:** Wallet reconciliation, provider-cost vs selling-price margin checks, daily/periodic report verification, anomaly flagging.
- **Code Locations:** `WalletService.php`, `AccountingService.php`, `AccountingReconciliationService.php`, `RefundGuardService.php`, `PricingSafeguardService.php`.
- **Tables:** `wallets`, `transactions`, `wallet_ledger`, `accounting_*`, `pricing_*`.
- **Must NEVER do:** Execute manual wallet credits/debits, bank payouts, ledger edits, or ad-hoc refunds (hard-blocked in `HacosApprovalService::HARD_BLOCKED_AI_ACTIONS`).

### 4. Operations Staff (`dept_ops`)
- **Responsibilities:** Monitor pending identity/personalization/modification queues, provider outages/circuit breakers, cron health, manual fulfilment SLA tracking.
- **Code Locations:** `FulfilmentRouterService.php`, `HambakManualController.php`, `ServiceAvailabilityService.php`, `backend/cron/poll_pending_identity_orders.php`.
- **Tables:** `manual_*`, `enrolment_*`, `modification_*`, `additional_*`, `service_availability*`, `neco_*`.

### 5. Customer Support Staff (`dept_cs`)
- **Responsibilities:** Diagnose customer-reported errors (using `14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md`), draft polite non-leaking responses (never reveal provider names, balances, or SQL traces), escalate refund/PIN/KYC cases to human reviewers.
- **Code Locations:** `SupportController.php`, `HacosCustomerServiceIntelligenceService.php`, `CustomerNotificationDispatcher.php`.
- **Tables:** `support_*`, `tickets`, `messages`, `notifications`.

### 6. Security & Compliance Staff (`dept_comp`)
- **Responsibilities:** Audit `.env` permissions, secret hygiene, RBAC/MFA/PIN enforcement, prompt-injection scanning (`HacosKnowledgeService::scanPromptInjection()`), DSAR exports, suspicious login/footprint review.
- **Code Locations:** `Security.php`, `Auth.php`, `SecurityControlService.php`, `PinSecurityService.php`, `HacosSecurityComplianceService.php`.
- **Tables:** `audit_*`, `security_*`, `footprints`, `admin_audit_*`, `hacos_approvals`.

### 7. Business Intelligence Staff (`dept_sales`, `dept_mkt`, `dept_exec`)
- **Responsibilities:** Read-only revenue/volume trends, service conversion analysis, provider success-rate reporting, pricing competitiveness summaries.
- **Code Locations:** `AccountingBiService.php`, `ReportsManagement.tsx`, `HacosReportingAutomationService.php`.
- **Tables:** Aggregated `transactions`, `accounting_*`, `referral_*`, `service_catalogue`.

> **Shared Retrieval Principle:** All departments query `docs/HOCOS_KNOWLEDGE/` through `scripts/query_hocos_knowledge.py` or HOCOS Knowledge Repository (`POST /api/v1/hacos/knowledge/retrieve`) rather than loading the entire package into every LLM prompt.

---

## Phase AC-3 — MR CRIS Internal AI Developer Exception (`AIDEV` / `DEV`)
- **Identity:** `aie_e00a6ce5f3687c` (`employee_code`: `AIDEV`, department: `DEV`, role: internal AI software developer).
- **Interactive Login:** `login_blocked = true` **permanently enforced** (cannot log in interactively or hold console sessions).
- **Approved Capabilities (strictly after CEO grant):**
  1. Inspect approved application configuration metadata and integration status (`metadata_only` / `read_status`).
  2. Request temporary, task-scoped credentials using secret reference IDs (`ref_<env_var>`).
  3. Execute approved diagnostic, development, and staging status tools strictly within granted scope (`use_only` / `scoped_ops` per category ceiling).
  4. Automatic revocation upon expiry or instant CEO cancellation.
- **Category Ceilings for MR CRIS:**
  - `ai_inference`, `staging_deploy_diag`: max `scoped_ops`
  - `identity_verification`, `vtu_telecom`: max `use_only`
  - `messaging_email_sms`, `payment_gateway`, `cron_automation`: max `read_status`
  - `database_core`, `crypto_auth`: max `metadata_only`
- **Unconditionally Hard-Blocked (even with an active grant):**
  - Wallet credits/debits/balance mutations, financial transfers, bank payouts, refunds, payment/accounting ledger edits
  - Customer identity / KYC record edits
  - Role, permission, CEO appointment, or security-policy self-escalation
  - Full `.env` browsing/download, unrestricted shell, SFTP, SSH, or raw secret disclosure


---

# 12 — CEO Approval & Security Policy

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Backend-Enforced Hard-Blocked AI Actions `[CODE-VERIFIED]`
Source: `HambakTech\Services\Hacos\HacosApprovalService::HARD_BLOCKED_AI_ACTIONS` (18 actions):
- `direct_wallet_mutation`
- `wallet_credit`
- `wallet_debit`
- `money_transfer`
- `bank_payout`
- `customer_refund`
- `accounting_ledger_edit`
- `financial_record_modify`
- `modify_system_credentials`
- `rotate_api_keys`
- `production_deploy`
- `database_migration`
- `ddl_execute`
- `appoint_ceo`
- `revoke_ceo`
- `human_role_change`
- `override_ceo_approval`
- `cross_department_unauthorized`

### Security Guarantees Implemented in `HacosApprovalService.php`
1. **Strict Anti-Self-Approval:** The requester (human or AI) **cannot** approve or execute their own approval request.
2. **AI Execution Prohibition:** AI employees can **never** approve requests or invoke any action in `HARD_BLOCKED_AI_ACTIONS`.
3. **SHA-256 Payload Integrity:** Every approval stores `payload_sha256` (`payload_snapshot_json`), re-verified at execution time to prevent tampering between approval and execution.
4. **Live Permission Re-Validation:** Department scope, CEO role (`HacosPermissionService::requireCeo()`), and expiration (`expires_at`) are re-checked live before execution.
5. **Immutable Terminal States:** `rejected`, `cancelled`, `expired`, `executed`, `failed`.
6. **Audit Trail:** Records requester (`requested_by_user_id` / `requested_by_ai_id`), approver (`decided_by_user_id`), executor (`executed_by_user_id`), decision note, timestamp, and payload hash in `hacos_approvals`.

## Approval API Endpoints `[CODE-VERIFIED]`
- `GET /api/v1/hacos/approvals`
- `POST /api/v1/hacos/approvals`
- `POST /api/v1/hacos/approvals/:id/decide`
- `POST /api/v1/hacos/approvals/:id/clarify`
- `POST /api/v1/hacos/approvals/:id/respond-clarification`
- `POST /api/v1/hacos/approvals/:id/cancel`
- `POST /api/v1/hacos/approvals/:id/execute`
- `GET /api/v1/hacos/approvals/:id/history`

## Scoped Credential Access Rule (Phase AC-3 Upgraded)
- AI staff **never** receive raw production secrets in prompts, knowledge documents, chat messages, API responses, or audit logs.
- Ordinary AI employees may inspect **metadata only** via `HacosSecretReferenceService` and cannot hold `use_only` or `scoped_ops` grants.
- **MR CRIS (`AIDEV`/`DEV`) Exception:** May request task-scoped temporary grants via `HacosCredentialAccessService` using secret reference IDs only (`ref_<env_var>`).
- **Mandatory 7-Step CEO Approval Flow:**
  1. Identify exact task reference and credential category/reference IDs.
  2. Explain why access is necessary (secret patterns rejected automatically).
  3. Identify affected system, service, and environment (`local` | `staging` | `production`).
  4. Specify requested permission level (`metadata_only` | `read_status` | `use_only` | `scoped_ops`) and duration.
  5. Present the pending request in the CEO Credential Access Queue (`HacosIdentityPage` → *Credential Access & MR CRIS* tab).
  6. Record CEO decision (`approve`, `restrict_approve`, or `reject`), scope, expiry, and responsible identity.
  7. Permit ONLY the approved operation within scope; log every allowed/denied attempt in `hacos_credential_usage_logs` with zero secret values.
- **Phase AC-3 Additive Database Tables (`2026_12_hacos_phase_ac3_credential_access_upgrade.sql`):**
  - `hacos_credential_categories` (9 seeded categories with risk tier & MR CRIS ceilings)
  - `hacos_credential_access_requests` (CEO approval queue with task/scope/justification/expiry)
  - `hacos_credential_grants` (time-bound grants for `human_user` / `ai_employee` / `service_identity` with instant revocation)
  - `hacos_credential_usage_logs` (immutable, secret-free audit ledger of allowed and denied outcomes)
- **Phase AC-3 API Endpoints:**
  - `GET /api/v1/hacos/identity/credentials/overview`
  - `GET /api/v1/hacos/identity/credentials/references`
  - `POST /api/v1/hacos/identity/credentials/requests`
  - `POST /api/v1/hacos/identity/credentials/requests/:id/decide` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/grants` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/grants/:id/revoke` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/execute`
  - `GET /api/v1/hacos/identity/credentials/history`


---

# 13 — Deployment, Backup & Recovery

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Standard Production Deployment Procedure `[LIVE-VERIFIED]`
1. **Verify target environment:** Production webroot is `/home/qfqzpeqx/public_html/` (`https://hambaktech.com.ng`, DB `qfqzpeqx_hambak`). Never mix with `staging.hambaktech.com.ng`, `test.hambaktech.com.ng`, or `hambakai_app`.
2. **Pre-deploy backup:** Copy every target PHP file (from **both** `backend/` and `api/`) and `index.html` into `/home/qfqzpeqx/backups_<task>_<YYYYMMDD>/`.
3. **Local build & type check:** Run `npx tsc --noEmit` and `npm run build` (`dist/`).
4. **Upload PHP to BOTH mirrors:** Upload changed PHP files to `/home/qfqzpeqx/public_html/backend/...` **AND** `/home/qfqzpeqx/public_html/api/...`.
5. **Upload frontend safely:** Upload new `dist/assets/*` chunks **first**, then `manifest.webmanifest`, `offline.html`, `sw.js`, and **`index.html` last**.
6. **Syntax check & OPcache reset:** Validate PHP with `token_get_all($src, TOKEN_PARSE)` and call `opcache_reset()`.
7. **Post-deploy verification:** Verify live HTML bundle hash, API HTTP status codes, and zero unintended side effects. Delete all temporary scripts immediately (SFTP deletion requires `-Q '*rm /path'`).

## Existing Backups on Live Host `[LIVE-VERIFIED]`
- **Timestamped Backup Directories in `/home/qfqzpeqx/`:** **0** directories (incl. `backups_pin_401_fix_20261218`, `backups_2sv_categories_20261218`, `backups_personalization_tgd_20261218`, `backups_nin_bvn_audit_20261217`).

| Archive File in `/home/qfqzpeqx/` | Size | Modified |
|---|---:|---|
| *(none loaded)* | | |

> **Storage Note:** `.cache.zip` is **2.52 GB**. Confirm with CEO whether it can be deleted or moved off-server.

## Rollback Procedure
1. Restore backed-up PHP files from `/home/qfqzpeqx/backups_<task>_<YYYYMMDD>/` into **both** `backend/` and `api/`.
2. Restore `index.html` (old hashed asset bundles remain in `assets/` for rapid rollback!).
3. Call `opcache_reset()`.
4. Re-verify live endpoints immediately.


---

# 14 — Troubleshooting & Error Reference

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Verified Production Incident Playbook `[LIVE-VERIFIED]`

### 1. Wrong Transaction PIN Redirects User to Login Page *(FIXED 2026-12-18)*
- **Symptom:** Typing an incorrect PIN in checkout modal or Settings → Change PIN logs user out immediately.
- **Root Cause:** `PinSecurityService.php` & `SecurityControlService.php` returned HTTP `401`, and `src/lib/api.ts`'s `shouldHandleSessionExpiry()` logged out on any `401` outside a narrow allowlist.
- **Fix:** Backend now returns HTTP `422` (`INVALID_PIN`) for wrong PIN and `400` (`INVALID_OTP`) for wrong reset OTP; frontend excludes all PIN/OTP endpoints and error codes from logout redirects.
- **Backup:** `/home/qfqzpeqx/backups_pin_401_fix_20261218/`.

### 2. `"Clearance Category is required."` on IPE Clearance under 2SureVerify *(FIXED 2026-12-18)*
- **Root Cause:** Default provider (`thegreendome`) caused `AdditionalServicesController::applyProviderSchemaMetadata()` to strip `sub_type`; switching UI dropdown to `2sureverify` did not restore the category selector.
- **Fix:** Both backend and `AdditionalServicesSection.tsx` dynamically inject/validate 2SureVerify categories for `ipe_clearance`, `nin_validation`, `nin_personalization_2`, `modification_clearance`, and `nin_delinking` (also fixed hidden required `Service Mode` on `nin_delinking`).
- **Backup:** `/home/qfqzpeqx/backups_2sv_categories_20261218/`.

### 3. TheGreenDome Personalization Status HTTP 500 (`Missing s8v credentials.`)
- **Symptom:** `"Personalization status checker returned upstream configuration error; order preserved as pending in queue."`
- **Root Cause:** Genuine upstream error on TheGreenDome's `POST /personalization/personalization_check.php` (orders accepted on `POST /personalization/` with HTTP 200). **Do not modify HAMBAK code** — escalate to TheGreenDome support.

### 4. Demographic Search (`demo_v1`) Failing
- **Check:** Primary provider routing (`2sureverify` vs `veripine`), Veripine `/nin-demography` HTTP 503/cost/wallet balance, and `VerificationController::resolveProviderChain()` failover configuration.

### 5. PHP `mail()` Failures / No Transaction Emails
- **Root Cause:** `mail()` is disabled in host `disable_functions`.
- **Check:** Verify SMTP settings (`mail.hambaktech.com.ng:465`), `MailService.php`, `SmtpTransport.php`, and `SMTP_PASSWORD` in `/home/qfqzpeqx/.env`.

### 6. Common HTTP / Error Code Reference
| Code | Status | Meaning | Expected UX |
|---|---:|---|---|
| `SESSION_EXPIRED` / `UNAUTHORIZED` | `401` | Invalid/expired bearer token | Clear token & redirect to login |
| `INVALID_PIN` | `422` | Wrong Transaction PIN | Show inline alert & attempts remaining (**NO logout**) |
| `PIN_REQUIRED` | `422` | PIN omitted | Prompt user for PIN |
| `PIN_LOCKED` | `423` | Too many failed PIN attempts | Show Forgot PIN OTP reset button |
| `PIN_SETUP_REQUIRED` | `403` | No PIN configured yet | Open `MandatoryPinSetupModal` |
| `INVALID_OTP` | `400` | Wrong email OTP | Inline retry prompt (**NO logout**) |
| `EMAIL_VERIFICATION_REQUIRED` | `403` | Email unverified | Open `EmailVerificationScreen` |


---

# 15 — Secret & Environment Configuration Inventory

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

> **ZERO SECRETS POLICY:** This inventory records **variable names, providers, file locations, permissions, consumer modules, and configured/missing status ONLY**. **No actual passwords, API keys, tokens, salts, or private keys appear anywhere in this package.**

## Critical File-Permission Findings `[LIVE-VERIFIED]`
| File | Current Perms | Recommended | Risk |
|---|---|---|---|
| `/home/qfqzpeqx/.env` | **`0666`** | `0600` | **HIGH — world-readable/writable!** |
| `/home/qfqzpeqx/.env.production` | **`0666`** | `0600` | **HIGH — world-readable/writable!** |
| `/home/qfqzpeqx/hambakai_app/.env` | **`0644`** | `0600` | **MEDIUM — world-readable!** |
| `/home/qfqzpeqx/hambaktech_staging/.env` | `0600` | `0600` | OK |

## Complete Environment & Secret Reference Table (81 entries)
| Variable Name | Service / Provider | Class | Live Status (No Values!) | Primary Consumer File | Purpose |
|---|---|---|---|---|---|
| `APP_DEBUG` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `APP_ENV` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+14) | Application runtime, CORS, URLs, storage & proxy settings |
| `APP_KEY` | App Security | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/Hacos/HacosWebhookService.php` (+1) | Salting, MFA/TOTP & cryptographic helpers |
| `APP_NAME` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `APP_SALT` | App Security | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+1) | Salting, MFA/TOTP & cryptographic helpers |
| `APP_URL` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+2) | Application runtime, CORS, URLs, storage & proxy settings |
| `BACKUP_ENCRYPTION_KEY` | Encryption | SECRET | `not in home .env` (may be in DB or optional) | `backend/database/backup.php` (+0) | At-rest encryption for provider keys and backups |
| `CORS_ALLOWED_ORIGINS` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/core/Response.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `CPANEL_SERVER_IP` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SERVER_NAME` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SFTP_HOST` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SFTP_PASS` | Hosting / SFTP | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SFTP_USER` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CRON_SECRET` | Cron / Scheduler | SECRET | `not in home .env` (may be in DB or optional) | `backend/cron/hacos_worker.php` (+1) | Shared secret for authenticating scheduled HTTP/CLI worker calls |
| `DB_DATABASE` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_HOST` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_NAME` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_PASS` | MySQL Database | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_PASSWORD` | MySQL Database | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_PORT` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_USER` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_USERNAME` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `EMAIL_FROM` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/services/EmailService.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `ENCRYPTION_KEY` | Encryption | SECRET | `not in home .env` (may be in DB or optional) | `backend/core/Encryption.php` (+4) | At-rest encryption for provider keys and backups |
| `ENV_FILE` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/env.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `FLUTTERWAVE_BASE_URL` | Flutterwave | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+0) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_ENCRYPTION_KEY` | Flutterwave | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_ENV` | Flutterwave | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+0) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_PUBLIC_KEY` | Flutterwave | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_SECRET_HASH` | Flutterwave | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_WEBHOOK_SECRET` | Flutterwave | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLW_SECRET_HASH` | Flutterwave | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FTP_HOST` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/controllers/SystemController.php` (+0) | Deployment/hosting connection references |
| `HACOS_CRON_SECRET` | Cron / Scheduler | SECRET | `not in home .env` (may be in DB or optional) | `backend/cron/hacos_worker.php` (+1) | Shared secret for authenticating scheduled HTTP/CLI worker calls |
| `HAMBAK_ENV` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/services/Hacos/Adapters/MockAiAdapter.php` (+1) | Application runtime, CORS, URLs, storage & proxy settings |
| `HOME` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/env.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `HTTPS` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/controllers/AcademyLmsController.php` (+1) | Application runtime, CORS, URLs, storage & proxy settings |
| `JWT_SECRET` | Auth / JWT | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+6) | Session bearer token signing secret |
| `NODE_ENV` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/services/BaseProviderAdapter.php` (+4) | Application runtime, CORS, URLs, storage & proxy settings |
| `OLAMICONNECT_API_KEY` | UlamaData | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/UlamadataAdapter.php` (+0) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `PAYSTACK_PUBLIC_KEY` | Paystack | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/PaystackAdapter.php` (+1) | Payment gateway checkout, DVA, transfers & webhook HMAC verification |
| `PAYSTACK_SECRET_KEY` | Paystack | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/PaystackAdapter.php` (+2) | Payment gateway checkout, DVA, transfers & webhook HMAC verification |
| `PIN_SALT` | App Security | SECRET | `not in home .env` (may be in DB or optional) | `backend/core/Security.php` (+0) | Salting, MFA/TOTP & cryptographic helpers |
| `PRIVATE_STORAGE_ROOT` | Core Platform | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `RANDAVERIFY_API_KEY` | RandaVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `RANDAVERIFY_BASE_URL` | RandaVerify | Config | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `RANDA_API_KEY` | RandaVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `RANDA_BASE_URL` | RandaVerify | Config | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `SMTP_ENCRYPTION` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_FROM` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_FROM_NAME` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_HOST` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_PASS` | SMTP / Email | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_PASSWORD` | SMTP / Email | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_PORT` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_USER` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_USERNAME` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `STAGING_PRIVATE_STORAGE_ROOT` | Core Platform | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `SUREVERIFY_API_KEY` | 2SureVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+2) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `TERMII_API_KEY` | Termii | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/AdminController.php` (+1) | SMS/OTP delivery provider |
| `TERMII_SENDER_ID` | Termii | Config | `not in home .env` (may be in DB or optional) | `backend/services/SmsService.php` (+0) | SMS/OTP delivery provider |
| `THEGREENDOME_API_KEY` | TheGreenDome | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TheGreenDomeAdapter.php` (+2) | Additional NIN services (validation, IPE, personalization) |
| `THEGREENDOME_BASE_URL` | TheGreenDome | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TheGreenDomeAdapter.php` (+2) | Additional NIN services (validation, IPE, personalization) |
| `THEGREENDOME_WEBHOOK_SECRET` | TheGreenDome | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/AdditionalServicesController.php` (+0) | Additional NIN services (validation, IPE, personalization) |
| `TRUSTED_PROXY_IPS` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/core/Security.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `TWOSUREVERIFY_API_KEY` | 2SureVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+3) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `TWOSUREVERIFY_BASE_URL` | 2SureVerify | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+3) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `TWOSUREVERIFY_WEBHOOK_SECRET` | 2SureVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+0) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `ULAMADATA_ALLOW_REQUERY_WEBHOOK` | UlamaData | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/TelecomController.php` (+0) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `ULAMADATA_API_KEY` | UlamaData | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/UlamaDataAdapter.php` (+2) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `ULAMADATA_BASE_URL` | UlamaData | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/UlamaDataAdapter.php` (+3) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `VERIPINE_API_KEY` | Veripine | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/VeripineAdapter.php` (+3) | Secondary NIN/BVN verification & failover gateway |
| `VERIPINE_BASE_URL` | Veripine | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/VeripineAdapter.php` (+3) | Secondary NIN/BVN verification & failover gateway |
| `VTPASS_ALLOW_REQUERY_WEBHOOK` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/TelecomController.php` (+0) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_API_BASE_URL` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/VtpassAdapter.php` (+3) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_API_KEY` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_BASE_URL` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/VtpassAdapter.php` (+3) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_ENV` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_PUBLIC_KEY` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_SECRET_KEY` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |

## Secure Secret-Reference Architecture for AI Staff
- Backend class: `backend/services/Hacos/HacosSecretReferenceService.php` (returns metadata/status only — never raw secrets!).
- Provider views: `HacosOutboundProviderService::getSafeProvider()` and `HacosAiProviderService::getSafeProvider()` strip encrypted key material before returning JSON.
- Rotation requires explicit CEO approval (`rotate_api_keys` / `modify_system_credentials` are in `HARD_BLOCKED_AI_ACTIONS`).
- **Phase AC-3 Automated Redaction & Reference Enforcement:**
  - `HacosSecretReferenceService::getCatalogMetadata(?string $categoryKey)` exposes category-grouped metadata only (`configured` / `missing`, byte length, provider, rotation guide).
  - `HacosSecretReferenceService::redactSecretValues(string $text)` scrubs private keys, API key prefixes, Bearer tokens, inline SFTP URI credentials, and `.env` key-value assignments.
  - `HacosCredentialAccessService` rejects any access request containing raw secret patterns (`RAW_SECRET_IN_REQUEST_BLOCKED`) and logs the attempt with `outcome = 'denied_secret_exposure'` without saving the raw value.
- **Rotation Checklist:** (1) Generate new key in provider dashboard → (2) Update protected `.env` (`0600`) and DB `providers` if overridden → (3) Verify live health check/ping → (4) Revoke old key → (5) Refresh HOCOS knowledge manifest.


---

# 16 — Future Development & Provider Integration Guidelines

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Non-Negotiable Engineering Rules
1. **Audit first, preserve everything:** Inspect existing code and live DB before editing. Make changes strictly additive.
2. **Dual PHP mirror rule:** Every PHP change goes to BOTH `public_html/backend/` and `public_html/api/`, followed by `opcache_reset()`.
3. **Never return HTTP `401` for non-session errors** (use `422` for invalid PIN/validation, `423` for lockout, `400` for invalid OTP).
4. **Never leak provider names, merchant balances, SQL errors, or keys** to customer UI or logs.
5. **Never bypass CEO approval** for deploys, DDL migrations, wallet adjustments, refunds, credentials, or provider toggles.

## 12-Step Future Provider Integration Workflow
When the CEO requests a new provider integration, **do NOT ask the CEO to re-explain existing providers.** Ask ONLY for genuinely missing items (new API credentials, official API docs/URL, or unverified account options), then execute:
1. Read `08_API_AND_PROVIDER_INTEGRATIONS.md` and `PROVIDER_CAPABILITY_MATRIX.md`.
2. Follow existing adapter interface (`VerificationAdapterInterface`, `TelecomAdapterInterface`, `PaymentAdapterInterface`, or `AiProviderAdapterInterface`).
3. Inspect existing `providers`, `service_catalogue`, and `FulfilmentRouterService.php` routing conventions.
4. Review the new provider's official API docs end-to-end (endpoints, headers, subtypes/categories, webhook signing, error codes).
5. Map supported services & exact category/subtype schemas without duplicating existing adapters.
6. Implement the adapter cleanly (add env vars to `.env.example` — never hardcode keys).
7. Preserve all existing provider configs, default assignments, and historical orders.
8. Add/verify pricing safeguards (selling price ≥ wholesale cost) and automatic refund handling.
9. Prepare non-destructive unit/schema/reflection tests.
10. Present the plan, diffs, and risks to the CEO via `hacos_approvals`.
11. Wait for explicit CEO approval before deploying to the specifically named environment.
12. Verify live integration, run `./scripts/refresh_hocos_knowledge.sh`, and report verified results.


---

# 03 — Backend Architecture

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Runtime Overview `[CODE-VERIFIED]` `[LIVE-VERIFIED]`
- **Entry Point:** `backend/index.php` (dispatches **1,099** routes via `HambakTech\Core\Router`).
- **Dual Mirror Deployment:** Live cPanel serves PHP from both `/home/qfqzpeqx/public_html/backend/` and `/home/qfqzpeqx/public_html/api/`. **Always deploy PHP changes to BOTH directories** and call `opcache_reset()`.
- **Autoloading:** `backend/core/autoload.php` expects `HAMBAKTECH_ROOT` to be defined as `/home/qfqzpeqx/public_html/backend` (PSR-4 mapping for `HambakTech\` and `Hambak\`).
- **Environment Loading:** `backend/config/env.php` reads `.env` from `/home/qfqzpeqx/.env` (outside webroot) and falls back cleanly without overriding existing env vars.
- **Database Layer:** `HambakTech\Core\Database` singleton over PDO MySQL (`withTransaction()`, `lockWalletForUpdate()` using `SELECT ... FOR UPDATE`).
- **Authentication & Security:** `Auth.php` (JWT bearer + session table revocation + role/tier checks), `Security.php` (bcrypt password/PIN hashing, input sanitization, private error logging), `Encryption.php` (at-rest provider credential encryption), `PinSecurityService.php` & `SecurityControlService.php` (Transaction PIN with HTTP `422 INVALID_PIN` / `423 PIN_LOCKED`).
- **Schema Evolution:** `backend/core/SchemaSync.php` (774 KB additive runtime sync) + 138 SQL migration files under `backend/database/migrations/`. There is **no** runtime `migrations` table in live MySQL.

## Core Classes (`backend/core/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/core/Auth.php` | `Auth` | 31,763 B | 733 | Hardened JWT Session Engine, Token Revocation, Hijacking Protection & Granular RBAC |
| `backend/core/Database.php` | `Database` | 2,744 B | 111 | Thread-safe Database singleton with financial transaction control & row locking |
| `backend/core/Encryption.php` | `Encryption` | 9,237 B | 271 | HambakTech Smart Digital Platform v1.0 Authoritative Encryption & Decryption Utility - Legacy AES-256-CBC (backward compatible with existing encrypted columns & |
| `backend/core/Request.php` | `Request` | 5,719 B | 200 | Sanitized HTTP Request Wrapper |
| `backend/core/Response.php` | `Response` | 7,374 B | 204 | Standardized JSON API Response Engine with Hardened CORS & Security Headers |
| `backend/core/Router.php` | `Router` | 3,549 B | 112 | High-performance RESTful Router for HambakTech Enterprise Portal |
| `backend/core/SchemaSync.php` | `SchemaSync` | 812,712 B | 12951 | Idempotent Production MySQL Schema Synchronizer Ensures all required tables and columns exist without dropping data. |
| `backend/core/Security.php` | `Security` | 34,689 B | 744 | Enterprise Cryptographic & Input Sanitization Engine |
| `backend/core/autoload.php` | `autoload` | 1,314 B | 47 | Universal PSR-4 compatible autoloader for HambakTech Enterprise Backend |

## Middleware (`backend/middleware/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/middleware/AuthMiddleware.php` | `AuthMiddleware` | 1,752 B | 50 | @deprecated Legacy v1 Prisma authentication middleware — quarantined in Phase 7E. Active authentication and RBAC run through HambakTech\Core\Auth and HambakTech |
| `backend/middleware/CorsMiddleware.php` | `CorsMiddleware` | 978 B | 35 | Cross-Origin Resource Sharing (CORS) Middleware |
| `backend/middleware/RateLimitMiddleware.php` | `RateLimitMiddleware` | 10,488 B | 280 | Tiered File-based Rate Limiter for single-node cPanel PHP runtimes. Concurrency & Deployment Note: - Uses blocking `flock(LOCK_EX)` over per-(IP, tier) JSON cou |

## Scheduled Cron Scripts (`backend/cron/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/cron/admin_ops_daily_report.php` | `admin_ops_daily_report` | 2,505 B | 73 | Scheduled cPanel Cron Entry Point for HAMBAKTECH Admin NIN & BVN Operations Daily Accounting Email at 10:00 PM Africa/Lagos (21:00 UTC). |
| `backend/cron/daily_accounting_report.php` | `daily_accounting_report` | 2,288 B | 62 | Scheduled cPanel Cron Entry Point for HAMBAKTECH Daily 12:00 PM Africa/Lagos Financial Report. Dispatches Previous Day Final + Current Day (00:00 - 11:59 AM WAT |
| `backend/cron/hacos_worker.php` | `hacos_worker` | 16,239 B | 382 | HACOS Phase AA — Governed Background Worker & Automation Scheduler Capabilities: - CLI or strictly token-guarded HTTP execution (`X-Cron-Token` compared with `h |
| `backend/cron/periodic_accounting_reports.php` | `periodic_accounting_reports` | 6,148 B | 158 | Scheduled cPanel Cron Entry Point for HAMBAKTECH Weekly, Monthly & Yearly Accounting Reports and Automated Financial Shortage Detection Scans (Africa/Lagos time |
| `backend/cron/poll_pending_identity_orders.php` | `poll_pending_identity_orders` | 2,860 B | 82 | Scheduled cPanel Cron Entry Point to poll pending provider-async additional identity orders (NIN Validation, IPE Clearance, NIN Personalisation) against upstrea |

## Controllers (46 files in `backend/controllers/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/controllers/AcademyController.php` | `AcademyController` | 99,628 B | 2068 | HAMBAK TECH & SERVICES DIGITAL TRAINING ACADEMY Controller (Phase 1) Handles public course directory, privacy-preserving application & invitation activation, ca |
| `backend/controllers/AcademyLmsController.php` | `AcademyLmsController` | 146,648 B | 3053 | HAMBAK TECH ACADEMY (HTDA) — Complete Learning Management System Controller Covers: - Student LMS Portal (Curriculum/Lessons, Progress, Timetable, Attendance, P |
| `backend/controllers/AccountingController.php` | `AccountingController` | 35,514 B | 834 | REST API Controller for HAMBAKTECH Integrated Business Management & Accounting (11 Modules). |
| `backend/controllers/AdditionalServicesController.php` | `AdditionalServicesController` | 303,193 B | 5857 | Phase 4 — Verified Async NIMC Clearance, Validation, Personalisation, NPC Attestation & Delinking Controller Strictly isolates `identity_type = "ADDITIONAL"` wo |
| `backend/controllers/AdminController.php` | `AdminController` | 502,589 B | 9743 | Super Administrator Global Management Controller Real-time financial analytics, customer registry, staff RBAC, and gateway management |
| `backend/controllers/AdminOpsController.php` | `AdminOpsController` | 24,886 B | 589 | Private Admin NIN & BVN Operations API Controller. Strictly enforces server-side RBAC on every endpoint. Reuses the existing VerificationController, AdditionalS |
| `backend/controllers/AuthController.php` | `AuthController` | 103,346 B | 2175 | Authentication and User Account Management Controller |
| `backend/controllers/CmsController.php` | `CmsController` | 57,704 B | 1160 | Public Website, Branding & Content Management System Controller for HambakTech Enterprise |
| `backend/controllers/CustomerController.php` | `CustomerController` | 89,922 B | 1969 | Customer Dashboard Aggregator, Security, KYC, Documents, Store, Academy & Messages Controller |
| `backend/controllers/EnrolmentController.php` | `EnrolmentController` | 203,476 B | 4077 | Stage 4 — HAMBAK ENROLMENT CENTRE Controller Manages verified 2SureVerify manual NIN Enrolment workflows: - NIN Enrolment (Adult): bvn_enroll_adult -> /api/v1/b |
| `backend/controllers/HacosAiController.php` | `HacosAiController` | 15,273 B | 341 | HACOS Phase E — AI Employees, Providers, Models, Model Policies & Tool Registry Controller |
| `backend/controllers/HacosApiOpsController.php` | `HacosApiOpsController` | 6,124 B | 150 | Controller for HACOS Phase 5A — Developer Pricing, Outbound Webhooks, AI-Operated API Operations Dashboard & Developer Support Incidents. |
| `backend/controllers/HacosBillingCommercialController.php` | `HacosBillingCommercialController` | 6,244 B | 161 | HACOS Phase S — Billing, Usage & Commercial Management Controller. |
| `backend/controllers/HacosCommandCentreController.php` | `HacosCommandCentreController` | 8,564 B | 214 | HACOS Phase I — Chief of Staff & CEO Command Centre REST Controller |
| `backend/controllers/HacosCommercialController.php` | `HacosCommercialController` | 6,207 B | 143 | HACOS Phase F/G — Commercial AI Administration, Catalogue Sync, Cost Snapshots, Staff Model Assignment Workflow, Commercial Pricing & Customer API Safeguard RES |
| `backend/controllers/HacosController.php` | `HacosController` | 19,366 B | 304 | HACOS Phase C — Foundation REST Controller (`/api/v1/hacos/*`) |
| `backend/controllers/HacosCredentialAccessController.php` | `HacosCredentialAccessController` | 4,662 B | 109 | HACOS Phase AC-3 — CEO-Controlled Credential Access, Temporary Grants & MR CRIS Authority API. |
| `backend/controllers/HacosCustomerServiceController.php` | `HacosCustomerServiceController` | 2,694 B | 73 | HACOS Phase M — Customer Service Intelligence Controller |
| `backend/controllers/HacosDepartmentWorkflowController.php` | `HacosDepartmentWorkflowController` | 3,075 B | 82 | HACOS Phase K — Department Workflows & 40 Canonical Position Templates Controller |
| `backend/controllers/HacosDevPortalController.php` | `HacosDevPortalController` | 4,782 B | 140 | HACOS Phase R — Customer Developer Portal Controller. OpenAPI 3.1 document is public read-only; portal self-service routes require authenticated customer JWT. |
| `backend/controllers/HacosDeveloperController.php` | `HacosDeveloperController` | 11,888 B | 240 | HACOS Phase O — Software Development Department REST Controller (`/api/v1/hacos/developer/*`) |
| `backend/controllers/HacosFinanceController.php` | `HacosFinanceController` | 2,552 B | 73 | HACOS Phase N — Finance & Reconciliation Governance Controller |
| `backend/controllers/HacosGovernanceController.php` | `HacosGovernanceController` | 8,870 B | 202 | HACOS Phase E — Human/CEO Approvals, AI Budgets, Usage Logs & Performance Analytics Controller |
| `backend/controllers/HacosIdentityController.php` | `HacosIdentityController` | 7,834 B | 209 | HACOS Phase D — Identity, CEO Governance, Role & Permission Control, Session Security Controller |
| `backend/controllers/HacosIntegrationsController.php` | `HacosIntegrationsController` | 5,532 B | 131 | HACOS Phase L — Business Integration Adapters Controller |
| `backend/controllers/HacosKnowledgeController.php` | `HacosKnowledgeController` | 7,546 B | 187 | HACOS Phase H — Corporate Knowledge Repository REST Controller |
| `backend/controllers/HacosOperationsController.php` | `HacosOperationsController` | 3,770 B | 99 | HACOS Phase X — Production Operations & Continuous Improvement REST Controller |
| `backend/controllers/HacosOrgController.php` | `HacosOrgController` | 4,443 B | 114 | HACOS Phase E — Organisation Management REST Controller (`/api/v1/hacos/org/*`) |
| `backend/controllers/HacosReportingAutomationController.php` | `HacosReportingAutomationController` | 4,852 B | 121 | HACOS Phase T — Reporting, Schedules & Automation REST Controller |
| `backend/controllers/HacosResilienceController.php` | `HacosResilienceController` | 2,693 B | 76 | HACOS Phase V — Performance, Reliability & Resilience REST Controller |
| `backend/controllers/HacosScaleMultiTenantController.php` | `HacosScaleMultiTenantController` | 4,563 B | 110 | HACOS Phase Y — Scale, Multi-Tenant, Multi-Country, Multi-Currency & Mobile Readiness REST Controller |
| `backend/controllers/HacosSecurityComplianceController.php` | `HacosSecurityComplianceController` | 3,865 B | 99 | HACOS Phase U — Security, Privacy & Compliance REST Controller |
| `backend/controllers/HacosTaskProjectController.php` | `HacosTaskProjectController` | 4,592 B | 121 | HACOS Phase J — Projects, DAG Tasks & Execution Runs REST Controller |
| `backend/controllers/HambakManualController.php` | `HambakManualController` | 175,588 B | 3798 | Unified Service Routing Configuration & HAMBAK MANUAL Fulfilment Desk Controller (Phase 5B) Enforces strict RBAC separation: - routing_config           -> servi |
| `backend/controllers/ModificationController.php` | `ModificationController` | 245,273 B | 4860 | Stage 3 — Sovereign Manual NIN & BVN Modification Controller Strictly isolates NIN Modification and BVN Modification across service listing, input validation, d |
| `backend/controllers/NecoNceeController.php` | `NecoNceeController` | 265,822 B | 5701 | NECO National Common Entrance Examination (NCEE) Registration Controller (Phase 1) Phase 1 Scope: - Examination session, Unity College & Exam Centre configurati |
| `backend/controllers/NotificationController.php` | `NotificationController` | 34,078 B | 795 | Comprehensive Notification, Broadcast & Announcement Administration Controller |
| `backend/controllers/PrintingController.php` | `PrintingController` | 116,065 B | 2472 | Production Controller for Printing & Document Services Module Integrates cleanly with existing Auth, Wallet, Payment Adapters, Uploaded Documents & Notification |
| `backend/controllers/PublicApiGatewayController.php` | `PublicApiGatewayController` | 3,401 B | 88 | HACOS Phase Q — Inbound Public API Gateway Consumer & Admin Governance Controller. Consumer routes under `/api/v1/public/*` NEVER call Auth::requireAuth() (huma |
| `backend/controllers/ReferralController.php` | `ReferralController` | 61,010 B | 1313 | Referral & Rewards Engine, Transaction PIN Governance, MFA & Session Security Controller |
| `backend/controllers/SettingsController.php` | `SettingsController` | 32,490 B | 588 | Unified Global Settings Management Controller Reconciles and manages all 22 required administration categories with MySQL persistence. |
| `backend/controllers/SupportController.php` | `SupportController` | 37,533 B | 850 | Enterprise Support & Help Centre Controller Real-time customer ticketing, staff assignment, internal notes, attachments, and status tracking |
| `backend/controllers/SystemController.php` | `SystemController` | 14,170 B | 375 | System Health, Schema Sync, Diagnostics, Public Rates & cPanel Controller |
| `backend/controllers/TelecomController.php` | `TelecomController` | 349,659 B | 7310 | Production Telecommunications & VTU Controller Target: cPanel PHP 8.2+ / MySQL 8.x |
| `backend/controllers/VerificationController.php` | `VerificationController` | 207,934 B | 3974 | Sovereign Identity Verification & Modification Controller Supports Veripine and 2SureVerify Providers with atomic debit, honest provider checks & auto-refund |
| `backend/controllers/WalletController.php` | `WalletController` | 249,651 B | 4862 | Production Financial Settlement & Wallet Management Controller Target: PHP 8.2+ / MySQL 8.x |

## Core Business Services (58 files in `backend/services/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/services/AcademyLmsService.php` | `AcademyLmsService` | 27,863 B | 616 | Core LMS Domain Engine for HAMBAK Tech Academy (HTDA): - Confined private storage for lesson materials, assessment submissions, and tuition proofs - Tuition inv |
| `backend/services/AcademyPdfService.php` | `AcademyPdfService` | 14,630 B | 307 | Pure-PHP Spec-Compliant PDF 1.4 Generator for HTDA Official Certificates & Tuition Receipts. Zero external library dependencies; uses Helvetica & Helvetica-Bold |
| `backend/services/AcademyService.php` | `AcademyService` | 35,724 B | 804 | HAMBAK TECH & SERVICES DIGITAL TRAINING ACADEMY Service Manages the 12 official courses, official academy defaults, age checks, and ID/Reference generators. |
| `backend/services/AccountingBiService.php` | `AccountingBiService` | 60,572 B | 1172 | Unified Business Intelligence, Service & Provider Profitability, Automated Shortage Detection, Periodic Email Reporting (Daily/Weekly/Monthly/Yearly), and Formu |
| `backend/services/AccountingReconciliationService.php` | `AccountingReconciliationService` | 59,839 B | 1199 | Non-Destructive Full Financial Reconciliation (A–J), Accounting Integrity Validator, and Auditable Controlled Accounting Adjustment Engine (Prompt 2). Strictly  |
| `backend/services/AccountingService.php` | `AccountingService` | 214,639 B | 3701 | Integrated Business Management & Double-Perspective Accounting Engine for HAMBAKTECH. Connects existing MySQL website transactions/wallets/orders with physical  |
| `backend/services/AdminAuditService.php` | `AdminAuditService` | 12,096 B | 306 | Phase 7E — Centralized Append-Only Administrative & Security Audit Logger Guarantees: - Append-only INSERT semantics against audit_logs (never exposes UPDATE/DE |
| `backend/services/AdminOpsContext.php` | `AdminOpsContext` | 4,894 B | 145 | Request-scoped execution context separating CUSTOMER transactions from ADMIN_INTERNAL transactions. Defaults to CUSTOMER on every request. Only AdminOpsControll |
| `backend/services/AdminOpsDailyReportService.php` | `AdminOpsDailyReportService` | 26,668 B | 459 | Automated Daily 10:00 PM Africa/Lagos Admin NIN & BVN Operations Accounting Email Service. - Uses existing platform MailService (zero duplicated SMTP transport) |
| `backend/services/AdminOpsWalletService.php` | `AdminOpsWalletService` | 89,214 B | 1782 | Isolated Admin NIN & BVN Operations Wallet, Manual Funding Approval & Cost-Mode Ledger Engine. Strictly independent from customer wallets (`wallets`, `wallet_le |
| `backend/services/AnnouncementEmailService.php` | `AnnouncementEmailService` | 34,968 B | 781 | Customer Announcement Email Delivery, Audience Targeting, Deduplication & In-App Sync Service Sender Name : HAMBAKTECH Support From        : notification@hambak |
| `backend/services/AuditService.php` | `AuditService` | 1,553 B | 52 | @deprecated Legacy v1 Prisma audit logger — quarantined in Phase 7E. Active append-only audit logging uses HambakTech\Services\AdminAuditService. |
| `backend/services/AuthService.php` | `AuthService` | 915 B | 29 | @deprecated Legacy v1 Prisma authentication service — quarantined in Phase 7E. Active authentication runs through HambakTech\Controllers\AuthController. |
| `backend/services/AvailabilityNotificationService.php` | `AvailabilityNotificationService` | 102,168 B | 2017 | HAMBAK — Automatic Service Availability Notification Engine. Integrates directly with: - ServiceAvailabilityService (availability transitions & provider health) |
| `backend/services/BaseProviderAdapter.php` | `BaseProviderAdapter` | 11,268 B | 356 | Base Integration Provider Adapter Provides reusable HTTP communication, credential decryption, transaction logging, and standard response transformations. |
| `backend/services/CustomerNotificationDispatcher.php` | `CustomerNotificationDispatcher` | 31,570 B | 727 | Unified Phase 6E Customer Lifecycle Notification Dispatcher. Centralizes customer notifications across: - `notifications` (in-app notification bell) - `customer |
| `backend/services/CustomerSupportAssistantService.php` | `CustomerSupportAssistantService` | 56,816 B | 1003 | HAMBAK Support & Customer Care Service. Grounded strictly in: - Published, customer_approved, public, non-expired knowledge documents - Live safe retail catalog |
| `backend/services/DashboardConfigService.php` | `DashboardConfigService` | 50,240 B | 931 | Central Role Catalog, Dashboard Assignment, and Draft/Preview/Publish Dashboard Configuration Service |
| `backend/services/EmailService.php` | `EmailService` | 140,215 B | 2522 | Centralized Transactional Email Service Manages SMTP configuration, template rendering, and delivery auditing via CommunicationDelivery. |
| `backend/services/FootprintService.php` | `FootprintService` | 10,258 B | 286 | Centralized Enterprise Activity Monitoring & Security Audit Trail Engine Records all user/customer/visitor/service transactions securely in MySQL. |
| `backend/services/FulfilmentRouterService.php` | `FulfilmentRouterService` | 81,562 B | 1707 | Unified Service Routing & Fulfilment Engine (Phase 3) Central decision engine governing: 1. Resolving per-SKU fulfilment_mode ('provider_instant' \| 'provider_a |
| `backend/services/IdentityNormalizationService.php` | `IdentityNormalizationService` | 17,068 B | 444 | Canonical identity payload unwrapping, date normalization, and KYC comparison across 2SureVerify, Veripine, NIN, and BVN verification responses. |
| `backend/services/KycService.php` | `KycService` | 1,468 B | 49 | @deprecated Legacy v1 Prisma KYC service — quarantined in Phase 7E. Active KYC workflows run through HambakTech\Controllers\CustomerController and AdminControll |
| `backend/services/MailService.php` | `MailService` | 38,994 B | 797 | Transactional Email & OTP Delivery Service Dispatches secure verification tokens, OTP alerts, and notifications via SMTP sockets. |
| `backend/services/ManualCostAndAuditService.php` | `ManualCostAndAuditService` | 51,726 B | 1116 | HAMBAK TECH & SERVICES — Confidential Manual Internal Cost Management, Dual Margin Computation, Immutable Cost Audit Trails, and Read-Only External Provider Pri |
| `backend/services/MfaService.php` | `MfaService` | 22,375 B | 480 | Multi-Factor Authentication Engine (Email OTP + RFC-6238 TOTP Authenticator + Recovery Codes) |
| `backend/services/NecoAdminFulfilmentService.php` | `NecoAdminFulfilmentService` | 106,540 B | 2291 | Methods: `decodeServiceException()`, `canViewFinancialCosts()`, `isSeniorApprover()`, `csvSafeCell()`, `listQueue()`, `getBatchDetail()` |
| `backend/services/NecoCustomerTrackingService.php` | `NecoCustomerTrackingService` | 39,237 B | 816 | NECO NCEE Registration Project — Phase 6: Customer & School Tracking, Secure Document Downloads (Single, Multi-Select & Batch ZIP) and Notification History. Str |
| `backend/services/NecoExcelParserService.php` | `NecoExcelParserService` | 33,548 B | 761 | Pure-PHP .xlsx & .csv Import Template Generator and Hardened Parser (Phase 3). Zero Composer/Node dependencies — executes cleanly on cPanel PHP 8.1+ using built |
| `backend/services/NecoNotificationService.php` | `NecoNotificationService` | 16,372 B | 368 | NECO NCEE Registration Project — Phase 6: Lifecycle Notification Helper Strictly reuses HAMBAK's existing `CustomerNotificationDispatcher` (in-app `notification |
| `backend/services/NecoPaymentService.php` | `NecoPaymentService` | 98,807 B | 2067 | Methods: `decodeFailure()`, `sanitizeRoutingSnapshot()`, `resolvePricing()`, `checkCandidateEligibility()`, `buildCustomerReceipt()`, `quoteIndividual()` |
| `backend/services/NecoValidationService.php` | `NecoValidationService` | 30,456 B | 660 | Centralized NECO NCEE Candidate Validation, Normalization & Formula Safety Service. Shared across individual, manual bulk row entry, Excel/CSV import, and passp |
| `backend/services/NimcPartnerAdapter.php` | `NimcPartnerAdapter` | 10,053 B | 241 | NIMC Verified Enterprise Partner Desk Adapter Implements national identity verification, tracking ID lookups, pre-enrolment validation, and digital identity sli |
| `backend/services/PinSecurityService.php` | `PinSecurityService` | 34,627 B | 775 | Centralized Compulsory Transaction PIN Policy, Verification, Lockout & OTP Recovery Engine |
| `backend/services/PinService.php` | `PinService` | 1,738 B | 54 | @deprecated Legacy v1 Prisma PIN service — quarantined in Phase 7E. Active transaction PIN workflows run through HambakTech\Controllers\AuthController and Refer |
| `backend/services/PricingSafeguardService.php` | `PricingSafeguardService` | 56,558 B | 1188 | Central Pre-Debit Financial Loss Prevention & Service Pricing Governance Engine Guarantees: 1. Separates customer_price (selling price), external provider_cost  |
| `backend/services/PrintingService.php` | `PrintingService` | 22,449 B | 518 | Production Business Logic, Pricing Engine, Confidentiality Guard & Notifications for HAMBAK TECH & SERVICES — Printing & Document Services Module. |
| `backend/services/ProviderCostExtractor.php` | `ProviderCostExtractor` | 13,206 B | 282 | Extracts documented upstream provider costs and separates: 1. Customer selling price 2. External provider wholesale cost 3. Internal HAMBAK fulfilment cost 4. H |
| `backend/services/ProviderManager.php` | `ProviderManager` | 62,269 B | 1385 | Enterprise Provider Manager & Routing Engine Directs service fulfillment to the appropriate vendor adapter, performs health checks, resolves dynamic tariffs, an |
| `backend/services/ProviderResponseSanitizer.php` | `ProviderResponseSanitizer` | 7,584 B | 201 | Redacts sensitive secrets, authorization headers, payment credentials, full identity numbers, oversized base64/binary payloads, and executable content from stor |
| `backend/services/RandaAdapter.php` | `RandaAdapter` | 26,859 B | 698 | RandaVerify Identity & Official Slip Provider Adapter (Production PHP) Provider: RandaVerify (https://randaverify.com \| https://docs.randaverify.com) API Base: |
| `backend/services/ReferralEngineService.php` | `ReferralEngineService` | 88,328 B | 1819 | Enterprise Referral Attribution, Configurable Reward/Points Engine, Anti-Fraud Guard, Profit-Safe Settlement Hold, Wallet Conversion, Bank Withdrawal & Report # |
| `backend/services/RefundGuardService.php` | `RefundGuardService` | 28,408 B | 676 | Atomic Refund & Reversal Mutual-Exclusion Guard. Prevents cross-prefix duplicate refunds (REFUND_, REFUND_WH_, REFUND_VQ_, REFUND_VT_, MREF_, PRT_REF_), blocks  |
| `backend/services/ResultDocumentService.php` | `ResultDocumentService` | 175,360 B | 3883 | Secure Provider-Issued, Manual Result & Supporting Document Foundation (Phase 6B) Responsibilities: - Resolve isolated, private storage roots outside public web |
| `backend/services/SecurityControlService.php` | `SecurityControlService` | 55,779 B | 1203 | Centralized Enterprise Security Enforcement Engine: - Server-backed Session Tracking, Idle Timeouts, Concurrent Limits & Revocation - Super Admin & Admin MFA (E |
| `backend/services/ServiceAvailabilityService.php` | `ServiceAvailabilityService` | 77,568 B | 1645 | Centralized Service Availability, Provider Health & Customer Visibility Engine Enforces the 5-gate customer visibility rule: 1. Administrative status is ACTIVE  |
| `backend/services/ServiceCatalogService.php` | `ServiceCatalogService` | 31,902 B | 674 | Service Catalog Business Logic Service |
| `backend/services/ServiceProviderAdapterInterface.php` | `ServiceProviderAdapterInterface` | 3,570 B | 109 | Universal Integration Provider Adapter Interface Enforces decoupling between the core order engine and external service providers. All third-party fulfillment v |
| `backend/services/SmsService.php` | `SmsService` | 9,630 B | 267 | Transactional & OTP SMS Delivery Service (Termii Integration) Dispatches SMS alerts and redacted-log OTP messages without fabricating delivery. |
| `backend/services/SmtpTransport.php` | `SmtpTransport` | 14,911 B | 402 | RFC 5321 / RFC 2822 Native SMTP Socket Transport Pure PHP implementation supporting SSL, TLS/STARTTLS, AUTH LOGIN/PLAIN. |
| `backend/services/StatusNormalizationService.php` | `StatusNormalizationService` | 9,480 B | 233 | Canonical HAMBAK normalized status vocabulary, provider status mapping, terminal-state protections, and customer/admin status DTO helpers. |
| `backend/services/TwoSureVerifyAdapter.php` | `TwoSureVerifyAdapter` | 45,124 B | 1114 | Methods: `getCode()`, `getName()`, `getCategory()`, `getEnvironment()`, `isLive()`, `getSupportedServices()` |
| `backend/services/UlamadataAdapter.php` | `UlamadataAdapter` | 18,035 B | 508 | Ulamadata Telecom & VTU Integration Provider Adapter Provider: Ulamadata / Hambak Tech & Services Base URL: https://ulamadata.ng/api Authentication: Authorizati |
| `backend/services/VeripineAdapter.php` | `VeripineAdapter` | 35,628 B | 754 | Veripine Identity Provider Adapter (Production PHP) Provider: Veripine NIN/BVN Verification (https://veripine.com/api) Verified Capabilities: - NIN Verification |
| `backend/services/VtpassAdapter.php` | `VtpassAdapter` | 3,843 B | 106 | Enterprise VTpass Integration Provider Adapter Implements ServiceProviderAdapterInterface for ProviderManager compatibility. |
| `backend/services/VtuProviderAdapter.php` | `VtuProviderAdapter` | 14,348 B | 329 | Telecom & VTU Carrier Gateway Adapter Implements automated airtime top-up, data bundle activation, network detection, and vendor balance monitoring. |
| `backend/services/WalletService.php` | `WalletService` | 35,698 B | 813 | High-Integrity Financial Settlement Engine Guarantees ACID compliance, SELECT ... FOR UPDATE row-level locking, negative balance prevention, idempotency, and im |
| `backend/services/WebPushService.php` | `WebPushService` | 30,605 B | 722 | HAMBAK — Pure PHP 8.3 Web Push Engine (RFC 8291 aes128gcm + RFC 8292 VAPID ES256). - Zero external Composer dependencies (uses native OpenSSL prime256v1, HKDF,  |

## HOCOS AI Operating System Services (39 files in `backend/services/Hacos/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/services/Hacos/AiProviderGateway.php` | `AiProviderGateway` | 60,915 B | 1194 | HACOS Phase F — Unified Multi-Provider AI Gateway & Runware Execution Pipeline. Enforces: 1. Request validation & capability verification (zero unverified provi |
| `backend/services/Hacos/HacosAiEmployeeService.php` | `HacosAiEmployeeService` | 45,372 B | 873 | HACOS Phase E — Managed Non-Human AI Employees, Lifecycle State Machine, Permissions & Controlled Task Runs. Security Guarantees: - AI Employees NEVER create `u |
| `backend/services/Hacos/HacosAiProviderService.php` | `HacosAiProviderService` | 64,346 B | 1283 | HACOS Phase E — Multi-Provider AI Registry, Model Registry & Department Model Policies. Security Guarantees: - Provider API keys are encrypted via AEAD/HKDF Enc |
| `backend/services/Hacos/HacosApiOpsService.php` | `HacosApiOpsService` | 40,306 B | 774 | HACOS Phase 5 Addition — AI-Operated API Management, Automated Error Detection, 12-Step Diagnosis & Resolution Workflow, Controlled Low-Risk Auto-Repair, Strict |
| `backend/services/Hacos/HacosApprovalService.php` | `HacosApprovalService` | 60,302 B | 1118 | HACOS Phase E — Human / CEO Governance Approval Workflows & Hard-Blocked AI Guardrails. Security Guarantees: - Strict anti-self-approval: requester CANNOT appro |
| `backend/services/Hacos/HacosBillingCommercialService.php` | `HacosBillingCommercialService` | 19,766 B | 364 | HACOS Phase S — Billing, Usage & Commercial Management Service. Financial Source-of-Truth Guarantee: - ZERO duplicate wallet or ledger tables. - Live wallet set |
| `backend/services/Hacos/HacosBudgetUsageService.php` | `HacosBudgetUsageService` | 86,470 B | 1711 | HACOS Phase E — AI Budgets, Hard-Stop Enforcement, Usage Ledger & Performance Analytics. Guarantees: - Tracks spend caps across global, department, ai_employee, |
| `backend/services/Hacos/HacosBusinessIntegrationService.php` | `HacosBusinessIntegrationService` | 14,398 B | 274 | HACOS Phase L — Read-Only Business Integration Adapters & Approval-Gated Action Proposals. Strictly zero duplicated transaction or wallet ledgers; reads directl |
| `backend/services/Hacos/HacosCommandCentreService.php` | `HacosCommandCentreService` | 161,096 B | 2588 | HACOS Phase I — Chief of Staff & CEO Command Centre Service. Implements all 12 Appendix A Executive Overview Widgets, Grounded Chief of Staff Advisor with Citat |
| `backend/services/Hacos/HacosCommercialService.php` | `HacosCommercialService` | 104,449 B | 2019 | HACOS Phase F/G — Live Provider Catalogue Sync, Immutable Cost Snapshots, Guided Internal Staff/Department/AI Model Assignments, Commercial Customer Pricing Eng |
| `backend/services/Hacos/HacosCosAttachmentService.php` | `HacosCosAttachmentService` | 65,241 B | 1354 | Secure Private Attachment Processing, Safe Archive Inventory, SSRF-Safe Link Preview, and Server-Side Speech-to-Text Dispatch for the existing CEO–Chief of Staf |
| `backend/services/Hacos/HacosCosResponseEngine.php` | `HacosCosResponseEngine` | 162,129 B | 2378 | Professional Executive & Technical Response Engine for the existing HOCOS Chief of Staff. Guarantees: - Zero fabricated metrics: distinguishes human employees,  |
| `backend/services/Hacos/HacosCredentialAccessService.php` | `HacosCredentialAccessService` | 52,322 B | 1168 | Methods: `isMrCrisIdentity()`, `getMrCrisProfile()`, `expireOverdueRecords()`, `getOverview()`, `createRequest()`, `decideRequest()` |
| `backend/services/Hacos/HacosCustomerServiceIntelligenceService.php` | `HacosCustomerServiceIntelligenceService` | 20,163 B | 370 | HACOS Phase M — Customer Service Intelligence, Grounded Triage & Human-Approved Reply Dispatch. |
| `backend/services/Hacos/HacosDepartmentWorkflowService.php` | `HacosDepartmentWorkflowService` | 18,452 B | 351 | HACOS Phase K — Department Workflows & 40 Canonical Position Templates across 12 Departments. |
| `backend/services/Hacos/HacosDevPortalService.php` | `HacosDevPortalService` | 30,413 B | 572 | HACOS Phase R — Customer Developer Portal & OpenAPI 3.1 Specification Service. Strictly isolated to authenticated customers managing THEIR OWN sandbox apps, key |
| `backend/services/Hacos/HacosDeveloperPricingService.php` | `HacosDeveloperPricingService` | 20,147 B | 393 | HACOS Phase 5A — Separate Developer API Pricing System. Guarantees: - Completely separated from retail customer pricing tables (read-only snapshot links). - NEV |
| `backend/services/Hacos/HacosDeveloperWorkforceService.php` | `HacosDeveloperWorkforceService` | 55,260 B | 1169 | HACOS Developer Workforce — Grounded System Knowledge, Source Code Intelligence, Production/Staging Topology, 16-Step Task Execution, Escalation Governance & Qu |
| `backend/services/Hacos/HacosEngineeringService.php` | `HacosEngineeringService` | 62,884 B | 1306 | HACOS Phase O — Software Development Department Engineering Capabilities: - 12 Configurable Engineering Roles mapped cleanly to DEV & canonical templates - 10 E |
| `backend/services/Hacos/HacosFeatureFlagService.php` | `HacosFeatureFlagService` | 23,602 B | 579 | HACOS Phase C — Master Kill Switch, Subsection Flags & Immutable Future-Phase Guard |
| `backend/services/Hacos/HacosFinanceService.php` | `HacosFinanceService` | 13,500 B | 255 | HACOS Phase N — Finance & Reconciliation Governance Service. Integrates directly with authoritative `AccountingReconciliationService` and `HacosBudgetUsageServi |
| `backend/services/Hacos/HacosFoundationService.php` | `HacosFoundationService` | 34,263 B | 757 | HACOS Phase C — Foundation Data, Organization, Governance & Hash-Chained Audit Service Guarantees: - Zero fake or placeholder AI employee counts, model telemetr |
| `backend/services/Hacos/HacosIdentityService.php` | `HacosIdentityService` | 62,606 B | 1407 | HACOS Phase D — Identity Directory, CEO Governance, Scoped Role & Permission Overrides, Session Security Enforcement, Non-Login AI Identity Registry & Change Hi |
| `backend/services/Hacos/HacosKnowledgeService.php` | `HacosKnowledgeService` | 98,746 B | 2078 | HACOS Phase H — Corporate Knowledge Repository, Ingestion & Extraction Pipeline, Versioning, Governance Approval, Expiry/Conflict Detection, Prompt-Injection Sa |
| `backend/services/Hacos/HacosLiveAuditRouter.php` | `HacosLiveAuditRouter` | 20,472 B | 357 | Proportional intent-based live production audit router for the HOCOS Chief of Staff. Guarantees: - Only runs checks proportional to the CEO's actual question (n |
| `backend/services/Hacos/HacosNotificationService.php` | `HacosNotificationService` | 20,041 B | 442 | HACOS Phase AA — Multi-Channel Governance Notification Engine. Dispatches real notifications across: 1. In-App Notification Center (`notifications` table) 2. Em |
| `backend/services/Hacos/HacosOperationsService.php` | `HacosOperationsService` | 30,681 B | 591 | HACOS Phase X — Production Operations & Continuous Improvement Service Enforces: - Incident management (SEV-1/SEV-2 cannot resolve/close without linked postmort |
| `backend/services/Hacos/HacosOrgService.php` | `HacosOrgService` | 45,322 B | 975 | HACOS Phase E — Organisation Management: Departments (create/edit/enable/disable/hierarchy), Positions (with cycle prevention), Human Employees (CRUD/link/suspe |
| `backend/services/Hacos/HacosOutboundProviderService.php` | `HacosOutboundProviderService` | 53,645 B | 1060 | HACOS Phase P — Outbound External Provider Integrations Service. Security & Architectural Guarantees: - Outbound-only boundary (strictly separated from Phase Q  |
| `backend/services/Hacos/HacosPermissionService.php` | `HacosPermissionService` | 42,293 B | 1067 | HACOS Phase C + D — Central Server-Side Identity, CEO Governance, Role & RBAC Resolution Engine Security Guarantees: - Denies all portal roles (customer, studen |
| `backend/services/Hacos/HacosPublicApiService.php` | `HacosPublicApiService` | 87,209 B | 1682 | HACOS Phase Q — Inbound Public API Gateway Service. Security & Boundary Guarantees: - Strictly serves approved external endpoints under `/api/v1/public/*` ONLY. |
| `backend/services/Hacos/HacosReportingAutomationService.php` | `HacosReportingAutomationService` | 60,267 B | 1151 | HACOS Phase T — Reporting, Schedules, Workflow Automation & Dead-Letter Governance Guarantees: - Zero duplicate finance, wallet, transaction, customer, or task  |
| `backend/services/Hacos/HacosResilienceService.php` | `HacosResilienceService` | 15,742 B | 352 | HACOS Phase V — Performance, Reliability & Resilience Service Capabilities: - Provider circuit-breaker state inspection & bounded transitions (closed / open / h |
| `backend/services/Hacos/HacosScaleMultiTenantService.php` | `HacosScaleMultiTenantService` | 57,857 B | 1169 | HACOS Phase Y — Scale, Multi-Tenant Isolation, Multi-Country, Multi-Currency, Mobile & Service Expansion Engine Guarantees: - Hierarchy: Platform -> Tenant/Orga |
| `backend/services/Hacos/HacosSecretReferenceService.php` | `HacosSecretReferenceService` | 11,194 B | 267 | Read-only secret reference & configuration metadata registry for HOCOS. SECURITY CONTRACT: - NEVER returns raw secret values, passwords, bearer tokens, API keys |
| `backend/services/Hacos/HacosSecurityComplianceService.php` | `HacosSecurityComplianceService` | 40,648 B | 818 | HACOS Phase U — Security, Privacy & Compliance Hardening Service Guarantees: - Zero duplicate users, wallets, wallet_ledger, transactions, approvals, or audit t |
| `backend/services/Hacos/HacosTaskProjectService.php` | `HacosTaskProjectService` | 54,047 B | 1042 | HACOS Phase J — Central Task & Project Execution Engine. Guarantees: - DAG dependency cycle detection (DEPENDENCY_CYCLE_DETECTED) - Dependency completion gating |
| `backend/services/Hacos/HacosToolRegistryService.php` | `HacosToolRegistryService` | 28,653 B | 508 | HACOS Phase E — AI Tool Registry, Allowlist Assignments & Governed Tool Execution. Security Guarantees: - Tools explicitly classify risk (`low\|medium\|high\|cr |
| `backend/services/Hacos/HacosWebhookService.php` | `HacosWebhookService` | 21,702 B | 504 | HACOS Phase 5A — Secure Outbound Developer Webhooks Service. Security & Reliability Guarantees: - HTTPS-only URLs with strict SSRF blocklist (blocks loopback, R |

## Error Handling & Logging Conventions
- Standard JSON responses via `HambakTech\Core\Response::success()` and `Response::error($msg, $status, $errors, $code)`.
- **Critical HTTP status rule:** Reserve HTTP `401` strictly for missing/expired/invalid **login sessions** (`SESSION_EXPIRED` / `UNAUTHORIZED`). Return HTTP `422` (`INVALID_PIN`) for wrong Transaction PINs and HTTP `400` (`INVALID_OTP`) for wrong OTP codes so the frontend never logs users out on a PIN typo.
- Private exception details logged via `Security::logPrivateError()`; customer-facing errors scrubbed via `Security::sanitizeCustomerError()` and frontend `sanitizeClientFacingError()` to prevent leaking provider names, merchant balances, SQL traces, or API keys.


---

# 04 — Frontend Architecture

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Tech Stack & Build Pipeline `[CODE-VERIFIED]`
- **Framework:** React + TypeScript + Vite (`vite.config.ts`) + Tailwind CSS v4 (`@tailwindcss/vite`).
- **PWA:** `vite-plugin-pwa` with custom service worker (`src/sw.ts` → `dist/sw.js`), `manifest.webmanifest`, `offline.html`, and precaching.
- **Scripts:** `{"dev": "tsx server.ts", "build": "NODE_ENV=production vite build", "preview": "vite preview", "start": "node server.ts", "clean": "rm -rf dist server.js", "lint": "tsc --noEmit"}`
- **Runtime Dependencies:** `@google/genai`, `@tailwindcss/vite`, `@types/bcryptjs`, `@types/canvas-confetti`, `@types/cors`, `@types/nodemailer`, `@types/qrcode`, `@vitejs/plugin-react`, `bcryptjs`, `canvas-confetti`, `cors`, `dotenv`, `express`, `jspdf`, `lucide-react`, `motion`, `nodemailer`, `qrcode`, `react`, `react-dom`, `vite`
- **Dev Dependencies:** `@types/express`, `@types/node`, `@types/react`, `@types/react-dom`, `autoprefixer`, `esbuild`, `tailwindcss`, `tsx`, `typescript`, `vite-plugin-pwa`
- **Production Build:** `npm run build` outputs hashed bundles into `dist/assets/` plus `dist/index.html` and `dist/sw.js`. Note: upload new `dist/assets/*` chunks **before** uploading `dist/index.html` so users never hit 404 chunk errors during deployment.

## Critical Frontend Modules
- **`src/lib/api.ts`** (~9,367 lines): Central typed HTTP client with bearer token injection, request timeout/abort handling, idempotency headers (`X-Idempotency-Key`), customer-safe error sanitization, `shouldHandleSessionExpiry()` (explicitly excludes all PIN/OTP endpoints and `INVALID_PIN`/`INVALID_OTP`/`PIN_LOCKED` codes from logout redirects), and `hambak:pin-setup-required` / `hambak:email-verification-required` / `hambak:session-expired` events.
- **`src/context/AuthContext.tsx`**: Global auth session state, token hydration, `/api/auth/me` refresh, idle timeout, and `hambak:session-expired` listener.
- **`src/components/customer/TransactionPinModal.tsx`**: Reusable keypad modal across all 11 transactional modules (`TelecomPage`, `NinServicesPage`, `ModificationSection`, `EnrolmentSection`, `AdditionalServicesSection`, `PrintingServicesPage`, `DigitalServicesPage`, `ReferralCentrePage`, `NecoPaymentCheckoutModal`, etc.). Includes inline Forgot PIN email OTP reset and professional error alerts (`Incorrect Transaction PIN`, `Transaction PIN Locked`, `Unable to Verify PIN`).
- **`src/components/customer/AdditionalServicesSection.tsx`**: Dynamic provider-category selector (`Clearance Category`, `Validation Type`, `Personalisation Slip Type`, `Modification Category`, `Service Mode`) keyed to active/override provider (`2sureverify` vs `thegreendome` vs `hambak_manual`).
- **`src/components/customer/NinServicesPage.tsx`** & **`IdentitySlipModal.tsx`**: NIN/BVN instant verification, Demographic Search, PDF/official slip rendering, download, and print.
- **`src/pages/admin/hacos/HacosWorkspace.tsx`**: Full 25-page HOCOS Executive & AI Staff console (Overview, Command Centre, Knowledge Repository, Approvals, AI Employees, AI Providers, AI Tools, Budgets, Org, Departments, Tasks, Finance, Operations, CS, Developer Workforce, Commercial, Reports, Security & Compliance, Resilience, Multi-Tenant, Settings).
- **`src/components/admin/accounting/BusinessManagementAccounting.tsx`**: Enterprise accounting, reconciliation, and BI views.
- **`android-app/`**: Android packaging wrapper pointing to the live web app.

## Complete `src/` Module Breakdown
- **`src/App.tsx/`** (1 files): `App.tsx`
- **`src/components/Navbar.tsx/`** (1 files): `Navbar.tsx`
- **`src/components/Phase9IntegrationQa.tsx/`** (1 files): `Phase9IntegrationQa.tsx`
- **`src/components/RootErrorBoundary.tsx/`** (1 files): `RootErrorBoundary.tsx`
- **`src/components/ThemeToggle.tsx/`** (1 files): `ThemeToggle.tsx`
- **`src/components/WalletModal.tsx/`** (1 files): `WalletModal.tsx`
- **`src/components/academy/`** (2 files): `StudentIdCardModal.tsx`, `StudentLmsWorkspace.tsx`
- **`src/components/admin/`** (62 files): `AcademyManagement.tsx`, `AdminKycManagement.tsx`, `AdminNinBvnOperationsSection.tsx`, `AdminOverview.tsx`, `AdminPrintingManagement.tsx`, `AdminReferralCentre.tsx`, `AdminSecurityPinManagement.tsx`, `AdminSupportManagement.tsx`, `AdminWithdrawalCentre.tsx`, `AuditLogsViewer.tsx`, `AvailabilityNotificationCentre.tsx`, `CustomerManagement.tsx`, `DashboardModuleManagement.tsx`, `DigitalServicesManagement.tsx`, `EmailTemplatesManagement.tsx`, `EnrolmentManagement.tsx`, `FootprintsManagement.tsx`, `GlobalSettingsManagement.tsx`, `HambakManualDashboard.tsx`, `LogoUploader.tsx`, `ManualFundingQueue.tsx`, `ManualProviderCostManagement.tsx`, `ModificationManagement.tsx`, `NecoAdminFulfilmentSection.tsx` *(+38 more)*
- **`src/components/cms/`** (1 files): `CmsStudioModal.tsx`
- **`src/components/common/`** (2 files): `BrandLogo.tsx`, `ResultAvailabilityBadge.tsx`
- **`src/components/customer/`** (59 files): `AcademyComingSoonPage.tsx`, `AdditionalInfoSubmissionSection.tsx`, `AdditionalServicesSection.tsx`, `CustomerDashboard.tsx`, `CustomerKycPage.tsx`, `CustomerLoginScreen.tsx`, `DashboardOverview.tsx`, `DedicatedUnverifiedNoticeCard.tsx`, `DigitalServicesPage.tsx`, `EmailVerificationScreen.tsx`, `EnrolmentSection.tsx`, `IdentitySlipModal.tsx`, `LiveNotificationToast.tsx`, `MandatoryPasswordResetModal.tsx`, `MandatoryPinSetupModal.tsx`, `MessagesPage.tsx`, `ModificationSection.tsx`, `NinServicesPage.tsx`, `NotificationsPage.tsx`, `OrdersPage.tsx`, `PrintingServicesPage.tsx`, `ProfilePage.tsx`, `ReferralCentrePage.tsx`, `ReportsComingSoonPage.tsx` *(+35 more)*
- **`src/components/developer/`** (2 files): `DeveloperPortalPage.tsx`, `DeveloperWebhooksAndIncidents.tsx`
- **`src/components/hacos/`** (20 files): `HacosApiOpsTab.tsx`, `HacosBreadcrumbs.tsx`, `HacosCommercialBillingTab.tsx`, `HacosConfirmDialog.tsx`, `HacosCosCameraModal.tsx`, `HacosCosChatComposer.tsx`, `HacosCosMessageItem.tsx`, `HacosCosProcessingSteps.tsx`, `HacosCredentialAccessPanel.tsx`, `HacosDataPanel.tsx`, `HacosDeveloperPricingPanel.tsx`, `HacosFuturePhaseBanner.tsx`, `HacosHeader.tsx`, `HacosPermissionGuard.tsx`, `HacosPublicGatewayTab.tsx`, `HacosSectionNav.tsx`, `HacosStateViews.tsx`, `HacosStatusBadge.tsx`, `HacosSummaryCards.tsx`, `SafeExecutiveMarkdown.tsx`
- **`src/components/instructor/`** (1 files): `InstructorDashboard.tsx`
- **`src/components/public/`** (16 files): `AboutPage.tsx`, `AcademyPage.tsx`, `AnnouncementsPage.tsx`, `AuthModal.tsx`, `ContactPage.tsx`, `FaqPage.tsx`, `Footer.tsx`, `HowItWorksPage.tsx`, `LandingPage.tsx`, `PrivacyPage.tsx`, `PublicNavbar.tsx`, `RatesCalculator.tsx`, `RefundPolicyPage.tsx`, `ServicesPage.tsx`, `StudentVerifyPage.tsx`, `TermsPage.tsx`
- **`src/components/pwa/`** (1 files): `InstallPromptSystem.tsx`
- **`src/context/AdminOpsWorkbenchContext.tsx/`** (1 files): `AdminOpsWorkbenchContext.tsx`
- **`src/context/AuthContext.tsx/`** (1 files): `AuthContext.tsx`
- **`src/context/CmsContext.tsx/`** (1 files): `CmsContext.tsx`
- **`src/context/ThemeContext.tsx/`** (1 files): `ThemeContext.tsx`
- **`src/data/nigeriaGeoData.ts/`** (1 files): `nigeriaGeoData.ts`
- **`src/hooks/usePWAInstall.ts/`** (1 files): `usePWAInstall.ts`
- **`src/lib/api.ts/`** (1 files): `api.ts`
- **`src/lib/avatar.ts/`** (1 files): `avatar.ts`
- **`src/lib/customerMessages.ts/`** (1 files): `customerMessages.ts`
- **`src/lib/hacos/`** (3 files): `api.ts`, `mediaPermissions.ts`, `permissions.ts`
- **`src/lib/idempotency.ts/`** (1 files): `idempotency.ts`
- **`src/lib/lazyWithRetry.ts/`** (1 files): `lazyWithRetry.ts`
- **`src/lib/manualPermissions.ts/`** (1 files): `manualPermissions.ts`
- **`src/lib/navigationHistory.ts/`** (1 files): `navigationHistory.ts`
- **`src/lib/notificationAlerts.ts/`** (1 files): `notificationAlerts.ts`
- **`src/lib/notificationSound.ts/`** (1 files): `notificationSound.ts`
- **`src/lib/pdfReport.ts/`** (1 files): `pdfReport.ts`
- **`src/lib/recoveryState.ts/`** (1 files): `recoveryState.ts`
- **`src/lib/resultFormat.ts/`** (1 files): `resultFormat.ts`
- **`src/lib/roles.ts/`** (1 files): `roles.ts`
- **`src/lib/startupDiagnostics.ts/`** (1 files): `startupDiagnostics.ts`
- **`src/main.tsx/`** (1 files): `main.tsx`
- **`src/pages/admin/`** (25 files): `HacosAiEmployeesPage.tsx`, `HacosAiProvidersPage.tsx`, `HacosAiToolsPage.tsx`, `HacosApprovalsPage.tsx`, `HacosAuditPreviewPanel.tsx`, `HacosBudgetsUsagePage.tsx`, `HacosCommandCentrePage.tsx`, `HacosCommercialPage.tsx`, `HacosCustomerServicePage.tsx`, `HacosDepartmentWorkflowsPage.tsx`, `HacosDeveloperWorkforcePage.tsx`, `HacosFinancePage.tsx`, `HacosIdentityPage.tsx`, `HacosIntegrationsPage.tsx`, `HacosKnowledgeRepositoryPage.tsx`, `HacosOperationsPage.tsx`, `HacosOrganizationPage.tsx`, `HacosOverviewPage.tsx`, `HacosPerformanceResiliencePage.tsx`, `HacosReportsAutomationPage.tsx`, `HacosScaleMultiTenantPage.tsx`, `HacosSecurityCompliancePage.tsx`, `HacosSettingsPage.tsx`, `HacosTasksProjectsPage.tsx` *(+1 more)*
- **`src/sw.ts/`** (1 files): `sw.ts`
- **`src/types.ts/`** (1 files): `types.ts`
- **`src/types/hacos/`** (1 files): `index.ts`


---

# 17 — Knowledge Changelog

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Version History

### `2026-12-19T04:25:28Z` — `workspace-refresh`
- **Live Audit:** `No (static only)`
- **Summary:** Files +0 / ~1 / -0 | Routes +0 / -0 | Tables +0 / -0 | EnvRefs +0 / -0

### `2026-12-19T04:24:56Z` — `workspace-refresh`
- **Live Audit:** `No (static only)`
- **Summary:** Files +8 / ~17 / -2 | Routes +0 / -0 | Tables +0 / -0 | EnvRefs +0 / -0

### `2026-12-19T02:52:46Z` — `workspace-refresh`
- **Live Audit:** `No (static only)`
- **Summary:** Files +19 / ~47 / -0 | Routes +16 / -0 | Tables +0 / -0 | EnvRefs +0 / -0

### `2026-12-19T01:32:07Z` — `workspace+ac3-pending-deploy`
- **Live Audit:** `No (static only)`
- **Summary:** Files +0 / ~1 / -0 | Routes +0 / -0 | Tables +0 / -0 | EnvRefs +0 / -0

### `2026-12-19T01:31:40Z` — `workspace+ac3-pending-deploy`
- **Live Audit:** `No (static only)`
- **Summary:** Files +15 / ~20 / -2 | Routes +16 / -0 | Tables +0 / -355 | EnvRefs +0 / -0

### `2026-12-18T22:50:34Z` — `production+workspace`
- **Live Audit:** `Yes (2026-12-18T22:47:17+00:00)`
- **Summary:** Files +0 / ~1 / -0 | Routes +0 / -0 | Tables +0 / -0 | EnvRefs +0 / -0

### `2026-12-18T22:50:05Z` — `production+workspace`
- **Live Audit:** `Yes (2026-12-18T22:47:17+00:00)`
- **Summary:** Initial baseline generation across 851 workspace files, 1,067 routes, 355 live DB tables/views, and 81 env refs.


---

*For the complete 355-table live SQL schema, 1,067-route endpoint index, ER diagram, and full directory tree, see `05_PRODUCTION_DATABASE_SCHEMA.md`, `API_ENDPOINT_INDEX.md`, `DATABASE_RELATIONSHIP_DIAGRAM.md`, and `02_COMPLETE_PROJECT_DIRECTORY.md`.*
