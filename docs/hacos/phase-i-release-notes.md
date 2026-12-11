# HACOS Phase I — Chief of Staff & CEO Command Centre Release Notes (`docs/hacos/phase-i-release-notes.md`)

**Release Date:** 2026-12-11  
**Target Environment:** Staging (`https://staging.hambaktech.com.ng`, DB `qfqzpeqx_staging`, MySQL `8.0.42`, PHP `8.3.37`)

## Summary of Changes

### 1. Database & SchemaSync
- Added `backend/database/migrations/2026_12_hacos_phase_i_command_centre_upgrade.sql` and symmetric rollback `2026_12_hacos_phase_i_command_centre_rollback.sql` (7 tables).
- Added `SchemaSync::syncHacosPhaseICommandCentreSchema()` and included Central Model Catalog Part 2–4, Phase H Knowledge, and Phase I Command Centre schema syncers in `SchemaSync::sync()`.

### 2. Backend (PHP 8.3 & Express Preview Parity)
- Implemented `HacosCommandCentreService.php`, `HacosCommandCentreController.php`, and 18 routes under `/api/v1/hacos/command-centre/*` in `backend/index.php` (including `HacosKnowledgeController` & `HacosCommandCentreController` namespace imports).
- Implemented `HacosApprovalService::assertExecutableApproval()` validating approval status, actor type, expiration, `action_type`, and canonical SHA-256 payload hash.
- Exposed `HacosFoundationService::fetchDepartments()` publicly for cross-service canonical 12-department coverage checks.
- Implemented Express parity in `server/services/hacosCommandCentreService.ts` and `server/routes/hacos.ts`.

### 3. Frontend Console
- Created `src/pages/admin/hacos/HacosCommandCentrePage.tsx` with 5 tabs: 12-Widget Command Overview, Chief of Staff Advisor (verified facts, missing data gaps, citations, tool trace), Briefs & Department Reports, Tasks & Escalations, and Decisions & Alerts.
- Wired `command_centre` / `hacos_command_centre` into `HacosWorkspace.tsx`, `HacosSectionNav.tsx`, `HacosBreadcrumbs.tsx`, `HacosOverviewPage.tsx`, `HacosSettingsPage.tsx`, `SuperAdminDashboard.tsx`, `src/lib/hacos/api.ts`, and `src/lib/hacos/permissions.ts`.

## Verification Status

- **TypeScript & Bundle:** `npx tsc --noEmit` (`0` errors), `npm run build` (`PASS`).
- **Automated Suite:** `node --import tsx --test --test-concurrency=1 scripts/tests/hacos_*.test.ts` (**30/30 PASS**).
- **Disposable Rollback DB (`qfqzpeqx_stg_rb`):** Upgrade -> idempotent re-run -> rollback -> re-upgrade verified for Central Model Catalog Part 2–4 (`272 -> 272 -> 272 -> 272`), Phase H (`272 -> 278 -> 272 -> 278`), and Phase I (`278 -> 285 -> 278 -> 285`).
- **Live Staging API & Schema (`qfqzpeqx_staging`):** Pre-deploy DB + file backups archived off-docroot; 141 PHP files validated under PHP `8.3.37` (`0` lint errors); `SchemaSync::sync()` synced to **285 tables** (`0` errors); live HTTPS checks verified `GET /`, `401` unauth/tampered JWT, admin login, `/api/auth/me`, 11 non-HACOS regressions (`200`), all Phases C–I endpoints (`200`), 12 Appendix A widgets, grounded CoS advisor synthesis, restricted-action `policy_refusal` (wallet mutation & secret exfiltration), red report -> auto alert, brief generation with missing-department detection, task create/escalate, alert ack/resolve, executive decision, and SHA-256 audit chain integrity.
- **Explicitly Blocked Items:**
  - Headless Chromium multi-viewport DOM clickthrough: `BLOCKED` (Chromium binary unavailable in container).
  - Termii SMS OTP live dispatch: `BLOCKED` (`TERMII_API_KEY` not configured on staging `sms_configs`).
  - Live Runware paid generation inference: `BLOCKED` (upstream Runware wallet credit threshold).
