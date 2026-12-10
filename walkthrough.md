# Security Summary

**Reviewed Files**: 118 (Phase 5, Phase 6, Paystack Production Payment Audit, Phase 7 NECO NCEE Full System Audit, and HACOS Phase F & Phase G Gateway/Routing/Budget Audit: backend configs, controllers, services, database schema/migrations, auth/security core, rate limiter, PIN engine, XLSX parser, Express AI Gateway, and React frontend modules)
**Issues Resolved**: 21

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
| XLSX Parser Spoofed Header & Row-Node Exhaustion | `backend/services/NecoExcelParserService.php` | 315–440 | `parseXlsx()` checked ZIP central-directory `statIndex()['size']` headers before extracting streams, which could be spoofed small in crafted archives while actual decoded XML exceeded 25 MB or contained millions of empty `<row>` nodes. | High | Fixed | Added post-decompression `strlen()` byte-size and compression-ratio verification (`assertActualEntryBytes`), metadata XML size limits (`2 MB`), and a `5,000` raw `<row>` node structural ceiling before XML parsing. |
| Compulsory PIN Category Bypass Risk for NECO Checkout | `backend/services/PinSecurityService.php` | 36–50 & 203–221 | `neco_ncee_registration`, `neco_ncee_individual`, and `neco_ncee_bulk` were absent from `$defaults['protected_categories']` and `$compulsoryCategories`, allowing a stale `0` rule in `service_security_rules` to skip Transaction PIN checks. | High | Fixed | Added `'neco_ncee_registration'` to `$defaults['protected_categories']` and added `'neco_ncee_registration'`, `'neco_ncee_individual'`, and `'neco_ncee_bulk'` to `$compulsoryCategories`. |
| Missing Strict Rate-Limit Tier on NECO Pay & Cancel Routes | `backend/middleware/RateLimitMiddleware.php` | 237–266 | `POST /api/neco/applications/:id/pay`, `/batches/:id/pay`, `/applications/:id/cancel`, and `/batches/:id/cancel` fell through to the permissive fail-open `general_api` tier (`180 req/min`) rather than `transactional_write`. | Medium | Fixed | Routed `/api/neco/*/pay` and `/api/neco/*/cancel` `POST` endpoints to `transactional_write` (`40 req/min`, fail-closed HTTP `503`), while keeping multi-passport chunked uploads on `general_api`. |
| Unbounded Reference Helper & 500-Candidate N+1 SQL Bottlenecks | `backend/controllers/NecoNceeController.php`, `backend/services/NecoPaymentService.php`, `backend/services/NecoAdminFulfilmentService.php` | 172–218, 4390–4530 & 179–260, 1380–1435 & 1205–1235, 1815–1895 | `sanitizeReference()` lacked an explicit table/column allowlist, and 500-candidate imports, batch quotes, batch payments, passports ZIP builds, and completion approvals executed 500–1,500 individual queries per operation. | Medium | Fixed | Added explicit `$allowedColumns` allowlist in `sanitizeReference()`, bulk reference checks + 100-row multi-row inserts (`insertBatchCandidatesBulk`), bulk `uploaded_documents` & `identity_result_documents` prefetching, and chunked `WHERE id IN (...)` updates. |
| 500-Candidate DOM Pagination Missing in Tracking & Admin Consoles | `src/components/customer/neco/NecoTrackingDashboard.tsx`, `src/components/admin/NecoAdminFulfilmentSection.tsx` | 204–212, 1020–1205 & 117–125, 551–565, 960–1255 | Expanding or opening a 500-candidate cohort batch rendered all 500 DOM rows and action controls at once on desktop and mobile views. | Low | Fixed | Added 25-row client pagination (`TRACKING_CAND_PAGE_SIZE = 25` and `ADMIN_CAND_PAGE_SIZE = 25`) with Prev/Next controls and search-reset behavior across both dashboards. |
| AI Gateway SSRF Bypass, Unauthenticated Header Leak & Error Secret Exposure | `backend/services/Hacos/HacosAiProviderService.php`, `backend/services/Hacos/Adapters/*`, `server/services/aiGateway/cryptoAndSsrf.ts`, `providerAdapters.ts`, `runwareAdapter.ts` | Multiple | URL validation lacked explicit IPv6 ULA/link-local/mapped-IPv4 CIDR checks, port-443 enforcement, userinfo blocking, async DNS resolution checks, disabled redirects, and error sanitization for `?key=`/`Bearer` tokens; empty credentials on real adapters were not rejected pre-transport. | Critical | Fixed | Hardened URL + DNS SSRF validation in both PHP and Node, disabled HTTP redirects (`CURLOPT_FOLLOWLOCATION=false` / `redirect:'manual'`), added `sanitizeTransportMessage()` redaction, and failed closed with `401 MISSING_CREDENTIALS` when credentials are empty. |
| Concurrent Budget Race Overspend & Failover Over-Allocation | `backend/services/Hacos/HacosBudgetUsageService.php`, `AiProviderGateway.php`, `server/services/aiGateway/gateway.ts`, `2026_12_hacos_phase_g_model_routing_*.sql` | Multiple | Parallel AI gateway requests read `spent_estimated_usd` without transaction row locking, allowing concurrent overspend, failover to a higher-cost backup model without budget delta checks, and un-reconciled `spent_actual_usd` deltas. | High | Fixed | Implemented atomic pre-flight reservations (`hacos_budget_reservations` + `SELECT ... FOR UPDATE` on `hacos_budgets.reserved_usd`), `idempotency_key` deduplication, failover cost delta checks (`reallocateReservationForFailover`), failure release, idempotent async settlement, and reconciliation delta updates. |
| MySQL 8.0.42 Incompatible `ADD/DROP COLUMN IF EXISTS` Syntax | `backend/database/migrations/2026_12_hacos_phase_g_model_routing_upgrade.sql`, `rollback.sql` | Multiple | Phase G upgrade and rollback scripts used `ADD COLUMN IF NOT EXISTS` / `DROP COLUMN IF EXISTS`, which fails on staging MySQL `8.0.42`. | High | Fixed | Replaced with `INFORMATION_SCHEMA.COLUMNS` + `PREPARE`/`EXECUTE` idempotent guards, added `hacos_budget_reservations`, added `'unknown'` `cost_basis`, and updated symmetry tests. |
| Gateway Jobs Cross-Dept Scope Gap & Missing `pricing_verified` UI Controls | `backend/controllers/HacosAiController.php`, `server/routes/hacos.ts`, `HacosAiProvidersPage.tsx`, `HacosBudgetsUsagePage.tsx` | Multiple | `listGatewayJobs()` omitted `is_department_scoped` filtering; Express `/access-context` omitted `capabilities` & `governance_locks`; unverified zero-cost models lacked a `'unknown'` basis distinction; deleting routing rules or pausing active resources lacked confirmation. | Medium | Fixed | Added `is_department_scoped` filter in `HacosAiController`, completed Express `/access-context`, added `pricing_verified` + `'unknown'` `cost_basis` badges, displayed `reserved_usd`, and added confirmation modals for destructive/status changes. |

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
| NECO NCEE Manual Routing & Spreadsheet Safety | `backend/controllers/NecoNceeController.php`, `backend/services/NecoExcelParserService.php`, `backend/services/NecoPaymentService.php` | Locks all NECO NCEE individual and school bulk batches to `internal_manual`/`hambak_manual`; encrypts minor NINs at rest (`Encryption::encrypt`) and strips raw cost/admin fields; enforces server-side pricing, `FOR UPDATE` centre capacity locking, and post-decompression XML bounds. |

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

