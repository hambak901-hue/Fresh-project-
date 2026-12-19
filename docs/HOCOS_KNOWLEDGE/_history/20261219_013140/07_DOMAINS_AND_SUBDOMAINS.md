# 07 — Domains, Subdomains & Installation Map

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

> **Safety Rule:** Every subdomain belongs to the HAMBAK organisational ecosystem, **but never assume two subdomains share a database or that any subdomain is safe to overwrite.** Verify `.env` and document root before every deployment.

## Verified Installation Classification Matrix `[LIVE-VERIFIED]`

| Directory | Domain / Role | Classification | Exists (Entries) | Database | Notes |
|---|---|---|---|---|---|
| `/home/qfqzpeqx/public_html` | `hambaktech.com.ng` (main) | **PRODUCTION** | Yes (23) | `qfqzpeqx_hambak` | Active live React SPA + PHP API (`backend/` & `api/` mirror) |
| `/home/qfqzpeqx/staging.hambaktech.com.ng` | `staging.hambaktech.com.ng` | **STAGING** | Yes (22) | Check `.env.staging` `[NEEDS-VERIFICATION]` | Synced mirror of `public_html` (has `backend/`, `api/`, `sw.js`, `.env.staging`) |
| `/home/qfqzpeqx/hambaktech_staging` | *(non-webroot support dir)* | **STAGING** | Yes (5) | `qfqzpeqx_staging` (`0600`) | Isolated staging `.env` (`APP_ENV=staging`) and backups |
| `/home/qfqzpeqx/test.hambaktech.com.ng` | `test.hambaktech.com.ng` | **TESTING / LEGACY** | Yes (72) | Unknown `[NEEDS-VERIFICATION]` | 72 entries; older Next.js export (`_next/`) + `api/`/`backend/` |
| `/home/qfqzpeqx/hambakai.hambaktech.com.ng` | `hambakai.hambaktech.com.ng` | **SUBDOMAIN SHELL** | Yes (6) | N/A (no app files in docroot) | 6 entries (`.htaccess`, `.user.ini`, `php.ini`, `cgi-bin`) — redirects HTTPS |
| `/home/qfqzpeqx/hambakai_app` | *(non-webroot Node/React app)* | **DEVELOPMENT / STANDALONE** | Yes (16) | JSON file `hambakai_data/hambakai-db.json` | Separate Express+React AI app (`server.ts`, `server.cjs`, `.env` `0644`) |
| `/home/qfqzpeqx/hambak_app` | *(non-webroot Node app)* | **LEGACY / UNKNOWN** | Yes (4) | Unknown `[NEEDS-VERIFICATION]` | 4 entries (`public/`, `server.js`, `stderr.log`, `tmp/`) |
| `/home/qfqzpeqx/business.hambaktech.com.ng` | `business.hambaktech.com.ng` | **PLACEHOLDER / EMPTY** | Yes (1) | None | 1 entry (`.htaccess` setting PHP 8.3 handler only) |
| `/home/qfqzpeqx/hambak_private_storage` | *(private outside webroot)* | **PRODUCTION STORAGE** | Yes (7) | N/A | Protected customer/KYC/NECO/Academy documents (`Require all denied`) |
| `/home/qfqzpeqx/hambak_private_storage_staging` | *(private outside webroot)* | **STAGING STORAGE** | Yes (3) | N/A | Protected staging documents (`Require all denied`) |

## Environment Isolation Warning
- **Only `/home/qfqzpeqx/public_html/`** serves live production traffic for `https://hambaktech.com.ng` using database **`qfqzpeqx_hambak`**.
- `hambaktech_staging/.env` is properly isolated to **`qfqzpeqx_staging`** with safe `0600` permissions.
- `staging.hambaktech.com.ng` contains `.env.staging` — verify it does **not** fall back to `/home/qfqzpeqx/.env` (`qfqzpeqx_hambak`) before running destructive staging tests `[NEEDS-VERIFICATION]`.
- `test.hambaktech.com.ng` contains an older Next.js build (`_next/`) — do not deploy Vite bundles over it unless intentionally retiring the legacy test site.
