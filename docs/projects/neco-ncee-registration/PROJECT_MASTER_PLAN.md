# NECO NCEE Registration Project — Master Plan (Phases 0–8)

**Project:** HAMBAK TECH & SERVICES — NECO National Common Entrance Examination (NCEE) Registration  
**Architecture:** Existing React 19 / TypeScript / Vite SPA → Existing PHP 8.1+ REST API (`/backend`) → MySQL 8.0+ / MariaDB 10.11+ (InnoDB) on cPanel Shared Hosting  
**Fulfilment Mode:** 100% Manual Fulfilment via Official NECO Portal (`https://ncee.neco.gov.ng/`) using existing HAMBAK MANUAL (`internal_manual` / `hambak_manual`) infrastructure  
**Status:** Phase 1 Accepted | Phase 2 Individual Registration Verified (Static `5/5`, Live API `14/14`, Desktop & Mobile Chromium E2E, `npm run build`) — Pending SFTP Sync of Hardening Fixes, Synthetic Cleanup (Blocked on Staging Credentials) & Explicit Owner Approval for Phase 3  

---

## 1. Strategic Guardrails & Non-Negotiable Constraints

1. **No Unofficial NECO API Integration:** All candidate submissions are processed manually by authorized HAMBAK operators on the official NECO NCEE portal (`https://ncee.neco.gov.ng/`).
2. **Reuse Existing Infrastructure:** Reuse `Auth`, `FulfilmentRouterService`, `HambakManualController`, `ResultDocumentService`, `WalletService`, `RefundGuardService`, `StatusNormalizationService`, `CustomerNotificationDispatcher`, `FootprintService`, `AdminAuditService`, `PinSecurityService`, `SuperAdminDashboard`, `HambakManualDashboard`, and `CustomerDashboard`.
3. **Zero Node/Prisma/MongoDB Production Dependency:** Production executes exclusively on cPanel Apache/LiteSpeed + PHP 8.1+ + MySQL/MariaDB.
4. **Preserve All Existing Production Work:** Phases 1–8 across VTU/Telecom, NIN/BVN Verification, NIN/BVN Modification, Enrolment, Additional Services, Printing, Academy, Paystack DVA, Wallet/Ledger, Secure Document Management, and HAMBAK MANUAL must remain unaffected.
5. **Financial & Security Integrity:** Atomic `SELECT ... FOR UPDATE` wallet debits, transaction PIN verification (`PinSecurityService`), idempotency keys (`useIdempotentOperation` + DB unique index), duplicate-refund blocking (`RefundGuardService`), maker-checker verification/approval (`HambakManualController`), private storage outside web `DOCUMENT_ROOT`, and immutable audit/footprint logs.
6. **Configurable Economics:** Customer selling prices and internal handling fees must live in configurable database tables (`service_catalogue`, `neco_exam_sessions`, `service_manual_cost_tiers`) — never hardcoded. Official NECO Remita TSA fee (**₦5,940.00/candidate** as verified in the official NECO NCEE Registration Portal Manual) is tracked strictly as internal portal cost.

---

## 2. Phased Delivery Roadmap (Phases 0–8)

### Phase 0 — Existing Manual Infrastructure Audit & Project Documentation
- **Objective:** Audit existing manual fulfilment, wallet, document management, notifications, admin UI, customer UI, and database/cPanel architecture; research official NECO NCEE requirements; establish complete 15-file documentation baseline.
- **Scope:** Read-only codebase inspection, official NECO portal/manual research, documentation creation under `/docs/projects/neco-ncee-registration/`. Zero production code or DB edits.
- **Required Implementation:** Inspection of routing, auth/RBAC, controllers, services, migrations, frontend shells; creation of all 15 markdown specs and 16-section Phase 0 report.
- **Files & DB Components:** `/docs/projects/neco-ncee-registration/*.md` only. Zero DB migrations.
- **Dependencies:** Official NECO NCEE guidelines (`neco.gov.ng/exams/ncee`, Portal Manual PDF).
- **Security Rules:** Read-only access; zero credential exposure; strict separation between verified facts, recommendations, and unresolved items.
- **Testing Requirements:** Verify zero changes to PHP, TS/TSX, SQL, JSON, `.env`, or `.htaccess`.
- **Deployment Requirements:** None (documentation only).
- **Completion Criteria:** All 15 documents created and verified; 16-section Phase 0 report delivered; explicit owner sign-off received.
- **Rollback Plan:** Delete `/docs/projects/neco-ncee-registration/` directory (`git clean` / folder removal).

