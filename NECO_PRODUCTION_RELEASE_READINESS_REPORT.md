# HAMBAK TECH & SERVICES — NECO NCEE Production Release Readiness Report

**Report Date:** 2026-12-07  
**Target Production:** `https://hambaktech.com.ng` *(NOT deployed — awaiting explicit owner approval and blocker resolution)*  
**Staging Target:** `https://staging.hambaktech.com.ng` (`qfqzpeqx_staging`)  
**Release Gate Decision:** **HOLD — CODE & BUNDLE READY FOR STAGING SIGN-OFF; DO NOT DEPLOY TO PRODUCTION UNTIL BLOCKERS IN SECTION E ARE CLEARED**

---

## Executive Summary

All NECO NCEE backend controllers/services (Phases 1–7), ordered database migrations (Phases 1–6), and all four previously missing frontend UI capabilities (**Phase B**) are implemented, statically audited (`23/23` checks across Phases 1, 2, 3, and 7), TypeScript-checked (`0` errors), built cleanly into `dist/`, and browser-verified in headless Chromium (`4/4` desktop/mobile viewport checks passed).

However, **two mandatory release gates remain open** before production deployment can proceed safely:
1. **Live Authenticated Staging Execution Pending:** Live staging (`https://staging.hambaktech.com.ng`) currently serves an earlier Phase 6 bundle without the newly added Phase 7 backend hardening and the 4 new Phase B UI features, and this build workspace has no cPanel/SSH/MySQL credentials or staging user/admin bearer tokens to upload files or execute live authenticated API test suites (`test_neco_phase1..6_api.py` live mode and Phase 7 live tests). As required, HTTP `401 UNAUTHORIZED` on unauthenticated probes is treated solely as evidence that the route exists on staging—not as functional verification.
2. **Owner Production Deployment Approval Required:** Zero files, SQL migrations, or configuration edits have been pushed to production (`https://hambaktech.com.ng`).

---

## Phase A — Staging Readiness & Backend Verification

### A1. Live Probes Performed (2026-12-07)
| Target | Endpoint | Result | Interpretation |
|---|---|---|---|
| Staging | `GET /api/health` | `200 OK` | `PHP 8.3.37`, `MySQL 8.0.42`, `pdo_mysql` healthy |
| Staging | `GET /api/neco/config` (unauthenticated) | `401 UNAUTHORIZED` | Route is mounted on staging *(does NOT verify runtime payload/DB behavior)* |
| Production | `GET /api/health` | `200 OK` | `PHP 8.3.37`, `MySQL 8.0.42`, `pdo_mysql` healthy |
| Production | `/api/neco/*` | `404 NOT_FOUND` *(earlier audit)* | Production still runs pre-NECO PHP backend alongside Phase 6 frontend bundle |

### A2. Workspace Static & Security Test Results (Passed on Current Codebase)
| Suite | Scope Covered | Result |
|---|---|---|
| `scripts/tests/test_neco_phase1_api.py --static` | 9 Phase 1 tables, 3 inactive `internal_manual` SKUs, procedure-free SQL, `SchemaSync`, `FulfilmentRouterService`, `NecoNceeController` | **6/6 PASS** |
| `scripts/tests/test_neco_phase2_api.py --static` | Phase 2 SQL, `ResultDocumentService`, Nigeria geo validation, individual registration Sections A–E UI, NIN encryption/masking | **5/5 PASS** |
| `scripts/tests/test_neco_phase3_api.py --static` | Phase 3 SQL, `NecoValidationService`, hardened `NecoExcelParserService`, school bulk UI & zero-payment boundaries | **4/4 PASS** |
| `scripts/tests/test_neco_phase7_audit.py` | Phase 1–6 SQL upgrade/rollback safety, PHP syntax balance (10 files), PIN enforcement (`neco_ncee_registration`/`individual`/`bulk`), fail-closed pay/cancel rate limit, zip-bomb/XXE/macro parser guards, secret stripping, `FOR UPDATE` locks, `attemptConfirmedRefund()`, 500-candidate bulk SQL + 25-row UI pagination, `.htaccess` protections | **8/8 PASS** |

