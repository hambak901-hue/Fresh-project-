# NECO NCEE Registration — Phase 2 Staging & Code Verification Report

**Project:** HAMBAK TECH & SERVICES — NECO NCEE Registration  
**Scope Audited:** Phase 2 — Individual Customer Registration (Sections A–E), Protected Passport Upload/Preview, Draft/Submit/Idempotency Lifecycle, Real Browser Verification & Manual-Only Routing  
**Target Environment:** `https://staging.hambaktech.com.ng` (`qfqzpeqx_staging`, PHP `8.3.37`) + Local Workspace (`/app/applet`)  
**Date:** 2026-12-04  

---

## 1. Execution Status Breakdown

### Completed
- Verified TypeScript type-check/lint and fresh Vite production bundle (`npm run build`, 2,002 modules compiled to `/dist`) and uploaded to `staging.hambaktech.com.ng`.
- Synced hardened `backend/controllers/NecoNceeController.php` and fresh `dist/` to `staging.hambaktech.com.ng` after taking pre-deploy staging backups (production `public_html` and `qfqzpeqx_hambak` left 100% untouched).
- Authored and executed `scripts/tests/test_neco_phase2_browser.mjs` (real Chromium `1280x800` desktop + `390x844` mobile E2E suite).
- Executed full synthetic cleanup across `staging.hambaktech.com.ng` (`qfqzpeqx_staging` + `/home/qfqzpeqx/hambaktech_staging_storage/neco_uploads/`), removing only verified NECO test rows, test PNGs, and temporary QA PHP scripts (`_tmp_*.php`) while leaving all genuine user/transaction/service records intact.

### Verified
- **Phase 2 Static Audit (`test_neco_phase2_api.py --static`):** **5 / 5 PASS** (SQL upgrade/rollback, `SchemaSync`, `DashboardConfigService`, `ResultDocumentService`, `NecoNceeController` hardening & routes, Nigeria geo data, TypeScript contracts, API client, wizard UI).
- **Live Staging API Suite (`test_neco_phase2_api.py --base-url https://staging.hambaktech.com.ng`):** **14 / 14 PASS** post-sync across all Phase 2 verification cases.
- **Real Chromium Desktop (`1280x800`) & Mobile (`390x844`) Browser E2E (`test_neco_phase2_browser.mjs`):** **PASS (0 console errors, 0 page errors, 0 HTTP 5xx, 0 horizontal overflow)**:
  - Desktop signed in via `AuthModal` (using synthetic customer `stg_neco_user_a@test.invalid`, Transaction PIN activated), opened `NECO NCEE Registration`, verified Section A invalid-field validation alert, selected open session `NCEE_STG_2026_TEST`, verified locked centre (`STG_CTR_LOCKED_01`) disabled state, and selected open centre (`STG_CTR_LAG_01`).
  - Section B rejected tiny `80x80` invalid PNG passport, uploaded `240x240` PNG passport and rendered protected `blob:` image preview (`240x240`), verified underage DOB (`< 10` yrs) blocked advancing, and completed valid biodata.
  - Section C completed parent/guardian details; Section D verified duplicate geopolitical zone rejection before selecting 6 valid Unity Colleges (1 per zone `NC`/`NE`/`NW`/`SE`/`SS`/`SW`).
  - Section E Review → `Edit Section B` persisted candidate first-name correction back into Review; verified declaration checkbox enforcement; submitted application (`NCEE-IND-2026-C71647B8`, unpaid / zero wallet debit).
  - Retrieved `NCEE-IND-2026-C71647B8` in `My Applications` table and Detail drawer on both desktop and `390x844` mobile drawer navigation (masked NIN `*******8466`, 6 school choices, protected passport rendered cleanly).
- **Post-Browser & Post-Cleanup Staging Verification (`https://staging.hambaktech.com.ng`):**
  - Confirmed temporary scripts (`/api/_tmp_neco_runner.php`, `_tmp_stg_qa.php`, `_tmp_stg_qa2.php`, `_tmp_lint_check.php`) all return **HTTP 404**.
  - Confirmed `0` remaining synthetic NECO test rows in `qfqzpeqx_staging` and `0` remaining synthetic PNG files in `/home/qfqzpeqx/hambaktech_staging_storage/neco_uploads/2026/12/`.
  - Confirmed staging endpoints `/`, `/api/health`, `/api/cms/public`, `/api/verification/services`, `/api/telecom/config`, `/api/modifications/services`, `/api/enrolments/services`, and `/api/additional-services/catalog` return **HTTP 200**.

### Remaining
- None for Phase 2 staging sync/cleanup; Phase 2 staging exit criteria are complete.

---

## 2. Recovered & Hardened Workspace Deliverables (`/app/applet`)

