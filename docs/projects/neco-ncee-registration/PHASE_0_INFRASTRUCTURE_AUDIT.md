# Phase 0 — Existing Manual Infrastructure Audit Report

**Audit Date:** 2026-12-04 (Audit Only — Zero Code or Database Modifications Executed)  
**Scope:** Backend (`/backend`), Database (`/backend/database`), Frontend (`/src`), Web Server Config (`/.htaccess`, `/backend/.htaccess`)

---

## 1. Verified Infrastructure Inventory

### A. Manual Routing & Fulfilment Engine (Phases 3–5)
1. **Fulfilment Router (`/backend/services/FulfilmentRouterService.php`, 1,486 lines):**
   - `VALID_MODES`: `'provider_instant'`, `'provider_async'`, `'internal_manual'`.
   - `INSTANT_REGISTRY_KEYS`: 13 VTU/instant lookup keys explicitly blocked from manual routing.
   - `resolveRoute()` reads `service_catalogue` and determines fulfilment mode (`internal_manual` forces `provider_id = 'hambak_manual'` / `'internal_manual'`).
   - `buildOrderRoutingMetadata()` snapshots immutable `routing_snapshot` JSON, calculates `sla_due_at` from `sla_hours`, and stores `internal_fulfilment_cost` at submission time so live catalog edits never retroactively mutate historical orders.
   - `isInternalManualOrder()` checks historical order snapshot (`fulfilment_mode === 'internal_manual'` or provider `'hambak_manual'`/`'internal_manual'`) without mutating or re-reading live catalog.

2. **HAMBAK MANUAL Controller (`/backend/controllers/HambakManualController.php`, 3,682 lines):**
   - `VALID_DOMAINS`: `['nin_modification', 'bvn_modification', 'additional_service', 'enrolment', 'verification']`.
   - `TERMINAL_STATUSES`: `['completed', 'refunded', 'rejected', 'failed', 'cancelled']`.
   - `SENIOR_APPROVAL_ROLES`: `['manager', 'admin', 'superadmin']`.
   - Lifecycle implemented across all 5 current domains:
     1. Queue filtering (`unassigned`, `my_assigned`, `doc_review`, `clarifications`, `result_verification`, `completion_approval`, `completed`, `rejected_cancelled`, `staff_workload`)
     2. `claimOrder()` / `assignOrder()` / `acceptOrder()` with `manual_fulfilment_assignment_history`
     3. Internal operator notes (`manual_fulfilment_notes`) & document review checklist (`document_review_checklist` JSON)
     4. `requestClarification()` / `reviewClarification()` + customer `submitAdditionalInfo()` + optional `clarification_deadline`
     5. `updateStatus()` (`under_review`, `assigned`, `processing`, `query_required`)
     6. `uploadResultDocument()` -> registers document in `identity_result_documents` with `result_verification_status = 'pending_verification'`, `release_status = 'locked'`
     7. `verifyResult()` -> enforces maker-checker (`uploaded_by !== verifier_id` unless `superadmin`)
     8. `approveCompletion()` -> requires senior role + maker-checker (`uploader/verifier`), invokes `ResultDocumentService::validateAndReleaseForCompletion()`, marks order `completed`, triggers `CustomerNotificationDispatcher`, records `FootprintService` + `AdminAuditService`
     9. `rejectOrder()`, `cancelOrderAdmin()`, `cancelOrderCustomer()` -> calls `RefundGuardService` + `WalletService::attemptConfirmedRefund()`.

3. **Customer Manual Reference Workflow (`/backend/controllers/ModificationController.php`, 4,533 lines; `EnrolmentController.php`; `AdditionalServicesController.php`):**
   - Document pre-upload before submission (`POST .../upload-document` -> `uploaded_documents`).
   - Submission flow (`submit()`): customer consent assertion -> `idempotency_key` replay lookup (`uniq_*_user_idemp`) -> catalog & active check -> dynamic schema/required field check -> document linking validation -> KYC tier limit check (`service_security_rules`) -> transaction PIN validation (`PinSecurityService::requireValidPin()`) -> tier & price resolution (`service_manual_cost_tiers`) -> single SQL transaction with `SELECT ... FOR UPDATE`, atomic `WalletService::debit()`, order insert, `linkUploadedDocuments()`, status history insert, `FootprintService`, and `CustomerNotificationDispatcher`.
   - Customer self-cancel (`POST /api/manual-orders/:domain/:id/cancel`): strictly allowed only while order is `pending` AND unclaimed/unassigned (`claimed_by IS NULL AND assigned_to IS NULL`).