### A3. Complete NECO Backend API Route Inventory (`backend/index.php` lines 768–832)
`backend/index.php` mounts **61 NECO NCEE route registrations** covering all 46 specified NECO API endpoints plus compatibility aliases (`upload-passport`, plural/singular document paths, `PUT /school-profile`, `PUT /sessions/:id`, etc.):

- **Customer & School Routes (43 entries, lines 768–810):**
  - `GET /api/neco/config`, `GET /api/neco/sessions`, `GET /api/neco/template`
  - `POST /api/neco/passport/upload`, `POST /api/neco/upload-passport`, `GET /api/neco/passport/:id`
  - `POST /api/neco/applications/individual`, `GET /api/neco/applications`, `GET /api/neco/applications/:id`, `PUT /api/neco/applications/:id`, `POST /api/neco/applications/:id/submit`
  - `GET /api/neco/applications/:id/quote`, `POST /api/neco/applications/:id/pay`, `POST /api/neco/applications/:id/cancel`
  - `GET /api/neco/applications/:id/document`, `GET /api/neco/candidates/:id/document`, `GET /api/neco/candidates/:id/photocard`
  - `GET /api/neco/payments`, `GET /api/neco/payments/:reference`
  - `GET /api/neco/school-profile`, `POST /api/neco/school-profile`, `PUT /api/neco/school-profile`
  - `POST /api/neco/batches`, `GET /api/neco/batches`, `GET /api/neco/batches/:id`, `PUT /api/neco/batches/:id`, `DELETE /api/neco/batches/:id`
  - `POST /api/neco/batches/:id/checkout-quote`, `POST /api/neco/batches/:id/pay`, `POST /api/neco/batches/:id/cancel`
  - `POST /api/neco/batches/:id/candidates`, `GET /api/neco/batches/:id/candidates`, `PUT /api/neco/batches/:id/candidates/:candidateId`, `DELETE /api/neco/batches/:id/candidates/:candidateId`
  - `POST /api/neco/batches/:id/import-excel`, `POST /api/neco/batches/:id/passports/upload`, `GET /api/neco/batches/:id/passports/unmatched`, `POST /api/neco/batches/:id/passports/assign`
  - `GET /api/neco/batches/:id/report`, `GET /api/neco/batches/:id/photocards-zip`, `POST /api/neco/photocards/download-zip`
  - `GET /api/neco/tracking/overview`, `GET /api/neco/notifications`
- **Admin Catalog Setup Routes (7 entries, lines 813–819, `services` RBAC permission):**
  - `GET /api/admin/neco/sessions`, `POST /api/admin/neco/sessions`, `PUT /api/admin/neco/sessions/:id`
  - `GET /api/admin/neco/unity-colleges`, `POST /api/admin/neco/unity-colleges`
  - `GET /api/admin/neco/exam-centres`, `POST /api/admin/neco/exam-centres`
- **Admin Manual Fulfilment & Maker-Checker Routes (11 entries, lines 822–832, `manual_fulfilment.*` RBAC):**
  - `GET /api/admin/neco/queue`, `GET /api/admin/neco/batches/:id`
  - `GET /api/admin/neco/batches/:id/export-sheet`, `GET /api/admin/neco/batches/:id/passports-zip`
  - `POST /api/admin/neco/batches/:id/quota-reference`, `POST /api/admin/neco/batches/:id/approve-completion`, `POST /api/admin/neco/batches/:id/reject`
  - `POST /api/admin/neco/candidates/:id/status`, `POST /api/admin/neco/candidates/:id/upload-photocard`, `GET /api/admin/neco/candidates/:id/photocard`, `POST /api/admin/neco/candidates/:id/verify-photocard`
- **Shared Manual Fulfilment Workflow (`HambakManualController` on domain `neco_ncee`):**
  - Claim, unclaim, assign, accept/decline, workload, and internal notes are served by the shared `HambakManualController` routes.

---

## Phase B — Frontend Gaps Implemented & Backend Scope Disclosure

### Backend Limitation Disclosure (Gaps 1 & 2)
Inspection of `backend/index.php:821–832` and `backend/services/NecoAdminFulfilmentService.php:1425–1562` confirmed that **the backend provides only a single-candidate photocard upload endpoint** (`POST /api/admin/neco/candidates/:id/upload-photocard`). Unlike customer batch passports (`/passports/upload`, `/passports/unmatched`, `/passports/assign`), there is **no server-side unmatched admin photocard pool** in PHP. Rather than duplicating backend upload/storage logic, the new frontend workbench matches files in-browser and commits each confirmed candidate sequentially through the existing audited, Maker-Checker-enforced backend endpoint.

