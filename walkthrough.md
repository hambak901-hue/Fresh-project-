# Security Summary

**Reviewed Files**: 36 (Phase 5 backend controllers, services, database schema/migrations, auth/security core, protected provider adapters, and HAMBAK Manual frontend dashboard modules)
**Issues Resolved**: 3

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Premature Result Document Release | `backend/services/ResultDocumentService.php` & `backend/controllers/VerificationController.php` | 674, 725, 780 & 743, 912, 1960, 2925 | On `internal_manual` orders, uploading a draft official PDF set `result_document_id` (and `has_slip = 1` for verification) before verification or senior completion approval, allowing the customer UI and download endpoints to expose unverified or verifier-rejected drafts. | High | Fixed | Added `ResultDocumentService::isCustomerResultReleased()` requiring `status === 'completed'` and non-pending/non-rejected verification status for `internal_manual` orders before exposing result metadata or streaming PDFs to non-staff callers, while keeping authorized staff/verifier preview intact. |
| Broken Clarification Attachment URLs | `src/components/admin/manual/ManualApplicationWorkspace.tsx` | 1460 | Section H rendered customer clarification attachment preview and download links using `/api/documents/:id`, an endpoint that does not exist in `backend/index.php`. | High | Fixed | Updated attachment link resolution to use `d.file_url` or map cleanly to each domain's protected endpoint (`/api/modifications/document/:id`, `/api/enrolments/document/:id`, `/api/additional-services/document/:id`, `/api/verification/document/:id`). |
| Terminal-Status Result Overwrite | `backend/controllers/ModificationController.php`, `EnrolmentController.php`, `AdditionalServicesController.php` | 2957, 2709, 2817 | Legacy admin result upload endpoints verified `manual_fulfilment.upload_result` and record access on `internal_manual` orders, but did not block uploads after an order reached a terminal state (`completed`, `rejected`, `refunded`, `cancelled`), and marked draft upload history customer-visible on modification/additional requests. | Medium | Fixed | Added a `422` terminal-status guard for `internal_manual` orders matching `HambakManualController::uploadResultDocument` and hid pre-completion manual upload history notes from customer timelines. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Workflow & Maker-Checker Separation | `backend/controllers/HambakManualController.php` | Enforces allowed state transitions, blocks bypassing completion approval via status updates, blocks uploaders from verifying their own results (logging superadmin overrides), and restricts final completion approval to senior roles (`manager`, `admin`, `superadmin`) with `manual_fulfilment.approve`. |
| Concurrency & Race Prevention | `backend/controllers/HambakManualController.php` | Wraps claim, assignment, acceptance, status changes, verification, completion approval, rejection, and cancellation inside `withTransaction` with `SELECT ... FOR UPDATE` row locking and idempotent status checks. |
| Financial & Double-Entry Safety | `backend/services/WalletService.php`, `ReferralEngineService.php`, `AccountingService.php` | Uses atomic database transactions, row locking on wallet and transaction records, unique refund ledger references (`attemptConfirmedRefund`), transactional referral reversals, and recognizes manual revenue/internal cost strictly upon completion. |
| Customer Isolation & Privacy | `backend/controllers/HambakManualController.php`, `ModificationController.php`, `EnrolmentController.php`, `AdditionalServicesController.php`, `VerificationController.php` | Strips internal notes, staff names/IDs, assignment metadata, `provider_cost`, and `internal_fulfilment_cost` from all customer responses; blocks non-owners and unauthorized staff via `Auth::canAccessManualRecord`. |
| External Provider Isolation | `backend/controllers/ModificationController.php`, `EnrolmentController.php`, `AdditionalServicesController.php`, `VerificationController.php` | Short-circuits before outbound HTTP requests when `FulfilmentRouterService::isInternalManualOrder()` is true across submit, verify, poll, retry, and webhook handlers; keeps all 6 external provider adapters untouched. |
| Document Storage & Path Confinement | `backend/services/ResultDocumentService.php`, domain `getDocument` handlers | Validates MIME type, allowed extension, file size ceiling, and `%PDF-` signature; stores files under `backend/storage` with deny-all rules and enforces `realpath` base-directory prefix checks before streaming. |
| Parameterized Queries & Session Auth | `backend/core/Auth.php`, `backend/core/Database.php`, `backend/core/Security.php` | All database queries use bound PDO parameters; protected API endpoints enforce signed-in session tokens and granular permission checks; frontend renders user fields via React JSX bindings without raw HTML injection. |