---

### B. Authentication, Roles & RBAC (`/backend/core/Auth.php` & `/backend/services/DashboardConfigService.php`)
- **Verified Portal Roles (`users.role` ENUM):** `'customer'`, `'student'`, `'agent'`.
- **Verified Console Roles:** `'support'`, `'staff'`, `'manager'`, `'admin'`, `'superadmin'`.
- **Verified Auth Mechanisms:** HMAC-SHA256 JWT backed by `user_sessions` (`jti`, `token_version`, user-agent fingerprint `uaf`, idle sliding expiration for console roles), `Auth::requireVerifiedEmail()` enforcing `email_verified = 1`, `Auth::requireConsoleRole()`, `Auth::canAccessManualRecord()`, `Auth::isManualFulfilmentSupervisor()`.
- **Verified Manual Fulfilment Permissions (`DashboardConfigService::ALLOWED_PERMISSIONS`):**
  - `manual_fulfilment`, `manual_fulfilment.view`, `manual_fulfilment.claim`, `manual_fulfilment.assign`, `manual_fulfilment.process`, `manual_fulfilment.query`, `manual_fulfilment.upload_result`, `manual_fulfilment.verify_result`, `manual_fulfilment.approve`, `manual_fulfilment.reject`, `manual_fulfilment.cancel`, `manual_fulfilment.manage`.
- **Gap Identified for NECO:** There is **no `school` user role or `school_profiles` entity** in `schema.sql` yet. Existing `customer` / `agent` accounts can submit individual orders, while institutional/school bulk coordinators need structured school metadata (`school_profiles`) without breaking existing `users.role` ENUM or creating a separate authentication system.

---

### C. Financial Integrity, Wallet & Refunds
1. **`WalletService.php`:**
   - Enforces row-level locking (`SELECT ... FROM wallets WHERE user_id = ? FOR UPDATE`).
   - Maintains `wallets.balance` (`CHECK balance >= 0.00`), immutable `wallet_ledger` (`entry_type` CREDIT/DEBIT, `balance_before`, `balance_after`, unique `reference`), `transactions` (`idempotency_key` unique), and mirrors `users.wallet_balance`.
   - `attemptConfirmedRefund()` records atomic refund credits safely.
2. **`RefundGuardService.php`:**
   - Cross-prefix idempotency check scanning `REFUND_`, `MREF_`, and `REV_` references across ledger/transactions to prevent duplicate refunds or concurrent refund races.
3. **`WalletController.php`:**
   - Live automated funding is powered by **Paystack** (card/bank checkout + Dedicated Virtual Accounts / DVA); manual bank funding toggle is disabled (`manual_funding_enabled = false`).
4. **`ManualCostAndAuditService.php`:**
   - Tracks `internal_fulfilment_cost` separately from customer `selling_price` and `wholesale_cost`, supports `service_manual_cost_tiers` (standard vs express SLA hours/days), and logs changes in `manual_cost_audit_logs`.

---

### D. Secure Document Management (`/backend/services/ResultDocumentService.php`, 3,754 lines — Phase 6)
- **Private Storage Root Resolution:** Resolves `PRIVATE_STORAGE_ROOT` / `STAGING_PRIVATE_STORAGE_ROOT` outside web `DOCUMENT_ROOT`, falling back to `private_storage_v1` / `staging_private_storage_v1` / `backend/storage`. Hardened subdirectories: `['results', 'uploads', 'printing', 'enrolment_samples', '.tmp']` protected with `.htaccess` (`Deny from all` / `Require all denied`), `index.php`, and `0750`/`0640` permissions.
- **Upload Validation (`validateSupportingDocumentFile()`):**
  - Blocks double extensions (`BLOCKED_EXTENSION_SEGMENTS` including `php`, `phtml`, `phar`, `svg`, `html`, `htm`, `js`, `exe`, `sh`).
  - Scans raw bytes for `<svg`, `<?php`, `<script`, `<html`.
  - Uses PHP `finfo` MIME detection + magic byte verification + GD (`getimagesizefromstring` + `imagecreatefromstring`) for `jpg/jpeg/png/webp` (dimensions `10x10`..`16000x16000`), and `validatePdfBytes()` (`%PDF-1.x/2.x` + `endobj` + `%%EOF`) for PDFs.
  - Current constants: `MAX_SUPPORTING_DOC_BYTES = 5242880` (5 MB), `MAX_PDF_BYTES = 15728640` (15 MB).