---

### Phase 1 — Service Architecture & Database Structure (Implemented in Codebase — Pending Staging Live Execution)
- **Objective:** Establish additive MySQL schema, manual-only service catalog & routing enforcement, `HambakManualController`/`ResultDocumentService` `'neco_ncee'` wiring, and Phase 1 REST foundation (`NecoNceeController`) supporting config/session setup, individual draft applications (`batch_id = NULL`), school profiles, and school bulk batches with multiple independent candidate rows.
- **Scope:** Additive, idempotent, 100% procedure-free SQL upgrade and rollback migrations; `SchemaSync::syncNecoNceePhase1Schema()`; `FulfilmentRouterService` manual-only lock; `NecoNceeController` + routes (`/api/neco/*`, `/api/admin/neco/*`). No payment/wallet debit, Excel parser UI, or frontend UI in Phase 1.
- **Required Implementation:**
  - `/backend/database/migrations/2026_12_neco_ncee_phase1_upgrade.sql` & `2026_12_neco_ncee_phase1_rollback.sql`
  - `/backend/core/SchemaSync.php` (`syncNecoNceePhase1Schema`)
  - `/backend/services/FulfilmentRouterService.php`, `/backend/services/ResultDocumentService.php`, `/backend/controllers/HambakManualController.php`
  - `/backend/controllers/NecoNceeController.php` & `/backend/index.php`
  - `/scripts/tests/test_neco_phase1_api.py` (static + 13-case live staging verification harness)
- **Files & DB Components:** 9 tables (`neco_exam_sessions`, `neco_unity_colleges`, `neco_exam_centres`, `school_profiles`, `neco_registration_batches`, `neco_candidates`, `neco_batch_payments`, `neco_batch_payment_items`, `neco_status_history`), `identity_result_documents.domain` extension (`'neco_ncee'`), inactive SKUs (`NECO_NCEE_REGISTRATION`, `neco_ncee_individual`, `neco_ncee_bulk`).
- **Security Rules:** Procedure-free `INFORMATION_SCHEMA` `PREPARE/EXECUTE` SQL, zero invented NECO dates/fees/colleges/centres, strict `user_id` ownership isolation, AES-256-CBC NIN encryption (`Encryption::encrypt`) with masked responses only, and manual-only routing enforcement (`internal_manual` / `hambak_manual`).
- **Testing & Deployment Status:** Static suite (`6/6` passed) + Vite/TypeScript build & lint passed. Live SQL migration and live staging API execution (`--base-url`) remain pending execution on an environment with `PHP 8.1+`, `MySQL/MariaDB`, and staging credentials (`php`/`mysql`/FTP absent in sandbox).
- **Rollback Plan:** Execute `/backend/database/migrations/2026_12_neco_ncee_phase1_rollback.sql` (aborts if paid rows exist in `neco_batch_payments`, drops Phase 1 tables in reverse FK order, shrinks `identity_result_documents.domain` only if unused, and deletes inactive NECO catalog SKUs).

---

### Phase 2 — Backend Core Services, Validation Engine & Document Foundation
- **Objective:** Build NECO backend domain services for candidate/eligibility validation, secure Excel (`.xlsx`/`.csv`) zero-Composer parsing, chunked multi-passport upload/GD inspection, centre capacity locking, and `ResultDocumentService` / `HambakManualController` integration hooks.
- **Scope:** Backend PHP service classes, shared validation helpers, `ResultDocumentService` extension for candidate-level passports & photocards.
- **Required Implementation:**
  - `NecoValidationService.php`: Sept 10+ age check, 6-zone Unity College uniqueness check, NIN format check, centre capacity (`<= 250`) enforcement, editable/post-submission lock rules.
  - `NecoExcelParserService.php`: Pure-PHP `ZipArchive` + `SimpleXML` `.xlsx` and `.csv` parser with `LIBXML_NONET` (anti-XXE), zip-bomb uncompressed ratio/byte caps, formula-injection sanitization, downloadable `.xlsx`/`.csv` template generator.
  - Extend `ResultDocumentService.php`: support `neco_uploads` (passports `<1MB`) and `neco_results` (photocards), domain `'neco_ncee'`, candidate-scoped streaming and ZIP pack export.
