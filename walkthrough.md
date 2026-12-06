# Security Summary

**Reviewed Files**: 58 (Phase 5, Phase 6 & Paystack Production Payment Audit: backend configs, controllers, services, database schema/migrations, auth/security core, protected provider adapters, and React frontend dashboard/upload modules)
**Issues Resolved**: 10

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Premature Result Document Release (Manual) | `backend/services/ResultDocumentService.php` & `backend/controllers/VerificationController.php` | 674, 725, 780 & 743, 912, 1960, 2925 | On `internal_manual` orders, uploading a draft official PDF set `result_document_id` (and `has_slip = 1` for verification) before verification or senior completion approval, allowing the customer UI and download endpoints to expose unverified or verifier-rejected drafts. | High | Fixed | Added `ResultDocumentService::isCustomerResultReleased()` requiring `status === 'completed'` and non-pending/non-rejected verification status for `internal_manual` orders before exposing result metadata or streaming PDFs to non-staff callers, while keeping authorized staff/verifier preview intact. |
| Broken Clarification Attachment URLs | `src/components/admin/manual/ManualApplicationWorkspace.tsx` | 1460 | Section H rendered customer clarification attachment preview and download links using `/api/documents/:id`, an endpoint that does not exist in `backend/index.php`. | High | Fixed | Updated attachment link resolution to use `d.file_url` or map cleanly to each domain's protected endpoint (`/api/modifications/document/:id`, `/api/enrolments/document/:id`, `/api/additional-services/document/:id`, `/api/verification/document/:id`). |
| Terminal-Status Result Overwrite | `backend/controllers/ModificationController.php`, `EnrolmentController.php`, `AdditionalServicesController.php` | 2957, 2709, 2817 | Legacy admin result upload endpoints verified `manual_fulfilment.upload_result` and record access on `internal_manual` orders, but did not block uploads after an order reached a terminal state (`completed`, `rejected`, `refunded`, `cancelled`), and marked draft upload history customer-visible on modification/additional requests. | Medium | Fixed | Added a `422` terminal-status guard for `internal_manual` orders matching `HambakManualController::uploadResultDocument` and hid pre-completion manual upload history notes from customer timelines. |
| Staging Environment & Storage Fallback Leakage | `backend/config/env.php` & `backend/services/ResultDocumentService.php` | 83–91 & 75–87, 236–250 | In staging contexts, an explicit `ENV_FILE` override pointing to `$homeDir/hambaktech_env/.env` could bypass the `/home/.env` exclusion, and `ResultDocumentService` fell back to production `PRIVATE_STORAGE_ROOT` when `STAGING_PRIVATE_STORAGE_ROOT` was unset. | Critical | Fixed | Extended `env.php` staging isolation to block both `$homeDir/.env` and `$homeDir/hambaktech_env/.env`, and removed all fallback references to `PRIVATE_STORAGE_ROOT` inside staging resolution and storage root lookup. |
| Pending Non-Manual Result Release & Raw PDF Exposure | `backend/services/ResultDocumentService.php` & `backend/controllers/VerificationController.php` | 2098–2117 & 694–788, 1852–1986, 2383–2492 | `isCustomerResultReleased()` previously returned `true` for any non-manual record regardless of pending/failed/rejected state, and verification API responses could still carry raw `pdf_base64`, `pdf_url`, and external document URLs in customer JSON payloads. | High | Fixed | Restricted non-manual release to terminal verified states (`completed`, `verified`, `successful`) with verification gating; scrubbed all raw `pdf_base64`/`pdf_url`/`*_base64`/`*_url` fields from customer verification JSON; and persisted provider verification PDFs into private storage served via controlled `/api/verification/record/{id}/pdf?download=1` links. |
| Academy Passport Byte Validation & Symlink Guard | `backend/controllers/AcademyController.php` | 410–500 | `uploadPassport` relied on header/mime parsing without magic-byte + GD image verification or script rejection, stored uploads in a directory without an explicit PHP deny guard, and `servePassport` lacked symlink rejection checks. | High | Fixed | Routed passport uploads through `ResultDocumentService::validateSupportingDocumentFile()` (magic-byte, `finfo`, script-signature, double-extension, and GD pixel decoding checks), added `0750`/Apache deny `.htaccess` + `index.php` directory protection, and enforced `!is_link()` symlink guards in `servePassport`. |
| Admin Specimen & Logo Upload Hardening | `backend/controllers/AdminController.php` | 4151–4225 & 7496–7565 | `uploadSlipSpecimen` trusted base64 data-URI headers without `finfo`/GD verification, and `uploadLogo` accepted arbitrary URL schemes (potentially `javascript:`/`data:`) or raw SVG/file bytes without content sanitization or directory PHP execution blocks. | High | Fixed | Added `finfo` + `@getimagesizefromstring` validation on specimen/logo raster uploads, `%PDF-` signature validation, SVG active-tag/event-handler blocking, strict `http(s)` or single-leading-slash relative path URL validation, and `0750`/`.htaccess` hardening in upload directories. |
| Paystack Webhook Route Mismatch & Pending Deposit Loss | `backend/index.php`, `backend/middleware/RateLimitMiddleware.php`, `backend/.htaccess`, `backend/controllers/WalletController.php` | 128–150, 210–218, 15–24, 144–1580 | Paystack Dashboard webhooks posted to `POST /api/webhooks`, returning HTTP `404` because only `/api/wallet/paystack/webhook` was registered, leaving confirmed Paystack checkout and DVA deposits stuck as `pending` with no customer auto-reconcile fallback. | Critical | Fixed | Registered `/api/webhooks` and `/api/webhooks/paystack` on `WalletController::paystackWebhook`, added them to `RateLimitMiddleware::$webhookPaths`, forwarded `X-Paystack-Signature` in `backend/.htaccess`, added bounded 45s-throttled pending reconciliation in `WalletController::summary()`, and added `POST /api/admin/wallet/paystack/reconcile`. |
| Customer-Borne Paystack Checkout Surcharge Over-Credit | `backend/controllers/WalletController.php`, `backend/adapters/payment/PaystackAdapter.php`, `backend/services/AccountingService.php` | 1090–1450, 548–570, 791–804 | When Paystack passed checkout fees to the customer (`amount = requested_amount + fee`), `verifyFunding()` and `paystackWebhook()` credited the full gross `amount` instead of the requested deposit principal, over-crediting wallets by the Paystack fee. | High | Fixed | Exposed `requested_amount` in `PaystackAdapter::verifyPayment()`, enforced `WalletController::resolveCheckoutSettlementAmounts()` inside shared `settlePaystackCheckout()` with deterministic `paystack_fund:{reference}` / `paystack_dva:{reference}` idempotency keys, and preserved customer-borne vs merchant-borne fee metadata in `AccountingService`. |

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