### Implemented UI Components
1. **Gaps 1 & 2 — Admin Multi-Photocard Upload & Candidate Matching Workbench**
   - **Files:** `src/components/admin/NecoAdminPhotocardWorkbenchModal.tsx`, wired into `src/components/admin/NecoAdminFulfilmentSection.tsx` (button **"Bulk Photo Card Workbench"** inside Batch Detail, gated by `manual_fulfilment.upload_result`).
   - **Capabilities:**
     - Drag-and-drop or multi-file picker supporting `.pdf`, `.jpg`, `.jpeg`, `.png`, `.webp` up to 15 MB (matching `ResultDocumentService::MAX_PDF_BYTES`).
     - 4-tier deterministic filename→candidate matching: (1) `application_reference`, (2) `neco_exam_number`, (3) `row_number` / zero-padded index token, (4) unambiguous `surname + first_name` words.
     - Manual candidate override dropdown, duplicate-candidate guard blocking accidental multi-file assignment to one candidate, inline local PDF/image preview (with `URL.revokeObjectURL` cleanup), per-row NECO exam number field + shared/row note, and sequential upload via `api.adminUploadNecoCandidatePhotocard()` with live SHA-256 & version confirmation (`release_status = 'locked'`, `verification_status = 'pending_verification'`).
2. **Gap 3 — Admin Management UI for Sessions, Federal Unity Colleges & Exam Centres**
   - **Files:** `src/components/admin/NecoCatalogAdminSection.tsx`, `src/types.ts`, `src/lib/api.ts` (`adminListNecoSessions`, `adminSaveNecoSession`, `adminListNecoUnityColleges`, `adminSaveNecoUnityCollege`, `adminListNecoExamCentres`, `adminSaveNecoExamCentre`), wired into:
     - `src/components/admin/SuperAdminDashboard.tsx` (Commercial & Services nav item `neco_catalog`: **NECO NCEE Catalog & Pricing**, gated by `'services'` permission).
     - `src/components/admin/NecoAdminFulfilmentSection.tsx` (**Catalog & Pricing Setup** view toggle strictly gated by `'services'` / superadmin so fulfilment-only operators never trigger `403`).
   - **Capabilities:** Full CRUD forms & tables for Sessions (dates, official fee, individual & bulk prices, internal cost, SLA hours, status), Federal Unity Colleges (zone filter, search, 25-row pagination, gender policy, active state), and Exam Centres (session filter, state filter, LGA datalist, committed slot counter, `max_capacity >= hambak_committed_count` guard, portal status).
3. **Gap 4 — Customer & School NECO Payment History & Receipts**
   - **Files:** `src/components/customer/neco/NecoPaymentHistorySection.tsx`, wired as the **Payment History** (`payments`) tab inside `src/components/customer/neco/NecoNceeHub.tsx` (`#neco-ncee?tab=payments`).
   - **Capabilities:** Calls owner-scoped `api.listNecoPayments(100)`, renders KPI totals (`Total Paid`, `Refunded`, `Net Settled`), type/status/search filters, 25-row pagination, and **View Receipt** action opening `NecoPaymentCheckoutModal` (`mode="receipt"`) powered by `api.getNecoPaymentReceipt()`. Zero internal or portal cost fields exist anywhere in the customer component.

---

## Phase C — Build, Lint, Browser & Production Bundle Diff

- **TypeScript (`npx tsc --noEmit`):** Passed with `0` errors.
- **Vite Production Build (`npm run build`):** Succeeded (`dist/` generated in 1.58s + PWA Service Worker `dist/sw.js` with 15 precached entries).
  - Key NECO chunks built in `dist/assets/`:
    - `index-CxCNnl4W.js` (125.78 kB) / `index-B-8PavEv.css`
    - `api-CVNB27N0.js` (85.72 kB)
    - `NecoNceeHub-s7Vg1LcS.js` (255.35 kB — includes Payment History tab)
    - `NecoAdminFulfilmentSection-D99smg0t.js` (94.90 kB — includes 25-row pagination, Multi-Photocard Workbench & Catalog toggle)
    - `NecoCatalogAdminSection-DmSDeZTC.js` (45.32 kB — new Sessions/Colleges/Centres console)
    - `SuperAdminDashboard-BTg4gSYM.js` (48.63 kB)
