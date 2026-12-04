# Frontend & Backend Architecture — NECO NCEE Registration

**Runtime Stack:** React 19 + TypeScript + Tailwind CSS v4 (Vite SPA) → PHP 8.1+ REST API (`/backend`) → MySQL 8.0+ / MariaDB 10.11+ (cPanel Shared Hosting)

---

## 1. End-to-End Component Integration Map

```
Customer / Agent / School Coordinator
   └── CustomerDashboard.tsx  (Module key: 'neco_ncee' via DashboardConfigService)
          ├── IndividualRegistrationWizard  (single student flow)
          ├── SchoolProfileModal / Panel      (school metadata)
          ├── SchoolBulkWorkspace           (draft table, Excel import, multi-passport matcher)
          ├── BatchPaymentCheckout          (TransactionPinModal + useIdempotentOperation)
          └── BatchTracker & Reports        (Photo Card download, ZIP export, School Report)
                 │
                 ▼ HTTPS REST + JWT + Transaction PIN + Idempotency Key
        backend/index.php (/api/neco/*)
                 │
                 ▼
        NecoNceeController.php
          ├── NecoValidationService.php     (Sept 10+ DOB, 6-zone colleges, 250-cap centre, NIN)
          ├── NecoExcelParserService.php    (Pure-PHP ZipArchive + SimpleXML parser & template)
          ├── ResultDocumentService.php     (Private storage: neco_uploads & neco_results)
          ├── WalletService.php             (Row-locked SELECT...FOR UPDATE debit/refund)
          └── FulfilmentRouterService.php   (Enforces internal_manual + SLA snapshot)
                 │
                 ▼ Shared Queue & Fulfilment State
        HambakManualController.php (Domain: 'neco_ncee')
          ├── SuperAdminDashboard.tsx -> HambakManualDashboard.tsx
          │      └── ManualQueueTableView / ManualApplicationWorkspace + NecoBatchAdminPanel
          ├── Maker-Checker Verification + Senior Completion Approval
          ├── ResultDocumentService::validateAndReleaseForCompletion()
          ├── RefundGuardService + WalletService::attemptConfirmedRefund()
          └── CustomerNotificationDispatcher + FootprintService + AdminAuditService
                 │
                 ▼ Authorized Human Operator
        Official NECO Portal (https://ncee.neco.gov.ng/ + Remita TSA Quota)
```

---

## 2. Backend Module Layout (`/backend`)
1. **Controllers (Phase 1 Implemented + Future Extensions):**
   - **Implemented (Phase 1):** `/backend/controllers/NecoNceeController.php` — Phase 1 foundation implementing config/sessions retrieval, admin session/Unity College/exam centre setup, individual candidate draft creation & retrieval (`batch_id = NULL`), school profile CRUD, school bulk batch creation, and multi-candidate batch insertion with manual-only routing enforcement, IDOR scoping, and encrypted NIN handling. *(Payment/checkout, Excel import, passport uploads, and ZIP photocard streaming remain deferred to Phases 2–6.)*
   - **Extended (Phase 1 Foundation):** `/backend/controllers/HambakManualController.php` — `'neco_ncee'` added to `VALID_DOMAINS`, `fetchAllManualOrders()`, `loadManualOrder()`, `formatUnifiedOrder()`, `loadStatusHistory()`, `appendDomainHistory()`, `performAdminCancellation()`, `rejectAndRefundManualOrder()`, and `tableForDomain('neco_ncee') => 'neco_registration_batches'`.
   - **Extended (Phase 1):** `/backend/core/SchemaSync.php` — `syncNecoNceePhase1Schema()` aligns MySQL tables and inactive catalog entries idempotently.
   - **Wired Routes (Phase 1):** `/backend/index.php` registers `/api/neco/*` and `/api/admin/neco/*` routes.