### Staging Env & Private Storage Isolation Enforcement

#### Summary
| Field | Value |
|---|---|
| Issue Type | Staging-to-Production Boundary Gap |
| Impact | Critical |
| Affected File | `backend/config/env.php:83-91` & `backend/services/ResultDocumentService.php:75-87,236-250` |
| Test Scenario | Staging instance boots with `STAGING_PRIVATE_STORAGE_ROOT` unset or `ENV_FILE=/home/<user>/hambaktech_env/.env` set. |

#### How It Was Fixed
Blocked both `$homeDir/.env` and `$homeDir/hambaktech_env/.env` explicit overrides in staging mode inside `env.php`, and removed `PRIVATE_STORAGE_ROOT` fallback inside `ResultDocumentService::resolveStorageConfig()` and `getRootDirectoryByKey()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `env.php:83-91` detects `$isStagingContext === true` and checks explicit `ENV_FILE` realpath against production env locations. | Rejects both `$homeDir/.env` and `$homeDir/hambaktech_env/.env`. |
| 2 | Document storage service initializes `resolveStorageConfig()` with `$isStaging === true` and empty `STAGING_PRIVATE_STORAGE_ROOT`. | Defaults strictly to `HAMBAKTECH_ROOT . '/storage/private_documents_staging'`, never `PRIVATE_STORAGE_ROOT`. |

### Verification Raw PDF Removal & Controlled Download Enforcement

#### Summary
| Field | Value |
|---|---|
| Issue Type | Uncontrolled Result Metadata & Release State Leak |
| Impact | High |
| Affected File | `backend/services/ResultDocumentService.php:2098-2117` & `backend/controllers/VerificationController.php:694-788,1852-1986,2383-2492` |
| Test Scenario | Customer queries `POST /api/verify/*` or `GET /api/verification/history` for a verification record returning provider `pdf_base64`/`pdf_url` or remaining in `pending` state. |

#### How It Was Fixed
Persisted valid provider verification PDFs into private storage via `ResultDocumentService`, stripped raw `pdf_base64`/`pdf_url`/`*_base64`/`*_url` keys in `sanitizeResultForCustomer()` and `enrichAndSanitizeVerificationRecord()`, and gated `isCustomerResultReleased()` on terminal verified status.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `VerificationController::verify()` / `checkAsyncStatus()` receives a provider payload with `pdf_base64` or remote PDF URL. | `ResultDocumentService` decodes, validates `%PDF-` + size, and persists privately. |
| 2 | Controller builds customer response through `sanitizeResultForCustomer()` and `enrichAndSanitizeVerificationRecord()`. | Raw PDF bytes and third-party URLs are stripped; controlled `/api/verification/record/{id}/pdf?download=1` is exposed only when `isCustomerResultReleased()` returns `true`. |

### Uploaded Asset Validation & Directory Protection (Academy Passports & Admin Assets)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Weak Byte Verification & Active Content Upload Risk |
| Impact | High |
| Affected File | `backend/controllers/AcademyController.php:410-500` & `backend/controllers/AdminController.php:4151-4225,7496-7565` |
| Test Scenario | Uploader sends a spoofed `data:image/png;base64,...` header wrapping HTML/PHP bytes, an SVG containing `<script>`/`onload=`, or a `javascript:` URL as a branding logo. |

#### How It Was Fixed
Enforced magic-byte/`finfo`/GD image validation, script signature rejection, strict `http(s)` or single-leading-slash relative path URL checking, `!is_link()` symlink checks during passport serving, and `0750` + PHP-execution deny `.htaccess` rules in upload directories.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Spoofed image bytes reach `AcademyController::uploadPassport` or `AdminController::uploadSlipSpecimen` / `uploadLogo`. | `finfo_buffer` + `@getimagesizefromstring` (or active-tag SVG inspection) fails validation. |
| 2 | Controller rejects payload immediately with HTTP `422` before writing to disk or updating branding rows. | **Handled Safely (HTTP 422; no unsafe file written)** |

### Paystack Webhook Routing, Replay Idempotency & Surcharge Settlement

#### Summary
| Field | Value |
|---|---|
| Issue Type | Webhook Endpoint Mismatch & Surcharge Over-Credit Vulnerability |
| Impact | Critical |
| Affected File | `backend/index.php`, `backend/controllers/WalletController.php`, `backend/adapters/payment/PaystackAdapter.php`, `backend/middleware/RateLimitMiddleware.php`, `backend/.htaccess`, `backend/services/AccountingService.php` |
| Test Scenario | Send unsigned, invalid-signature, and valid HMAC-SHA512 signed Paystack `charge.success` payloads (including replay of settled checkout/DVA references and customer-borne surcharge checkout payload `requested_amount = 70000`, `fees = 1066`, `amount = 71066`) to `POST /api/webhooks` and `POST /api/wallet/paystack/webhook`. |

#### How It Was Fixed
Mapped `POST /api/webhooks` and `POST /api/webhooks/paystack` alongside `/api/wallet/paystack/webhook`, preserved `X-Paystack-Signature` in `.htaccess`, unified checkout settlement in `WalletController::settlePaystackCheckout()` with `resolveCheckoutSettlementAmounts()` and `paystack_fund:`/`paystack_dva:` idempotency keys, and added throttled auto-reconciliation on wallet summary reads plus an admin reconciliation sweep endpoint.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/webhooks` arrives without or with an invalid `X-Paystack-Signature`. | `PaystackAdapter::validateWebhookSignature()` returns `false`; `AdminAuditService::recordSecurityEvent()` logs `PAYSTACK_WEBHOOK_INVALID_SIGNATURE`; responds **HTTP 401**. |
| 2 | Valid HMAC-SHA512 signed `charge.success` with customer-borne fee (`amount = 71066`, `requested_amount = 70000`, `fees = 1066`) is verified. | `resolveCheckoutSettlementAmounts()` resolves `credit_amount = 700.00`, `gross_amount = 710.66`, `fee_bearer = customer`, `customer_borne_fee = 10.66`, `merchant_borne_fee = 0.00`, preventing over-credit. |
| 3 | Signed duplicate replay arrives for already-settled checkout (`PAY_98D0AA9BE56B`) or DVA (`090405261127131043940212516984`). | Locked `payment_records`/`transactions`/`paystack_dva_settlements` + `WalletService::credit()` idempotency check short-circuits and logs `PAYSTACK_*_DUPLICATE_WEBHOOK`, returning **HTTP 200** (`already_settled`) with **0.00 balance change**. |