- **Headless Chromium Verification (`node scripts/tests/test_neco_phase7_browser.mjs`):** `4/4` viewport checks passed (`1280x800` desktop & `390x844` mobile on local preview + live staging): `0` console errors, `0` uncaught page errors, `0` HTTP 500s, `0` horizontal overflow.
- **Production vs Release Diff (`https://hambaktech.com.ng/`):** Live production still serves older Phase 6 frontend assets (`index-QpWJnghe.js`, `api-B__Haxz-.js`, `index-bj4oYiE0.css`) against a pre-NECO PHP backend (`404` on `/api/neco/*`). Both the new `dist/` frontend bundle AND the complete NECO PHP backend + Phase 1–6 SQL migrations must be deployed together atomically.

---

## Phase D — Complete Production Deployment Artifact Manifest & Procedures

### D1. Exact Backend Files Required for Deployment
| Category | Workspace File Path | Purpose |
|---|---|---|
| Router | `backend/index.php` | Mounts all 61 NECO customer & admin routes + shared manual routes |
| Controller | `backend/controllers/NecoNceeController.php` | Core NECO API controller (config, individual, bulk, quotes, payments, receipts, admin) |
| Controller (Shared) | `backend/controllers/HambakManualController.php` | Claim, unclaim, assign, accept, notes, workload for `neco_ncee` |
| Core Schema | `backend/core/SchemaSync.php` | Runtime Phase 1–6 schema sync checks |
| Services (NECO) | `backend/services/NecoValidationService.php` | Geo/zone/DOB/age/NIN validation |
| Services (NECO) | `backend/services/NecoExcelParserService.php` | Hardened pure-PHP XLSX/CSV parser (XXE/zip-bomb/macro/row-cap guards) |
| Services (NECO) | `backend/services/NecoPaymentService.php` | Authoritative server pricing, wallet debit, `FOR UPDATE` centre locking, idempotency, split-batch receipts, cancellation refunds |
| Services (NECO) | `backend/services/NecoAdminFulfilmentService.php` | Queue, batch detail, CSV formula-safe sheet, Passports ZIP, RRR/quota, Maker-Checker verify & release, reject & refund |
| Services (NECO) | `backend/services/NecoCustomerTrackingService.php` | Owner-scoped tracking overview, candidate list, ZIP/CSV report generation |
| Services (NECO) | `backend/services/NecoNotificationService.php` | Deduplicated NECO lifecycle notifications |
| Services (Shared) | `backend/services/PinSecurityService.php` | Compulsory PIN enforcement on `neco_ncee_registration`, `neco_ncee_individual`, `neco_ncee_bulk` |
| Services (Shared) | `backend/services/ResultDocumentService.php` | Private off-webroot encrypted/guarded storage (`neco_uploads`, `results`), MIME/magic validation, SHA-256 checksums |
| Services (Shared) | `backend/services/FulfilmentRouterService.php` | Strict `internal_manual` / `hambak_manual` lock |
| Services (Shared) | `backend/services/DashboardConfigService.php` | NECO customer dashboard module registration |
| Services (Shared) | `backend/services/CustomerNotificationDispatcher.php` | Shared notification persistence & dispatch |
| Services (Shared) | `backend/services/RefundGuardService.php` | Guarded refund ledger verification |
| Middleware | `backend/middleware/RateLimitMiddleware.php` | Fail-closed `transactional_write` throttle on `/api/neco/*/pay` & `/cancel` |
| Security Rules | `.htaccess`, `backend/.htaccess` | Dotfile, `.env`, `.sql`, controller/service/storage direct access denial |

### D2. Exact Ordered SQL Migrations (Production DB)
Run **in strict ascending order** after full database backup (all 6 upgrade scripts are procedure-free and idempotent; existing customer/wallet/transaction tables remain untouched):
1. `backend/database/migrations/2026_12_neco_ncee_phase1_upgrade.sql` *(creates 9 NECO tables, seeds 115+ Unity Colleges, adds 3 dark-launched `is_active = 0` SKUs, extends `identity_result_documents`, blocks external provider mappings)*
2. `backend/database/migrations/2026_12_neco_ncee_phase2_upgrade.sql`
3. `backend/database/migrations/2026_12_neco_ncee_phase3_upgrade.sql`
4. `backend/database/migrations/2026_12_neco_ncee_phase4_upgrade.sql`
5. `backend/database/migrations/2026_12_neco_ncee_phase5_upgrade.sql`
6. `backend/database/migrations/2026_12_neco_ncee_phase6_upgrade.sql`