- **Files & DB Components:** `/backend/services/Neco*.php`, `/backend/services/ResultDocumentService.php`, `/backend/storage` or `PRIVATE_STORAGE_ROOT` subdirectories (`neco_uploads`, `neco_results`).
- **Dependencies:** Phase 1 schema deployed on staging; confirmation of cPanel PHP `ext-zip`, `ext-xml`, `ext-gd`, `ext-fileinfo`.
- **Security Rules:** Block double extensions/SVG/PHP/HTML payloads; GD re-decode/validate images; enforce `< 1MB` for passports; reject XML external entities and zip bombs; strict owner/RBAC authorization on document download endpoints.
- **Testing Requirements:** PHPUnit / CLI harness tests on staging for valid/malformed `.xlsx`/`.csv`, XXE attempt, zip-bomb attempt, invalid age (`<10` by Sept), duplicate geopolitical zone, >1MB or spoofed image passport upload.
- **Deployment Requirements:** Upload backend services to staging; ensure private storage `neco_uploads` & `neco_results` directories exist with `0750` + `.htaccess` + `index.php`.
- **Completion Criteria:** All service unit/integration tests pass cleanly on PHP 8.1+ staging.
- **Rollback Plan:** Revert modified `ResultDocumentService.php` and remove new `Neco*.php` service files (unused while endpoints are disabled).

---

### Phase 3 — Individual Registration, School Profiles & Bulk Workspace API
- **Objective:** Implement customer/agent/school REST endpoints for individual registration, school profile setup, manual bulk batch drafting, Excel import dry-run & commit, bulk multi-passport upload & matching, partial/full batch payment via WalletService, and customer self-service status/clarification/cancellation/download.
- **Scope:** `NecoNceeController.php` + routes in `backend/index.php` + atomic `WalletService` / `PinSecurityService` / `RefundGuardService` integration.
- **Required Implementation:**
  - Reference endpoints: active sessions, centres (with live remaining quota), 6-zone Unity Colleges, template download.
  - Individual submission & draft save; school profile CRUD; bulk batch CRUD; Excel preview + commit; chunked passport upload + filename/serial matching.
  - Individual & bulk selected-candidate wallet payment (`SELECT ... FOR UPDATE`, transaction PIN, `idempotency_key`, centre slot lock).
  - Clarification response (`submit-info`), customer self-cancel (`pending` & unclaimed only), photocard PDF download & batch ZIP download.
- **Files & DB Components:** `/backend/controllers/NecoNceeController.php`, `/backend/index.php`, `wallets`, `wallet_ledger`, `transactions`, `uploaded_documents`, `neco_*` tables.
- **Dependencies:** Phase 2 validation/parsing/document services.
- **Security Rules:** `Auth::requireVerifiedEmail()`, `PinSecurityService::requireValidPin()`, `idempotency_key` replay protection, server-side pricing resolution only, strict `user_id` ownership checks (zero IDOR), transaction-wrapped `FOR UPDATE` balance & centre-slot locking.
- **Testing Requirements:** Staging API tests for single submit, partial batch payment (`M of N` selected candidates), concurrent duplicate submit idempotency test, insufficient balance rollback, self-cancel atomic refund (`REFUND_{payment_reference}`), IDOR cross-user access denial (HTTP 403/404).
- **Deployment Requirements:** Deploy controller + routes to staging behind `neco_ncee` inactive catalog toggle or staging feature flag.
- **Completion Criteria:** Full customer/school API suite passes security & financial regression checks on staging.
- **Rollback Plan:** Remove `/api/neco/*` routes from `backend/index.php` and revert controller file.

---

### Phase 4 — Customer & School Portal Frontend
- **Objective:** Build React/TypeScript customer and school workspace inside existing `CustomerDashboard.tsx` and `role_dashboard_configs` (`neco_ncee` module).
- **Scope:** Individual registration wizard, School profile & bulk registration manager, Excel import & passport matching workbench, batch payment selector, candidate tracker, photocard downloader & printable school report.
- **Required Implementation:**
  - `src/components/customer/neco/NecoNceeHub.tsx` + subcomponents (Individual Form, School Bulk Workspace, Excel Import Wizard, Multi-Passport Matcher, Candidate Status & Photo Card Drawer, Printable School Registration Report).
  - `DashboardConfigService.php`: add `'neco_ncee'` portal module (default `status: 'coming_soon'` or gated until Phase 8).
  - `CustomerDashboard.tsx`: integrate `'neco_ncee'` nav tab & routing; reuse `TransactionPinModal` and `useIdempotentOperation`.