## PoC Verification

### Premature Customer Access to Unverified Manual Result PDFs

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Release-State Authorization Gate |
| Impact | High |
| Affected File | `backend/services/ResultDocumentService.php:674,725,780` & `backend/controllers/VerificationController.php:743,1960,2925` |
| Test Scenario | Customer sends `GET /api/modifications/<order_id>/result-document`, `GET /api/verification/record/<id>/pdf`, or views `GET /api/verification/history` while an `internal_manual` order has `status = "processing"` and `result_verification_status = "pending_verification"` (or `"rejected"`). |

#### How It Was Fixed
Added `ResultDocumentService::isCustomerResultReleased()` to require `status === 'completed'` and non-`pending_verification`/non-`rejected` verification status before non-staff callers can view result document metadata or stream PDF bytes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Customer requests `GET /api/modifications/<id>/result-document` or `GET /api/verification/record/<id>/pdf` while `status = 'processing'` and `result_verification_status = 'pending_verification'`. | Request reaches `streamResultDocument` / `downloadPdf`. |
| 2 | Caller owns the order (`$isOwner = true`), is not authorized manual staff (`$isStaff = false`), and `ResultDocumentService::isCustomerResultReleased($record)` checks `isInternalManualOrder($record)` and `$status !== 'completed'`. | Returns `false`. |
| 3 | Guard executes `Response::forbidden('Official result document is not released until verification and final completion approval are complete.')`, and `formatResultMetadata(..., false)` / `enrichAndSanitizeVerificationRecord(..., false)` return `has_result_document: false`, `has_original_pdf: false`, `has_slip: false`, and `result_document: null`. | **Handled Safely (HTTP 403; draft metadata suppressed)** |

### Broken Clarification Document Preview & Download Route in Staff Workspace

#### Summary
| Field | Value |
|---|---|
| Issue Type | Invalid Protected Document Endpoint Path |
| Impact | High |
| Affected File | `src/components/admin/manual/ManualApplicationWorkspace.tsx:1460` |
| Test Scenario | Staff reviewer opens a manual order with customer clarification attachments in Section H and clicks "Preview" or "Download file" for a clarification document on an `enrolment`, `modification`, `additional`, or `verification` order. |

#### How It Was Fixed
Replaced the hardcoded `/api/documents/${id}` template with `d.file_url` fallback to the active order's domain-specific protected route (`/api/enrolments/document/:id`, `/api/additional-services/document/:id`, `/api/verification/document/:id`, `/api/modifications/document/:id`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Staff clicks "Preview" or "Download file" on a clarification attachment in Section H. | Component computes `fileUrl`. |
| 2 | `ManualApplicationWorkspace.tsx:1460-1468` resolves `d.file_url` or selects the matching domain endpoint registered in `backend/index.php`. | Valid route URL produced. |
| 3 | Request hits the backend `getDocument` handler, which enforces `Auth::requireAuth` + `Auth::canAccessManualRecord` + storage `realpath` confinement before streaming. | **Handled Safely (Authorized preview/download succeeds)** |

### Overwriting Result Documents on Terminal Manual Orders via Legacy Upload Endpoints

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Terminal Workflow State Check |
| Impact | Medium |
| Affected File | `backend/controllers/ModificationController.php:2957`, `EnrolmentController.php:2709`, `AdditionalServicesController.php:2817` |
| Test Scenario | Staff with `manual_fulfilment.upload_result` submits `POST /api/admin/modifications/<id>/result-document` against an `internal_manual` order already in `completed`, `rejected`, `refunded`, or `cancelled` status. |

#### How It Was Fixed
Added an explicit `internal_manual` terminal-status check blocking uploads on `completed`, `rejected`, `refunded`, and `cancelled` orders with HTTP `422`, and flagged draft upload history entries internal (`!$isManualOrder`) on modification and additional-service orders.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request reaches `adminUploadResultDocument` after RBAC and `Auth::canAccessManualRecord` checks pass. | Order row loaded. |
| 2 | Guard checks `$isManualOrder && in_array(strtolower(trim((string)($row['status'] ?? ''))), ['completed', 'rejected', 'refunded', 'cancelled'], true)`. | Matches terminal status. |
| 3 | Controller calls `Response::error('Cannot upload result documents for completed, rejected, refunded, or cancelled manual orders.', 422)` before storing or updating records. | **Handled Safely (HTTP 422; no mutation)** |