### D3. Compiled Frontend Files (`dist/`)
- Deploy the entire clean `dist/` output (`dist/index.html`, `dist/sw.js`, `dist/manifest.webmanifest` / icons if present, and all `dist/assets/*` chunks) to the production web root.

### D4. Pre-Deployment Production Backup & Rollback Procedure (Outside Web Root)
Before modifying production:
1. Create a timestamped backup directory **outside** `public_html` (e.g. `/home/<cpanel_user>/backups/neco_release_YYYYMMDD_HHMMSS/` with `0700` permissions).
2. Dump the full production MySQL database (`mysqldump --single-transaction --routines --triggers <prod_db> | gzip > .../prod_db_pre_neco.sql.gz`) and verify non-empty gzip readability (`gzip -t`).
3. Archive existing production web root files (`tar -czf .../prod_web_pre_neco.tar.gz -C /home/<cpanel_user>/public_html .`) and verify `tar -tzf`.
4. **Atomic Rollback Plan:**
   - Restore prior `prod_web_pre_neco.tar.gz` immediately if any health check or regression fails.
   - If zero live customer payments occurred, execute rollback SQL in **strict reverse order** (`phase6_rollback.sql` → `phase1_rollback.sql`); if live NECO payments occurred, **do not drop NECO financial tables**—keep `is_active = 0` on the 3 NECO SKUs and restore prior backend/frontend only after reconciling any pending transactions.

### D5. Post-Deploy Dark-Launch Verification Checklist
1. Confirm `GET /api/health` returns `200`.
2. Confirm `/api/neco/config` returns `401` unauthenticated and `200` with authenticated token (`services[*].is_active === 0` before go-live).
3. Verify `PRIVATE_STORAGE_ROOT` resolves **outside** `public_html` and cannot be fetched via HTTP (`403`/`404`).
4. Verify in Super Admin console (`NECO NCEE Catalog & Pricing` + `Core Services`): configure authentic 2026 NECO session dates, fees, individual/bulk selling prices, and Exam Centres before toggling `is_active = 1`.
5. Run end-to-end smoke check with an authorized test account across: draft creation -> passport upload -> quote -> PIN payment -> Admin claim/upload/Maker-Checker verify -> Senior release -> Customer Photo Card download -> Payment History receipt -> Admin reject/cancel refund verification.

---

## Phase E — Explicit Blockers Preventing Production Release Now

1. **Missing Staging / Production Infrastructure Access & Tokens:**
   - This workspace container does not hold staging/production cPanel, SSH, FTP, or MySQL credentials (`DB_*`, `CPANEL_*`), nor pre-minted staging QA bearer tokens for an admin, independent verifier, senior approver, and two isolated customer accounts.
   - Consequently:
     - The Phase 7 backend updates and Phase B frontend components have **not yet been uploaded to staging (`staging.hambaktech.com.ng`)**.
     - The full live authenticated staging regression suites (`test_neco_phase1_api.py` .. `test_neco_phase6_api.py` live mode and Phase 7 live E2E security/performance tests) could **not** be executed from inside this sandbox.
2. **Owner Release Approval Gate:**
   - Even after staging deployment & live staging verification pass, production deployment requires explicit owner authorization.

---

## Phase F — Next Action Requested from Owner

Deployment is **paused at the release gate**. To proceed cleanly without risking production:
1. Upload the verified backend files (`D1`) and `dist/` (`D3`) + run any pending Phase 1–6 SQL (`D2`) on **staging (`https://staging.hambaktech.com.ng` / `qfqzpeqx_staging`)**, then provide temporary staging QA test tokens (or run `test_neco_phase1..6_api.py` live mode on staging) to obtain verified `100%` live staging sign-off.
2. Once staging sign-off is reviewed, reply with explicit authorization to execute the production backup (`D4`) and production deployment (`D1–D5`).