- **Files & DB Components:** `/src/components/customer/neco/*`, `/src/components/customer/CustomerDashboard.tsx`, `/src/types.ts`, `/backend/services/DashboardConfigService.php`.
- **Dependencies:** Phase 3 API endpoints live on staging.
- **Security Rules:** Zero client-side trust of totals/eligibility; inline validation matching NECO rules; strict PIN prompt before debit; formula-safe CSV/report exports; authenticated blob download for Photo Cards.
- **Testing Requirements:** TypeScript build (`npm run build`), lint (`npm run lint`), responsive desktop/mobile browser verification on staging (individual flow, 50-row Excel upload, 20-passport multi-upload, partial batch checkout).
- **Deployment Requirements:** Build SPA bundle to staging `dist/` without activating production catalog.
- **Completion Criteria:** Clean TypeScript compile, lint pass, and staging UI verification for Customer, Student, and Agent portals.
- **Rollback Plan:** Toggle `neco_ncee` module `visible=false`/`status=coming_soon` in `role_dashboard_configs` or restore prior SPA build bundle.

---

### Phase 5 — HAMBAK MANUAL Admin & Staff Fulfilment Integration
- **Objective:** Connect NECO individual and bulk batches to the existing HAMBAK MANUAL engine (`HambakManualController` + `SuperAdminDashboard` + `HambakManualDashboard`).
- **Scope:** Extend `HambakManualController::VALID_DOMAINS` with `'neco_ncee'`, batch & per-candidate fulfilment actions, NECO Quota/Remita cost recording, per-candidate Photo Card upload + maker-checker verification + senior completion approval, partial/whole rejection & refund.
- **Required Implementation:**
  - `HambakManualController.php` + `ResultDocumentService.php`: add `'neco_ncee'` adapter handling batch header + candidate rows (`uploaded` photocard per candidate, bulk photocard ZIP/PDF upload with candidate matching, per-candidate verify/reject, batch completion gate requiring all paid candidates verified unless explicitly cancelled/refunded individually).
  - `AdminController` / NECO Catalog Admin controls: manage exam sessions, centre capacities, Unity Colleges, selling pricing vs internal fulfilment cost.
  - Frontend admin workspace inside `src/components/admin/manual/` (`ManualQueueTableView`, `ManualApplicationWorkspace`, NECO Batch Processing panel) honoring permission flags (`manual_fulfilment.view`, `.claim`, `.process`, `.upload_result`, `.verify_result`, `.approve`, `.reject`, `.cancel`).
- **Files & DB Components:** `/backend/controllers/HambakManualController.php`, `/backend/services/ResultDocumentService.php`, `/src/components/admin/manual/*`, `/src/components/admin/SuperAdminDashboard.tsx`.
- **Dependencies:** Phase 3 & Phase 4 completed on staging.
- **Security Rules:** Strict maker-checker (`staff A uploads ≠ staff B verifies ≠ senior approves` except `superadmin`); mandatory `ResultDocumentService::validateAndReleaseForCompletion` before customer download; `RefundGuardService` single-refund enforcement; zero provider secret/Remita credential exposure to unauthorized roles; redacted NIN in audit logs.
- **Testing Requirements:** Staging test of every permission role (`staff`, `manager`, `admin`, `superadmin`, unauthorized `support`), self-verify block test, batch completion gate block when a candidate photocard is unverified/missing.
- **Deployment Requirements:** Deploy updated backend & admin SPA bundle to staging.
- **Completion Criteria:** Operators can claim a NECO batch, inspect candidate biodata/passports, copy/export candidate sheet for `ncee.neco.gov.ng`, upload Photo Cards, verify, approve completion, and release to customer.
- **Rollback Plan:** Disable NECO admin action routes and restore previous `HambakManualController` / admin SPA artifacts.

---

### Phase 6 — Customer Delivery, Notifications & School Reporting
- **Objective:** Connect verified candidate Photo Cards, unified customer notifications, private download endpoints, ZIP pack export, and school summary/accounting reports.
- **Scope:** Release gate enforcement, `CustomerNotificationDispatcher` deduplicated notifications (in-app, inbox, email), individual PDF photocard & school batch ZIP downloads, school printable/CSV/PDF registration report.
- **Required Implementation:**
  - `CustomerNotificationDispatcher` integration for `neco_batch_submitted`, `neco_query_required`, `neco_candidate_completed`, `neco_batch_completed`, `neco_candidate_refunded` using unique `event_key`.
  - Authenticated Photo Card single stream & batch ZIP archive generator (streams from `PRIVATE_STORAGE_ROOT`, checks `release_status = 'released'` and `sha256_hash` integrity).
  - School printable registration & payment summary (paid vs unpaid candidates, NECO exam numbers, Unity College summary, formula-safe CSV/PDF).