2. **Services:**
   - **Extended (Phase 1):** `/backend/services/FulfilmentRouterService.php` — enforces strict `internal_manual` / `hambak_manual` lock (`NECO_MANUAL_ONLY_KEYS`, `isManualOnlyService()`) blocking external provider dispatch, mode overrides, and external mappings; counts submitted NECO batches.
   - **Extended (Phase 1):** `/backend/services/ResultDocumentService.php` — maps `'neco_ncee'` domain to `neco_registration_batches` and `/api/neco/batches/:id/photocards-zip`.
   - **Planned (Phase 2):** `/backend/services/NecoValidationService.php` & `/backend/services/NecoExcelParserService.php` (pure-PHP `ZipArchive` + `SimpleXML` Excel parser, passport upload validation, and Sept 10+ cutoff validation).
   - **Planned (Phase 4):** `/backend/services/DashboardConfigService.php` portal module registration (`neco_ncee`).
   - **Reused As-Is:** `Auth.php`, `Database.php`, `Encryption.php`, `WalletService.php`, `RefundGuardService.php`, `PinSecurityService.php`, `StatusNormalizationService.php`, `CustomerNotificationDispatcher.php`, `FootprintService.php`, `AdminAuditService.php`.

---

## 3. Frontend Module Layout (`/src`)
1. **Customer & School Portal (`/src/components/customer/neco/`):**
   - Integrated directly inside `/src/components/customer/CustomerDashboard.tsx` (matching existing pattern of `NinServicesPage.tsx`, `PrintingServicesPage.tsx`, `TelecomPage.tsx`).
   - Uses existing `src/lib/idempotency.ts` (`useIdempotentOperation`, `buildOperationSignature`), `TransactionPinModal.tsx`, `AuthContext`, and Tailwind v4 theme variables (no inline styles, no separate auth flow).
   - Components:
     - `NecoNceeHub.tsx` — Top-level tabs (`Individual Registration`, `School Bulk Workspace`, `My Batches & History`, `School Profile`) + active session banner & pricing summary.
     - `NecoIndividualForm.tsx` — Validated 1-student wizard with live 10-year September eligibility check, 6-geopolitical-zone Unity College dropdowns, State/LGA/Centre picker showing live remaining quota, and `<1MB` Passport upload preview.
     - `NecoSchoolBulkWorkspace.tsx` — Draft management table (inline add/edit/delete candidate, status badges: `Valid`, `Invalid`, `Needs Passport`, `Paid`), Excel import drawer, chunked multi-passport uploader & filename matcher, and checkbox-driven **Selected-Candidate Payment** checkout bar.
     - `NecoBatchDetailDrawer.tsx` — Candidate-by-candidate tracking, clarification reply modal, customer cancel button (when `pending` & unclaimed), individual Photo Card preview/download, bulk ZIP Photo Card download, and printable School Summary Report.
2. **Admin & HAMBAK MANUAL Console (`/src/components/admin/`):**
   - Integrated into existing `/src/components/admin/SuperAdminDashboard.tsx` and `/src/components/admin/HambakManualDashboard.tsx`.
   - `ManualQueueTableView.tsx` gains `'neco_ncee'` filter chip showing `Individual` vs `School Bulk (X/N candidates)` badges.
   - `ManualApplicationWorkspace.tsx` embeds `NecoManualBatchWorkspace.tsx` when `domain === 'neco_ncee'`:
     - Displays batch header, school contact card, NECO Quota/Remita cost reference tracker, operator CSV/clipboard export pack (`csvSafeCell`), candidate roster with passport viewer, per-candidate NECO Exam Number & Photo Card upload (or batch ZIP/multi-PDF photocard matcher), and maker-checker verify / senior approve controls.
   - Admin Service Pricing & Catalog area adds NECO Session / Centre / Unity College setup tab (`NecoCatalogAdminView.tsx`).

---

## 4. State Synchronization & Concurrency Safeguards
- **Draft vs Committed Isolation:** Candidates start in `draft` (`payment_status = 'unpaid'`). Centre slots (`hambak_committed_count`) and wallet funds are touched **only** inside the atomic payment transaction.
- **Selected-Candidate Partial Checkout:** Paying for `M` selected valid candidates out of `N` draft rows splits those `M` candidates into an active paid queue state (`status = 'pending'`) OR creates a clean submitted sub-batch while leaving `N - M` invalid/unselected candidates safely editable in the draft workspace. *(Recommended architecture: either split paid candidates into a committed submitted batch automatically when partially checking out a draft, OR allow candidate-level queue tracking on `batch.status`. Splitting committed `M` candidates into a submitted `neco_registration_batches` record while leaving `N-M` in the original draft batch makes HAMBAK MANUAL SLA, assignment, and completion gating 100% deterministic!)*
