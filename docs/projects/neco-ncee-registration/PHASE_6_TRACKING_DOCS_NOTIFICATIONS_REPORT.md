# HAMBAK NECO NCEE — Phase 6 Completion & Staging Verification Report

**Phase:** Phase 6 — Customer Tracking, Documents & Notifications  
**Date:** 2026-12-05  
**Target Environment:** Isolated Staging (`https://staging.hambaktech.com.ng`, DB `qfqzpeqx_staging`, PHP `8.3.37`)  
**Production Status:** **Completely Untouched** (`public_html` and `qfqzpeqx_hambak` were never modified or accessed)  
**Verification Result:** **36/36 Live Staging Checks PASS** (`scripts/tests/test_neco_phase6_api.py`), `compile_applet` PASS, `tsc --noEmit` PASS

---

## 1. Files Created & Modified

### Created
- `/backend/database/migrations/2026_12_neco_ncee_phase6_upgrade.sql`
- `/backend/database/migrations/2026_12_neco_ncee_phase6_rollback.sql`
- `/backend/services/NecoNotificationService.php`
- `/backend/services/NecoCustomerTrackingService.php`
- `/src/components/customer/neco/NecoTrackingDashboard.tsx`
- `/scripts/tests/test_neco_phase6_api.py`
- `/docs/projects/neco-ncee-registration/PHASE_6_TRACKING_DOCS_NOTIFICATIONS_REPORT.md`

### Modified
- `/backend/core/SchemaSync.php` — added `syncNecoNceePhase6Schema()` chaining `syncNecoNceePhase5Schema()`.
- `/backend/services/CustomerNotificationDispatcher.php` — added strict `neco_ncee` release gate inside `checkReleaseGateViolation()`.
- `/backend/services/NecoAdminFulfilmentService.php` — wired non-blocking lifecycle notifications (`processing_started`, `clarification_required`, `result_available`, and release-gated `application_completed` strictly when `batch_completed === true`).
- `/backend/controllers/NecoNceeController.php` — bumped schema sync to Phase 6, wired `application_received` & ledger-verified `payment_confirmed` notifications, upgraded `streamCandidateDocument()` & `getBatchReport()`, and added thin Phase 6 handlers (`getTrackingOverview`, `listNecoNotifications`, `downloadBatchPhotocardsZip`, `downloadMultiPhotocardsZip`).
- `/backend/index.php` — registered 5 Phase 6 routes:
  - `GET /api/neco/tracking/overview`
  - `GET /api/neco/notifications`
  - `GET /api/neco/candidates/:id/photocard`
  - `GET /api/neco/batches/:id/photocards-zip`
  - `POST /api/neco/photocards/download-zip`
- `/src/types.ts` — added `NecoTrackingCandidate`, `NecoTrackingBatchTotals`, `NecoTrackingBatch`, `NecoTrackingOverviewResponse`, `NecoNotificationItem`.
- `/src/lib/api.ts` — added `getNecoTrackingOverview`, `listNecoNotifications`, `downloadNecoCandidatePhotocard`, `downloadNecoBatchPhotocardsZip`, `downloadNecoMultiPhotocardsZip`.
- `/src/components/customer/neco/NecoNceeHub.tsx` — added **Tracking & Downloads** tab and deep-link hash handling (`#neco-ncee?tab=tracking&ref=...`).
- `/src/components/customer/DashboardOverview.tsx` — updated NECO NCEE Registration quick-card subtitle.
- `/docs/projects/neco-ncee-registration/PHASE_APPROVAL_TRACKER.md` — recorded Phase 6 staging verification status.

---

## 2. Database Changes (Additive & Rollback-Safe)
- Added `neco_document_downloads` table (`2026_12_neco_ncee_phase6_upgrade.sql` / `SchemaSync::syncNecoNceePhase6Schema`) to audit all single photo card, multi-select ZIP, batch ZIP, and batch CSV report downloads alongside existing `FootprintService` logs.
- Rollback SQL provided in `2026_12_neco_ncee_phase6_rollback.sql`.
- Pre-deployment staging DB backup captured and gzip-verified (`124,461` bytes) at `/home/qfqzpeqx/backups/staging_pre_neco_p6_20261205/qfqzpeqx_staging_pre_p6.sql.gz`.