- **Result Versioning & Release Gate (`identity_result_documents`):**
  - Tracks `version_number`, `is_current`, `supersedes_document_id`, `verification_status`, `release_status` (`locked` | `released` | `revoked`), `sha256_hash`, `storage_root_key`, `relative_path`.
  - `validateAndReleaseForCompletion()` verifies file existence on disk, recalculates SHA-256 checksum, enforces maker-checker status, and atomically sets `release_status = 'released'`.
  - `streamResultDocument()` blocks any download when `isCustomerResultReleased()` is false.
- **Key Architectural Gaps for NECO NCEE:**
  1. `identity_result_documents.domain` ENUM currently allows only `('modification', 'enrolment', 'verification')`. It must be expanded or bridged cleanly for NECO NCEE candidate photocards.
  2. Existing manual workflows model **1 order = 1 applicant = 1 `result_document_id`**. NECO School Bulk Registration models **1 batch = N candidates = N passport photos + N Photo Cards**, where partial completion or partial cancellation/refund can occur per candidate inside a paid batch.
  3. **Zero Excel parser exists** in PHP (`backend/`) or JS (`/package.json` has `jspdf`, `lucide-react`, React 19, Vite 8 — zero `.xlsx` libraries).

---

### E. Notifications, Status Normalization & Audit Logs
- **`StatusNormalizationService.php`:** Canonical statuses: `pending`, `processing`, `under_review`, `assigned`, `query_required`, `completed`, `failed`, `rejected`, `cancelled`, `refunded`.
- **`CustomerNotificationDispatcher.php`:** Dispatches coordinated in-app notifications (`notifications`), customer inbox messages (`customer_messages`), and transactional emails (`MailService`), deduplicated via unique `(user_id, event_key)` constraints added in Phase 6B migration.
- **`FootprintService.php` & `AdminAuditService.php`:** Record customer/system actions in `activity_footprints` and immutable admin changes in `audit_logs` with automated redaction of NIN, BVN, PINs, passwords, and binary payloads.

---

### F. Frontend Architecture (`/src`)
- **Admin Shell:** Unified console is `/src/components/admin/SuperAdminDashboard.tsx` (note: `AdminDashboard.tsx` does not exist).
- **HAMBAK MANUAL UI:** Already integrated via `/src/components/admin/HambakManualDashboard.tsx` and `/src/components/admin/manual/*` (`ManualOverviewView.tsx`, `ManualQueueTableView.tsx`, `ManualApplicationWorkspace.tsx`, `ManualHistoryView.tsx`, `ManualStaffWorkloadView.tsx`, `ManualConfirmModal.tsx`, `ManualDocPreviewModal.tsx`, `manualUtils.ts`), using permission-gated menu tabs (`hm_overview` through `hm_staff_workload`).
- **Customer Shell:** `/src/components/customer/CustomerDashboard.tsx` renders dynamic navigation sections driven by `baseNavSections` merged with `DashboardConfigService` published module settings (`role_dashboard_configs`), and uses `/src/lib/idempotency.ts` (`useIdempotentOperation`, `buildOperationSignature`) and `TransactionPinModal.tsx`.

---

### G. Hosting & Database Constraints (cPanel)
- **Apache (`/.htaccess`, `/backend/.htaccess`):** Configured for `ea-php83`, SPA rewrites (`index.html`), `/api/*` routing to `api/index.php`, `Authorization` header passthrough, and blocking web access to `.sql`, `.md`, `.env`, `.log`, `backend/`, `storage/`, `config/`.
- **MySQL/MariaDB Migration Rules:** Confirmed by Phases 5B, 6B, 7G, and 8 migrations — all SQL upgrades/rollbacks **must be 100% procedure-free** (using `@var` + `INFORMATION_SCHEMA` + `PREPARE/EXECUTE/DEALLOCATE PREPARE`) because cPanel shared database users frequently lack `CREATE PROCEDURE` / `CREATE ROUTINE` / `SUPER` privileges.