### NECO NCEE XLSX Spoofed Zip-Bomb, PIN Enforcement & 500-Row Optimization Verification

#### Summary
| Field | Value |
|---|---|
| Issue Type | Crafted Archive Exhaustion, Missing Compulsory PIN Category & Batch Latency |
| Impact | High |
| Affected File | `backend/services/NecoExcelParserService.php:315-440`, `backend/services/PinSecurityService.php:36-50,203-221`, `backend/middleware/RateLimitMiddleware.php:237-266`, `backend/controllers/NecoNceeController.php:172-218,4390-4530`, `backend/services/NecoPaymentService.php:179-260,1380-1435`, `backend/services/NecoAdminFulfilmentService.php:1205-1235,1815-1895` |
| Test Scenario | A crafted `.xlsx` reports small ZIP header sizes while inflating beyond 25 MB or containing millions of empty `<row>` nodes; or a school submits a 500-candidate batch import, wallet checkout, cancellation, passports ZIP export, or completion approval. |

#### How It Was Fixed
Added post-decompression byte-size and compression-ratio validation (`assertActualEntryBytes`) plus a `5,000` raw `<row>` node limit in `NecoExcelParserService`; registered `neco_ncee_registration`, `neco_ncee_individual`, and `neco_ncee_bulk` in `PinSecurityService::$compulsoryCategories`; moved `/api/neco/*/pay` and `/cancel` routes to `transactional_write` in `RateLimitMiddleware`; added allowlisted reference validation and 100–200 row bulk SQL prefetch/insert/update operations; and paginated tracking/admin 500-candidate tables in chunks of 25 rows.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `NecoExcelParserService::parseXlsx()` extracts `xl/sharedStrings.xml` and primary worksheet XML from an archive whose ZIP header sizes were forged small. | `assertActualEntryBytes()` checks actual `strlen($raw)` <= 25 MB and compression ratio <= 50:1, rejecting oversized/high-ratio XML before `safeLoadXml()`. |
| 2 | Customer submits `POST /api/neco/batches/:id/pay` even if a stale `0` rule exists in `service_security_rules`. | `RateLimitMiddleware` applies strict `40/min` `transactional_write` throttling; `PinSecurityService::requireValidPin()` resolves `neco_ncee_bulk` inside compulsory categories and demands valid Transaction PIN verification before `WalletService::debit()`. |
| 3 | Staff opens or approves a 500-candidate batch, or a school imports/pays 500 candidates. | React tables render 25 rows per page; backend uses bulk reference checks, chunked multi-row inserts, and prefetched document lookups rather than 500–1,500 per-candidate round-trips. |