- **Files & DB Components:** `/backend/services/CustomerNotificationDispatcher.php`, `/backend/services/ResultDocumentService.php`, `/backend/controllers/NecoNceeController.php`, `/src/components/customer/neco/*`.
- **Dependencies:** Phase 5 maker-checker completion flow operational on staging.
- **Security Rules:** Strict `release_status = 'released'` check; zero public URLs; zero unverified download leaks; `csvSafeCell` neutralization on all exported CSV cells; no private admin notes or internal portal cost exposed to customers/schools.
- **Testing Requirements:** Attempt downloading locked/unverified photocard (must deny HTTP 403/409); test tampered checksum detection; test duplicate notification suppression via `event_key`; verify ZIP pack contains only verified released photocards belonging to owning user.
- **Deployment Requirements:** Staging deploy and end-to-end delivery smoke test.
- **Completion Criteria:** End-to-end customer notification and verified photocard delivery verified across individual and bulk batches.
- **Rollback Plan:** Lock downloads via release gate / disable ZIP export endpoint while preserving verified records.

---

### Phase 7 — Full Security Audit, Load/Bulk Testing & Staging Verification
- **Objective:** Execute exhaustive end-to-end QA, security penetration tests, financial reconciliation, and bulk load testing (up to 500 candidates in one school batch) on isolated staging environment (`PHP 8.1+` + `MySQL/MariaDB`).
- **Scope:** Full validation (no new features except bug/security fixes discovered during audit).
- **Required Implementation & Tests:**
  - End-to-end individual lifecycle + school 200–500 candidate bulk lifecycle.
  - Concurrency tests: double-submit payment, simultaneous centre slot race at `249 -> 250` boundary, double refund attempt.
  - File upload tests: PHP webshell disguised as `.jpg`, `<svg>` XSS, polyglot PDF, >1MB passport, zip-bomb `.xlsx`, XXE `.xlsx`, Excel `=cmd|...` formula injection.
  - Wallet & ledger audit: balance equation `sum(CREDIT) - sum(DEBIT) == wallet.balance`, partial batch refunds, accounting profit tracking (`selling_price - neco_portal_cost - internal_fee`).
  - Browser verification across Customer, Agent, Staff, Manager, Admin, Superadmin views.
- **Files & DB Components:** Staging test harness scripts (`/scripts/tests/*` non-production), staging verification report.
- **Dependencies:** Phases 1–6 feature-complete on staging.
- **Security Rules:** Staging must use an isolated DB copy, isolated `STAGING_PRIVATE_STORAGE_ROOT`, and non-production Paystack/SMTP test keys (`no shared /home/.env production secrets`).
- **Completion Criteria:** 100% pass across functional, RBAC, upload security, financial ledger, and bulk performance tests; zero high/critical findings open.
- **Rollback Plan:** Fix-forward on staging or halt promotion to Phase 8.

---

### Phase 8 — Controlled Production Deployment & Go-Live Activation
- **Objective:** Controlled, reversible rollout of verified NECO NCEE Registration onto production HAMBAK TECH & SERVICES cPanel hosting.
- **Scope:** Pre-deploy full DB & filesystem backup, procedure-free SQL migration execution, PHP & SPA artifact deployment, private storage verification, post-deploy smoke test on inactive service SKU, deliberate admin activation (`is_active = 1` + dashboard publish), 72-hour hypercare monitoring.
- **Required Implementation:** Execute `/docs/projects/neco-ncee-registration/DEPLOYMENT_AND_ROLLBACK_PLAN.md` step by step.
- **Dependencies:** Phase 7 passed with written sign-off; live NECO NCEE portal centres, Unity Colleges, and current exam session verified.
- **Security Rules:** Zero disruption to existing live VTU/NIN/BVN/Printing/Wallet transactions; maintain `is_active = 0` until post-deploy verification passes.
- **Testing Requirements:** Production read-only health check, admin-only test session verification, small controlled pilot registration validation before opening public visibility.
- **Completion Criteria:** Zero production regressions, live pilot registration completes end-to-end cleanly, accounting ledger balances accurately.
- **Rollback Plan:** Immediate kill-switch (`service_catalogue.is_active = 0` + hide `neco_ncee` in `role_dashboard_configs`), restore prior PHP/SPA release if needed, execute migration rollback only if zero financial NECO transactions exist (otherwise preserve financial ledger & refund open orders cleanly).