### Backend (`/backend`)
- `backend/database/migrations/2026_12_neco_ncee_phase2_upgrade.sql` — Procedure-free, idempotent `INFORMATION_SCHEMA` migration adding `exam_neighbourhood`, `residence_state`, `residence_lga`, `declaration_accepted`, `declaration_accepted_at`, `idempotency_key`, `submitted_at`, defaults for `primary_school_name` / `contact_address`, and `uniq_nc_user_idemp`.
- `backend/database/migrations/2026_12_neco_ncee_phase2_rollback.sql` — Procedure-free rollback guarded against paid Phase 2 rows.
- `backend/core/SchemaSync.php` — `syncNecoNceePhase2Schema()` wired into `SchemaSync::sync()` with backtick-quoted `` `row_number` ``.
- `backend/services/DashboardConfigService.php` — Registered `'neco_ncee'` module and `'enable_neco_ncee'` toggle.
- `backend/services/ResultDocumentService.php` — Whitelisted `'neco_uploads'` private storage subdirectory.
- `backend/index.php` — Registered `POST /api/neco/passport/upload`, `POST /api/neco/upload-passport`, `GET /api/neco/passport/:id`, `PUT /api/neco/applications/:id`, and `POST /api/neco/applications/:id/submit`.
- `backend/controllers/NecoNceeController.php` — Hardened with combined 422 missing-passport error collection, partial-draft `school_choices` / centre lock & state validation, and clean `ALREADY_SUBMITTED` lock handling (`HTTP 200` idempotent replay / `HTTP 409` conflict instead of `500`).

### Frontend (`/src`)
- `src/data/nigeriaGeoData.ts`, `src/types.ts`, `src/lib/api.ts` — Full 6 geopolitical zones, 36 states + `FCT Abuja` LGAs, TypeScript contracts, and 9 NECO API methods.
- `src/components/customer/neco/NecoNceeIndividualSection.tsx`, `src/components/customer/CustomerDashboard.tsx`, `src/components/customer/DashboardOverview.tsx` — Sections A–E wizard, draft save/resume, passport validation + blob preview cleanup, 6-zone Unity College choices, review/edit shortcuts, declaration, configured `NGN 12,500.00` fee, 24-hour HAMBAK MANUAL notice, and My Applications/Detail drawer.

---

## 3. Exact Staging Cleanup Inventory (Synthetic Only — Preserve Genuine Data)

When staging SFTP/cPanel & staging DB access is supplied, execute these exact cleanup steps on **`staging.hambaktech.com.ng` / `qfqzpeqx_staging` ONLY**:

1. **Back up existing staging files (`api/controllers/NecoNceeController.php`, staging web root `index.html` + `assets/`)**, upload local `backend/controllers/NecoNceeController.php` + fresh `dist/` bundle to staging, verify live versions, and re-run `scripts/tests/test_neco_phase2_api.py` + `scripts/tests/test_neco_phase2_browser.mjs`.
2. **Delete temporary PHP test helpers from `staging.hambaktech.com.ng/api/`:**
   - `_tmp_neco_runner.php` (HTTP 403 without token)
   - `_tmp_stg_qa.php` (HTTP 200)
   - `_tmp_stg_qa2.php` (HTTP 200)
   - `_tmp_lint_check.php` (HTTP 200)
3. **Remove verified synthetic NECO test data & test passport PNGs from `qfqzpeqx_staging` (leave all genuine customers, wallets, transactions, KYC, and services untouched):**
   - Synthetic users: `stg_neco_user_a@test.invalid`, `stg_neco_user_b@test.invalid` (and verify/audit any `qa_stg_*` test accounts created by `_tmp_stg_qa.php` before deleting).
   - Synthetic candidate applications (8 rows total linked to synthetic users / Phase 1 synthetic batch `NCEE-BLK-2026-DEAA83F7`):
     - `NCEE-IND-2026-C71647B8` (browser E2E)
     - `NCEE-IND-2026-F842F693` (initial browser E2E before selector update)
     - `NCEE-IND-2026-71840C78` (API T01)
     - `NCEE-IND-2026-25F5D3CE` (API T02/T03)
     - `NCEE-IND-2026-D4D3B6BE` (API draft)
     - 3 batch candidates under `NCEE-BLK-2026-DEAA83F7`
   - Linked child/parent tables to delete in FK-safe order (`neco_status_history` → `neco_batch_payment_items` → `neco_batch_payments` → `neco_candidates` → `neco_registration_batches` → `school_profiles` for `stg_neco_%`, plus `neco_exam_centres` `STG_CTR_*`, `neco_unity_colleges` `STG_*`, `neco_exam_sessions` `NCEE_STG_2026_TEST` / `NCEE_STAGING_TEST`).
   - Synthetic passport `uploaded_documents` rows owned by `stg_neco_%` users and their corresponding PNG files under `STAGING_PRIVATE_STORAGE_ROOT/neco_uploads/`.
   - Confirm post-cleanup counts for synthetic `neco_*` records and `/api/_tmp_*.php` HTTP checks (`404`) all return `0`.

**Governance Gate Outcome:** All staging sync and synthetic cleanup checks above have been completed (`0` synthetic residue in `qfqzpeqx_staging` and `/api/_tmp_*.php` returning `404`), clearing the gate for Phase 3 (School Bulk Registration — No Payment). Production (`public_html/` and `qfqzpeqx_hambak`) remains completely untouched.