### AI Provider Gateway SSRF Hardening, DNS Rebinding Defense & Secret Redaction (Phase F)

#### Summary
| Field | Value |
|---|---|
| Issue Type | SSRF / Transport Credential Redaction / Unauthenticated Outbound Probe |
| Impact | Critical |
| Affected File | `server/services/aiGateway/cryptoAndSsrf.ts`, `server/services/aiGateway/providerAdapters.ts`, `backend/services/Hacos/HacosAiProviderService.php`, `backend/services/Hacos/Adapters/BaseHttpAiAdapter.php` |
| Test Scenario | Register or probe an AI provider URL pointing to `https://[::1]/v1`, `https://user:pass@api.runware.ai/v1`, `https://api.runware.ai:8443/v1`, `https://metadata.google.internal/...`, a hostname resolving to `10.0.0.5`, or execute a real vendor adapter with empty API key. |

#### How It Was Fixed
Enforced strict HTTPS-on-443, rejected URL credentials, blocked `.internal`/`.local`/`.localhost` suffixes, added async DNS pre-flight CIDR checks covering IPv4 private/CGNAT/link-local and IPv6 loopback/ULA/link-local/IPv4-mapped addresses, disabled HTTP redirects, sanitized `?key=`/`Bearer` tokens from transport errors, and rejected missing credentials before any outbound HTTP call.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller supplies `https://[::1]/v1`, `https://user:pass@api.example.com/v1`, or DNS resolves hostname to `10.0.0.5`. | `assertSafeProviderUrl()` / `assertSafeProviderUrlAsync()` rejects synchronously/pre-dispatch (`SSRF_BLOCKED`, HTTP `422`, non-retryable). |
| 2 | Caller invokes `openai_compatible`, `google_gemini`, `anthropic`, or `runware` with empty credentials and `auth_mode !== 'none'`. | Adapter short-circuits before calling transport and returns `ok: false`, `error_code: 'MISSING_CREDENTIALS'`, `http_status: 401`. |

### Concurrent Budget Reservation Race, Failover Reallocation & Reconciliation Delta Sync (Phase G)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Race Condition / Budget Overspend / Reconciliation Drift |
| Impact | High |
| Affected File | `backend/services/Hacos/HacosBudgetUsageService.php`, `backend/services/Hacos/AiProviderGateway.php`, `server/services/aiGateway/gateway.ts`, `server/routes/hacos.ts` |
| Test Scenario | Dispatch 5 concurrent AI gateway requests against a `$0.005` daily budget cap (`~$0.00208` each), trigger failover from a cheap primary model to a `$500/1M` backup model, fail a request after reservation, and reconcile a usage log via `POST /api/v1/hacos/usage-logs/:id/reconcile`. |

#### How It Was Fixed
Implemented `hacos_budget_reservations` + `hacos_budgets.reserved_usd` with `SELECT ... FOR UPDATE` transactions in PHP (`reserveBudgetAtomically`, `reallocateReservationForFailover`, `releaseBudgetReservation`, `settleBudgetReservation`) and synchronous atomic reservations in Node, plus `reconcile` delta updates on matching period budgets.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | 5 concurrent `executeGatewayRequest` calls race for a `$0.005` daily OPS ceiling. | First 2 reserve `$0.00208` each (`$0.00416` reserved); remaining 3 exceed `$0.005` and fail pre-dispatch with `BUDGET_HARD_STOP_REACHED`, zero transport calls made, final `reserved_usd === 0`. |
| 2 | Primary fails `503` and failover evaluates a higher-cost backup model. | `reallocateReservationForFailover()` checks incremental cost against ceiling -> blocks with `BUDGET_HARD_STOP_REACHED` and releases reservation (`reserved_usd === 0`). |
| 3 | Finance posts `{ actual_cost_usd: 0.42 }` to `/api/v1/hacos/usage-logs/:id/reconcile`. | Usage log updates to `cost_basis: 'reconciled'` and matching scope budgets adjust `spent_actual_usd` by exact cost delta. |