---

## 3. Customer & School Dashboard Implementation
- **Individual Registration History:** Shows application reference, candidate name, examination year, payment status, processing status, submission date, latest human-readable status update, NECO exam number, download count, secure single photo card download button (locked until verified & released), and multi-select ZIP download.
- **School Batch Tracking Dashboard:** Shows school profile header, batch reference, examination year, actual row-level totals (`total_registered`, `paid_candidates`, `completed_candidates`, `outstanding_candidates`, `rejected_cancelled_candidates`, `released_photocards_count`), accurate progress bar, explicit **Partially Completed** badge (one completed candidate never marks an incomplete batch as completed), expandable candidate records, batch photo cards ZIP download, multi-select ZIP download, completion report CSV download, and in-app report preview modal.
- **NECO Notification History:** Displays strictly owned NECO lifecycle notifications from HAMBAK's shared `notifications` table.
- **Responsive & Theme Support:** Desktop data tables (`hidden md:block`) and mobile stacked cards (`md:hidden`), full Light/Dark theme support, zero `window.alert`.

---

## 4. Live Staging Verification Summary (`36/36 PASS`)
- **Unauthenticated Access:** `5/5` endpoints rejected with HTTP `401`.
- **Tracking & Confidentiality:** Overview returned HTTP `200`, all required individual fields present, private API download URLs only (zero permanent public URLs), **0 confidential cost/admin keys leaked**.
- **Partial vs. Full Batch Totals:** 1/2 completed batch reported `completed_candidates=1`, `outstanding_candidates=1`, `progress_percent=50`, `is_partially_completed=true`, `is_fully_completed=false`, `status='processing'`. After releasing candidate 2, reported `2/2`, `100%`, `is_fully_completed=true`, `status='completed'`.
- **Ownership & IDOR Isolation:** Customer B saw `0` records & `0` notifications belonging to Owner A, and received HTTP `403` on single photocard, batch ZIP, batch report JSON, and multi-select POST ZIP attempts. Non-existent ID returned HTTP `404`.
- **Document Download Security:**
  - Unreleased candidate blocked (`403 DOCUMENT_NOT_RELEASED`).
  - Tampered `result_document_ref` pointing to another candidate blocked (`403 DOCUMENT_OWNERSHIP_MISMATCH`).
  - Released candidate streamed valid `%PDF-` with `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0`, `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment`.
  - Batch ZIP & multi-select POST ZIP contained **only** released/verified/SHA-256-valid PDFs + `MANIFEST.txt` listing pending exclusions; `0` leftover temp ZIP files in private `.tmp/`.
  - Completion report CSV returned `Photocard Released` column with formula-safe cell escaping.
  - All 4 download types logged in `neco_document_downloads` (`single_photocard`, `batch_photocard_zip`, `multi_photocard_zip`, `batch_report_csv`).
- **Notifications (Reusing `CustomerNotificationDispatcher`):**
  - All 6 event types delivered and listed (`application_received`, `payment_confirmed`, `processing_started`, `additional_info_required`, `photocard_available`, `registration_completed`).
  - Fake/unconfirmed payment ref blocked (`payment_not_confirmed_in_ledger`).
  - Premature photocard blocked (`neco_candidate_not_completed_or_verified`).
  - Premature batch completion blocked on 1/2 partial batch (`neco_batch_not_completed`).
  - Duplicate dispatch deduplicated (`1` row per `event_key`).
  - Customer notification preference (`in_app: false`) respected (`0` rows inserted).
- **PHP Syntax & Build:** All 7 uploaded PHP files passed PHP `8.3.37` `TOKEN_PARSE`; Vite `dist/` built (34 files extracted) and `tsc --noEmit` exited `0`; staging root returned HTTP `200`.

---

## 5. Cleanup & Remaining Issues
- All synthetic QA accounts, school profiles, sessions, centres, batches, candidates, transactions, PDFs, notifications, downloads, `_tmp_p6_dist.zip`, and `_tmp_p6_qa.php` were cleaned and verified removed via cPanel `Fileman/list_files` (`[]`).
- **Remaining Issues:** None. Phase 6 is ready for owner review and approval prior to Phase 7.
