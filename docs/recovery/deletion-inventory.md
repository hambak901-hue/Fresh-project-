# HAMBAKTECH — Deletion & Divergence Inventory

**Generated:** 2026-12-09 (updated 2026-12-10 note: prior container `.git`/commit `fba780f` and `/tmp/hambak_pre_recovery_backup_20261209.tar.gz` are historical and did not persist across container restart; see `recovery-source-inventory.md` & `complete-recovery-inventory.md`)  
**Historical Prior Backup Reference:** `/tmp/hambak_pre_recovery_backup_20261209.tar.gz` (historical, lost on container restart)  
**Scope:** Complete workspace audit following GitHub sync (`"Keep the GitHub version"`) and cross-account project re-import.

## 1. Inventory Summary Table

| File / Path | Previous status | Current status | Recovery source | Action |
|---|---|---|---|---|
| `.git/` | Present before cross-account export/import (and in prior 2026-12-09 container session) | Stripped again across container restart | Reinitialized cleanly on `main` after 2026-12-10 inventory & off-repo backup | Initialized clean local Git repo with verified `.gitignore`; awaiting remote URL & push authorization from owner |
| `.env` | Local runtime configuration (gitignored) | Absent in container environment | `.env.example` template preserved (`TERMII_API_KEY=` added) | Kept gitignored; never committed |
| `server/db/data.json` | Local Node dev DB | Sanitized (`sms_config.api_key` cleared) | Seeded from sanitized `server/db/database.ts` | Kept gitignored and sanitized |
| `Fresh-project--main/` & `app/` | Residual empty skeleton directories from earlier import/extraction | Empty (`0` regular files inside either tree) | Verified empty via `find ... -type f` | Removed empty directories to prevent workspace confusion |
| `server/db/database.ts` | Read `process.env.*` in `initDatabase()` before `dotenv` loaded | `initDatabase()` executed ahead of `credentials.ts` due to ES import order | Workspace analysis + `credentials.ts` parity | Added `import 'dotenv/config'` at top of `database.ts`, `findUserByIdentifier()`, `user_sessions` / `revoked_jtis`, and `email_verified` defaults |
| `server/routes/auth.ts` | Missing `/pin-policy`, `/logout-all`, `/sessions*`, `/profile`, `/change-password`, `/pin/*`, `/mfa/*`; no `identifier` phone login; `reset-password` omitted `token_version` bump | Restored full parity with PHP `AuthController.php` & `ReferralController.php` | Cross-check against `backend/controllers/AuthController.php` & `src/lib/api.ts` | Restored full endpoint parity, `jti` + `token_version` revocation, phone/email lookup, and `pin_policy` payload |
| `server/routes/customer.ts` | `PUT /api/customer/password` allowed 6-char password and did not bump `token_version` | Hardened to 8-char minimum with `token_version` rotation and fresh token issuance | Parity with `AuthController::changePassword` | Updated `PUT /password` to revoke old sessions and return a rotated JWT |
| `backend/core/Request.php` | `getIp()` returned un-split comma-separated `HTTP_X_FORWARDED_FOR` string | Normalized & validated single client IP matching `RateLimitMiddleware.php` | Cross-check against `RateLimitMiddleware.php` | Extracted first valid IPv4/IPv6 from proxy headers (`filter_var`) |
| `src/lib/api.ts` | Missing 2 alias methods called by `AvailabilityNotificationCentre.tsx` & `ServiceAvailabilityPanel.tsx` (`tsc --noEmit` failing with 3 errors) | Added `runAdminAvailabilityHealthCheck()` and `updateAdminAvailabilityNotificationSettings()` delegating to existing methods | Frontend TypeScript cross-scan | Added backward-compatible aliases; `tsc --noEmit` restored to `0` errors |
| `backend/controllers/*` (26 files) & `backend/database/migrations/*` (70 SQL files) | Full PHP REST API & MySQL migrations including HACOS C, D, E | Intact in workspace | Verified directory & test suite (`hacos_phase_e.test.ts` 6/6) | Preserved intact without architectural replacement |
| `src/pages/admin/hacos/*`, `src/components/hacos/*`, `src/lib/hacos/*` | HACOS Phases C, D, E governance UI & RBAC definitions | Intact and verified (`tsc --noEmit` 0 errors, `hacos_phase_e.test.ts` 6/6) | Verified against `docs/project-progress.md` | Preserved intact; Phase F (`knowledge_rag`, `task_orchestration`, `cron_worker`) remains hard-locked |
| `server/routes/` (`availability`, `hacos`, `neco`, `accounting`, `referrals`) | Present in PHP `backend/index.php` only (intentionally designed for cPanel PHP/MySQL runtime) | Intentionally not duplicated in Express preview layer | Architecture boundary verification (`docs/hacos/README.md`) | Preserved PHP backend ownership; did not introduce mock fallbacks |

## 2. Architecture Preservation Verification

- **Backend & Hosting Architecture Preserved:** PHP `8.2+` REST API (`backend/index.php`) + MySQL `8.0` (`backend/database/migrations/*` & `SchemaSync`) remains authoritative for cPanel staging/production; Vite + Express (`server.ts`) remains the local SPA & preview API runtime.
- **HACOS Phase Boundaries Preserved:** All 16 Phase E tables, `Encryption.php` (HKDF + AES-256-GCM), `HacosFeatureFlagService` Phase F locks, and frontend `src/pages/admin/hacos/*` pages remain completely intact.
- **Live Production Untouched:** Zero connections or modifications made to `https://hambaktech.com.ng` or `qfqzpeqx_hambak`.
