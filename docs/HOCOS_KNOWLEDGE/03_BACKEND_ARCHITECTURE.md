# 03 — Backend Architecture

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Runtime Overview `[CODE-VERIFIED]` `[LIVE-VERIFIED]`
- **Entry Point:** `backend/index.php` (dispatches **1,099** routes via `HambakTech\Core\Router`).
- **Dual Mirror Deployment:** Live cPanel serves PHP from both `/home/qfqzpeqx/public_html/backend/` and `/home/qfqzpeqx/public_html/api/`. **Always deploy PHP changes to BOTH directories** and call `opcache_reset()`.
- **Autoloading:** `backend/core/autoload.php` expects `HAMBAKTECH_ROOT` to be defined as `/home/qfqzpeqx/public_html/backend` (PSR-4 mapping for `HambakTech\` and `Hambak\`).
- **Environment Loading:** `backend/config/env.php` reads `.env` from `/home/qfqzpeqx/.env` (outside webroot) and falls back cleanly without overriding existing env vars.
- **Database Layer:** `HambakTech\Core\Database` singleton over PDO MySQL (`withTransaction()`, `lockWalletForUpdate()` using `SELECT ... FOR UPDATE`).
- **Authentication & Security:** `Auth.php` (JWT bearer + session table revocation + role/tier checks), `Security.php` (bcrypt password/PIN hashing, input sanitization, private error logging), `Encryption.php` (at-rest provider credential encryption), `PinSecurityService.php` & `SecurityControlService.php` (Transaction PIN with HTTP `422 INVALID_PIN` / `423 PIN_LOCKED`).
- **Schema Evolution:** `backend/core/SchemaSync.php` (774 KB additive runtime sync) + 138 SQL migration files under `backend/database/migrations/`. There is **no** runtime `migrations` table in live MySQL.

## Core Classes (`backend/core/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/core/Auth.php` | `Auth` | 31,763 B | 733 | Hardened JWT Session Engine, Token Revocation, Hijacking Protection & Granular RBAC |
| `backend/core/Database.php` | `Database` | 2,744 B | 111 | Thread-safe Database singleton with financial transaction control & row locking |
| `backend/core/Encryption.php` | `Encryption` | 9,237 B | 271 | HambakTech Smart Digital Platform v1.0 Authoritative Encryption & Decryption Utility - Legacy AES-256-CBC (backward compatible with existing encrypted columns & |
| `backend/core/Request.php` | `Request` | 5,719 B | 200 | Sanitized HTTP Request Wrapper |
| `backend/core/Response.php` | `Response` | 7,374 B | 204 | Standardized JSON API Response Engine with Hardened CORS & Security Headers |
| `backend/core/Router.php` | `Router` | 3,549 B | 112 | High-performance RESTful Router for HambakTech Enterprise Portal |
| `backend/core/SchemaSync.php` | `SchemaSync` | 812,712 B | 12951 | Idempotent Production MySQL Schema Synchronizer Ensures all required tables and columns exist without dropping data. |
| `backend/core/Security.php` | `Security` | 34,689 B | 744 | Enterprise Cryptographic & Input Sanitization Engine |
| `backend/core/autoload.php` | `autoload` | 1,314 B | 47 | Universal PSR-4 compatible autoloader for HambakTech Enterprise Backend |

## Middleware (`backend/middleware/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/middleware/AuthMiddleware.php` | `AuthMiddleware` | 1,752 B | 50 | @deprecated Legacy v1 Prisma authentication middleware — quarantined in Phase 7E. Active authentication and RBAC run through HambakTech\Core\Auth and HambakTech |
| `backend/middleware/CorsMiddleware.php` | `CorsMiddleware` | 978 B | 35 | Cross-Origin Resource Sharing (CORS) Middleware |
| `backend/middleware/RateLimitMiddleware.php` | `RateLimitMiddleware` | 10,488 B | 280 | Tiered File-based Rate Limiter for single-node cPanel PHP runtimes. Concurrency & Deployment Note: - Uses blocking `flock(LOCK_EX)` over per-(IP, tier) JSON cou |

## Scheduled Cron Scripts (`backend/cron/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/cron/admin_ops_daily_report.php` | `admin_ops_daily_report` | 2,505 B | 73 | Scheduled cPanel Cron Entry Point for HAMBAKTECH Admin NIN & BVN Operations Daily Accounting Email at 10:00 PM Africa/Lagos (21:00 UTC). |
| `backend/cron/daily_accounting_report.php` | `daily_accounting_report` | 2,288 B | 62 | Scheduled cPanel Cron Entry Point for HAMBAKTECH Daily 12:00 PM Africa/Lagos Financial Report. Dispatches Previous Day Final + Current Day (00:00 - 11:59 AM WAT |
| `backend/cron/hacos_worker.php` | `hacos_worker` | 16,239 B | 382 | HACOS Phase AA — Governed Background Worker & Automation Scheduler Capabilities: - CLI or strictly token-guarded HTTP execution (`X-Cron-Token` compared with `h |
| `backend/cron/periodic_accounting_reports.php` | `periodic_accounting_reports` | 6,148 B | 158 | Scheduled cPanel Cron Entry Point for HAMBAKTECH Weekly, Monthly & Yearly Accounting Reports and Automated Financial Shortage Detection Scans (Africa/Lagos time |
| `backend/cron/poll_pending_identity_orders.php` | `poll_pending_identity_orders` | 2,860 B | 82 | Scheduled cPanel Cron Entry Point to poll pending provider-async additional identity orders (NIN Validation, IPE Clearance, NIN Personalisation) against upstrea |

## Controllers (46 files in `backend/controllers/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/controllers/AcademyController.php` | `AcademyController` | 99,628 B | 2068 | HAMBAK TECH & SERVICES DIGITAL TRAINING ACADEMY Controller (Phase 1) Handles public course directory, privacy-preserving application & invitation activation, ca |
| `backend/controllers/AcademyLmsController.php` | `AcademyLmsController` | 146,648 B | 3053 | HAMBAK TECH ACADEMY (HTDA) — Complete Learning Management System Controller Covers: - Student LMS Portal (Curriculum/Lessons, Progress, Timetable, Attendance, P |
| `backend/controllers/AccountingController.php` | `AccountingController` | 35,514 B | 834 | REST API Controller for HAMBAKTECH Integrated Business Management & Accounting (11 Modules). |
| `backend/controllers/AdditionalServicesController.php` | `AdditionalServicesController` | 303,193 B | 5857 | Phase 4 — Verified Async NIMC Clearance, Validation, Personalisation, NPC Attestation & Delinking Controller Strictly isolates `identity_type = "ADDITIONAL"` wo |
| `backend/controllers/AdminController.php` | `AdminController` | 502,589 B | 9743 | Super Administrator Global Management Controller Real-time financial analytics, customer registry, staff RBAC, and gateway management |
| `backend/controllers/AdminOpsController.php` | `AdminOpsController` | 24,886 B | 589 | Private Admin NIN & BVN Operations API Controller. Strictly enforces server-side RBAC on every endpoint. Reuses the existing VerificationController, AdditionalS |
| `backend/controllers/AuthController.php` | `AuthController` | 103,346 B | 2175 | Authentication and User Account Management Controller |
| `backend/controllers/CmsController.php` | `CmsController` | 57,704 B | 1160 | Public Website, Branding & Content Management System Controller for HambakTech Enterprise |
| `backend/controllers/CustomerController.php` | `CustomerController` | 89,922 B | 1969 | Customer Dashboard Aggregator, Security, KYC, Documents, Store, Academy & Messages Controller |
| `backend/controllers/EnrolmentController.php` | `EnrolmentController` | 203,476 B | 4077 | Stage 4 — HAMBAK ENROLMENT CENTRE Controller Manages verified 2SureVerify manual NIN Enrolment workflows: - NIN Enrolment (Adult): bvn_enroll_adult -> /api/v1/b |
| `backend/controllers/HacosAiController.php` | `HacosAiController` | 15,273 B | 341 | HACOS Phase E — AI Employees, Providers, Models, Model Policies & Tool Registry Controller |
| `backend/controllers/HacosApiOpsController.php` | `HacosApiOpsController` | 6,124 B | 150 | Controller for HACOS Phase 5A — Developer Pricing, Outbound Webhooks, AI-Operated API Operations Dashboard & Developer Support Incidents. |
| `backend/controllers/HacosBillingCommercialController.php` | `HacosBillingCommercialController` | 6,244 B | 161 | HACOS Phase S — Billing, Usage & Commercial Management Controller. |
| `backend/controllers/HacosCommandCentreController.php` | `HacosCommandCentreController` | 8,564 B | 214 | HACOS Phase I — Chief of Staff & CEO Command Centre REST Controller |
| `backend/controllers/HacosCommercialController.php` | `HacosCommercialController` | 6,207 B | 143 | HACOS Phase F/G — Commercial AI Administration, Catalogue Sync, Cost Snapshots, Staff Model Assignment Workflow, Commercial Pricing & Customer API Safeguard RES |
| `backend/controllers/HacosController.php` | `HacosController` | 19,366 B | 304 | HACOS Phase C — Foundation REST Controller (`/api/v1/hacos/*`) |
| `backend/controllers/HacosCredentialAccessController.php` | `HacosCredentialAccessController` | 4,662 B | 109 | HACOS Phase AC-3 — CEO-Controlled Credential Access, Temporary Grants & MR CRIS Authority API. |
| `backend/controllers/HacosCustomerServiceController.php` | `HacosCustomerServiceController` | 2,694 B | 73 | HACOS Phase M — Customer Service Intelligence Controller |
| `backend/controllers/HacosDepartmentWorkflowController.php` | `HacosDepartmentWorkflowController` | 3,075 B | 82 | HACOS Phase K — Department Workflows & 40 Canonical Position Templates Controller |
| `backend/controllers/HacosDevPortalController.php` | `HacosDevPortalController` | 4,782 B | 140 | HACOS Phase R — Customer Developer Portal Controller. OpenAPI 3.1 document is public read-only; portal self-service routes require authenticated customer JWT. |
| `backend/controllers/HacosDeveloperController.php` | `HacosDeveloperController` | 11,888 B | 240 | HACOS Phase O — Software Development Department REST Controller (`/api/v1/hacos/developer/*`) |
| `backend/controllers/HacosFinanceController.php` | `HacosFinanceController` | 2,552 B | 73 | HACOS Phase N — Finance & Reconciliation Governance Controller |
| `backend/controllers/HacosGovernanceController.php` | `HacosGovernanceController` | 8,870 B | 202 | HACOS Phase E — Human/CEO Approvals, AI Budgets, Usage Logs & Performance Analytics Controller |
| `backend/controllers/HacosIdentityController.php` | `HacosIdentityController` | 7,834 B | 209 | HACOS Phase D — Identity, CEO Governance, Role & Permission Control, Session Security Controller |
| `backend/controllers/HacosIntegrationsController.php` | `HacosIntegrationsController` | 5,532 B | 131 | HACOS Phase L — Business Integration Adapters Controller |
| `backend/controllers/HacosKnowledgeController.php` | `HacosKnowledgeController` | 7,546 B | 187 | HACOS Phase H — Corporate Knowledge Repository REST Controller |
| `backend/controllers/HacosOperationsController.php` | `HacosOperationsController` | 3,770 B | 99 | HACOS Phase X — Production Operations & Continuous Improvement REST Controller |
| `backend/controllers/HacosOrgController.php` | `HacosOrgController` | 4,443 B | 114 | HACOS Phase E — Organisation Management REST Controller (`/api/v1/hacos/org/*`) |
| `backend/controllers/HacosReportingAutomationController.php` | `HacosReportingAutomationController` | 4,852 B | 121 | HACOS Phase T — Reporting, Schedules & Automation REST Controller |
| `backend/controllers/HacosResilienceController.php` | `HacosResilienceController` | 2,693 B | 76 | HACOS Phase V — Performance, Reliability & Resilience REST Controller |
| `backend/controllers/HacosScaleMultiTenantController.php` | `HacosScaleMultiTenantController` | 4,563 B | 110 | HACOS Phase Y — Scale, Multi-Tenant, Multi-Country, Multi-Currency & Mobile Readiness REST Controller |
| `backend/controllers/HacosSecurityComplianceController.php` | `HacosSecurityComplianceController` | 3,865 B | 99 | HACOS Phase U — Security, Privacy & Compliance REST Controller |
| `backend/controllers/HacosTaskProjectController.php` | `HacosTaskProjectController` | 4,592 B | 121 | HACOS Phase J — Projects, DAG Tasks & Execution Runs REST Controller |
| `backend/controllers/HambakManualController.php` | `HambakManualController` | 175,588 B | 3798 | Unified Service Routing Configuration & HAMBAK MANUAL Fulfilment Desk Controller (Phase 5B) Enforces strict RBAC separation: - routing_config           -> servi |
| `backend/controllers/ModificationController.php` | `ModificationController` | 245,273 B | 4860 | Stage 3 — Sovereign Manual NIN & BVN Modification Controller Strictly isolates NIN Modification and BVN Modification across service listing, input validation, d |
| `backend/controllers/NecoNceeController.php` | `NecoNceeController` | 265,822 B | 5701 | NECO National Common Entrance Examination (NCEE) Registration Controller (Phase 1) Phase 1 Scope: - Examination session, Unity College & Exam Centre configurati |
| `backend/controllers/NotificationController.php` | `NotificationController` | 34,078 B | 795 | Comprehensive Notification, Broadcast & Announcement Administration Controller |
| `backend/controllers/PrintingController.php` | `PrintingController` | 116,065 B | 2472 | Production Controller for Printing & Document Services Module Integrates cleanly with existing Auth, Wallet, Payment Adapters, Uploaded Documents & Notification |
| `backend/controllers/PublicApiGatewayController.php` | `PublicApiGatewayController` | 3,401 B | 88 | HACOS Phase Q — Inbound Public API Gateway Consumer & Admin Governance Controller. Consumer routes under `/api/v1/public/*` NEVER call Auth::requireAuth() (huma |
| `backend/controllers/ReferralController.php` | `ReferralController` | 61,010 B | 1313 | Referral & Rewards Engine, Transaction PIN Governance, MFA & Session Security Controller |
| `backend/controllers/SettingsController.php` | `SettingsController` | 32,490 B | 588 | Unified Global Settings Management Controller Reconciles and manages all 22 required administration categories with MySQL persistence. |
| `backend/controllers/SupportController.php` | `SupportController` | 37,533 B | 850 | Enterprise Support & Help Centre Controller Real-time customer ticketing, staff assignment, internal notes, attachments, and status tracking |
| `backend/controllers/SystemController.php` | `SystemController` | 14,170 B | 375 | System Health, Schema Sync, Diagnostics, Public Rates & cPanel Controller |
| `backend/controllers/TelecomController.php` | `TelecomController` | 349,659 B | 7310 | Production Telecommunications & VTU Controller Target: cPanel PHP 8.2+ / MySQL 8.x |
| `backend/controllers/VerificationController.php` | `VerificationController` | 207,934 B | 3974 | Sovereign Identity Verification & Modification Controller Supports Veripine and 2SureVerify Providers with atomic debit, honest provider checks & auto-refund |
| `backend/controllers/WalletController.php` | `WalletController` | 249,651 B | 4862 | Production Financial Settlement & Wallet Management Controller Target: PHP 8.2+ / MySQL 8.x |

## Core Business Services (58 files in `backend/services/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/services/AcademyLmsService.php` | `AcademyLmsService` | 27,863 B | 616 | Core LMS Domain Engine for HAMBAK Tech Academy (HTDA): - Confined private storage for lesson materials, assessment submissions, and tuition proofs - Tuition inv |
| `backend/services/AcademyPdfService.php` | `AcademyPdfService` | 14,630 B | 307 | Pure-PHP Spec-Compliant PDF 1.4 Generator for HTDA Official Certificates & Tuition Receipts. Zero external library dependencies; uses Helvetica & Helvetica-Bold |
| `backend/services/AcademyService.php` | `AcademyService` | 35,724 B | 804 | HAMBAK TECH & SERVICES DIGITAL TRAINING ACADEMY Service Manages the 12 official courses, official academy defaults, age checks, and ID/Reference generators. |
| `backend/services/AccountingBiService.php` | `AccountingBiService` | 60,572 B | 1172 | Unified Business Intelligence, Service & Provider Profitability, Automated Shortage Detection, Periodic Email Reporting (Daily/Weekly/Monthly/Yearly), and Formu |
| `backend/services/AccountingReconciliationService.php` | `AccountingReconciliationService` | 59,839 B | 1199 | Non-Destructive Full Financial Reconciliation (A–J), Accounting Integrity Validator, and Auditable Controlled Accounting Adjustment Engine (Prompt 2). Strictly  |
| `backend/services/AccountingService.php` | `AccountingService` | 214,639 B | 3701 | Integrated Business Management & Double-Perspective Accounting Engine for HAMBAKTECH. Connects existing MySQL website transactions/wallets/orders with physical  |
| `backend/services/AdminAuditService.php` | `AdminAuditService` | 12,096 B | 306 | Phase 7E — Centralized Append-Only Administrative & Security Audit Logger Guarantees: - Append-only INSERT semantics against audit_logs (never exposes UPDATE/DE |
| `backend/services/AdminOpsContext.php` | `AdminOpsContext` | 4,894 B | 145 | Request-scoped execution context separating CUSTOMER transactions from ADMIN_INTERNAL transactions. Defaults to CUSTOMER on every request. Only AdminOpsControll |
| `backend/services/AdminOpsDailyReportService.php` | `AdminOpsDailyReportService` | 26,668 B | 459 | Automated Daily 10:00 PM Africa/Lagos Admin NIN & BVN Operations Accounting Email Service. - Uses existing platform MailService (zero duplicated SMTP transport) |
| `backend/services/AdminOpsWalletService.php` | `AdminOpsWalletService` | 89,214 B | 1782 | Isolated Admin NIN & BVN Operations Wallet, Manual Funding Approval & Cost-Mode Ledger Engine. Strictly independent from customer wallets (`wallets`, `wallet_le |
| `backend/services/AnnouncementEmailService.php` | `AnnouncementEmailService` | 34,968 B | 781 | Customer Announcement Email Delivery, Audience Targeting, Deduplication & In-App Sync Service Sender Name : HAMBAKTECH Support From        : notification@hambak |
| `backend/services/AuditService.php` | `AuditService` | 1,553 B | 52 | @deprecated Legacy v1 Prisma audit logger — quarantined in Phase 7E. Active append-only audit logging uses HambakTech\Services\AdminAuditService. |
| `backend/services/AuthService.php` | `AuthService` | 915 B | 29 | @deprecated Legacy v1 Prisma authentication service — quarantined in Phase 7E. Active authentication runs through HambakTech\Controllers\AuthController. |
| `backend/services/AvailabilityNotificationService.php` | `AvailabilityNotificationService` | 102,168 B | 2017 | HAMBAK — Automatic Service Availability Notification Engine. Integrates directly with: - ServiceAvailabilityService (availability transitions & provider health) |
| `backend/services/BaseProviderAdapter.php` | `BaseProviderAdapter` | 11,268 B | 356 | Base Integration Provider Adapter Provides reusable HTTP communication, credential decryption, transaction logging, and standard response transformations. |
| `backend/services/CustomerNotificationDispatcher.php` | `CustomerNotificationDispatcher` | 31,570 B | 727 | Unified Phase 6E Customer Lifecycle Notification Dispatcher. Centralizes customer notifications across: - `notifications` (in-app notification bell) - `customer |
| `backend/services/CustomerSupportAssistantService.php` | `CustomerSupportAssistantService` | 56,816 B | 1003 | HAMBAK Support & Customer Care Service. Grounded strictly in: - Published, customer_approved, public, non-expired knowledge documents - Live safe retail catalog |
| `backend/services/DashboardConfigService.php` | `DashboardConfigService` | 50,240 B | 931 | Central Role Catalog, Dashboard Assignment, and Draft/Preview/Publish Dashboard Configuration Service |
| `backend/services/EmailService.php` | `EmailService` | 140,215 B | 2522 | Centralized Transactional Email Service Manages SMTP configuration, template rendering, and delivery auditing via CommunicationDelivery. |
| `backend/services/FootprintService.php` | `FootprintService` | 10,258 B | 286 | Centralized Enterprise Activity Monitoring & Security Audit Trail Engine Records all user/customer/visitor/service transactions securely in MySQL. |
| `backend/services/FulfilmentRouterService.php` | `FulfilmentRouterService` | 81,562 B | 1707 | Unified Service Routing & Fulfilment Engine (Phase 3) Central decision engine governing: 1. Resolving per-SKU fulfilment_mode ('provider_instant' \| 'provider_a |
| `backend/services/IdentityNormalizationService.php` | `IdentityNormalizationService` | 17,068 B | 444 | Canonical identity payload unwrapping, date normalization, and KYC comparison across 2SureVerify, Veripine, NIN, and BVN verification responses. |
| `backend/services/KycService.php` | `KycService` | 1,468 B | 49 | @deprecated Legacy v1 Prisma KYC service — quarantined in Phase 7E. Active KYC workflows run through HambakTech\Controllers\CustomerController and AdminControll |
| `backend/services/MailService.php` | `MailService` | 38,994 B | 797 | Transactional Email & OTP Delivery Service Dispatches secure verification tokens, OTP alerts, and notifications via SMTP sockets. |
| `backend/services/ManualCostAndAuditService.php` | `ManualCostAndAuditService` | 51,726 B | 1116 | HAMBAK TECH & SERVICES — Confidential Manual Internal Cost Management, Dual Margin Computation, Immutable Cost Audit Trails, and Read-Only External Provider Pri |
| `backend/services/MfaService.php` | `MfaService` | 22,375 B | 480 | Multi-Factor Authentication Engine (Email OTP + RFC-6238 TOTP Authenticator + Recovery Codes) |
| `backend/services/NecoAdminFulfilmentService.php` | `NecoAdminFulfilmentService` | 106,540 B | 2291 | Methods: `decodeServiceException()`, `canViewFinancialCosts()`, `isSeniorApprover()`, `csvSafeCell()`, `listQueue()`, `getBatchDetail()` |
| `backend/services/NecoCustomerTrackingService.php` | `NecoCustomerTrackingService` | 39,237 B | 816 | NECO NCEE Registration Project — Phase 6: Customer & School Tracking, Secure Document Downloads (Single, Multi-Select & Batch ZIP) and Notification History. Str |
| `backend/services/NecoExcelParserService.php` | `NecoExcelParserService` | 33,548 B | 761 | Pure-PHP .xlsx & .csv Import Template Generator and Hardened Parser (Phase 3). Zero Composer/Node dependencies — executes cleanly on cPanel PHP 8.1+ using built |
| `backend/services/NecoNotificationService.php` | `NecoNotificationService` | 16,372 B | 368 | NECO NCEE Registration Project — Phase 6: Lifecycle Notification Helper Strictly reuses HAMBAK's existing `CustomerNotificationDispatcher` (in-app `notification |
| `backend/services/NecoPaymentService.php` | `NecoPaymentService` | 98,807 B | 2067 | Methods: `decodeFailure()`, `sanitizeRoutingSnapshot()`, `resolvePricing()`, `checkCandidateEligibility()`, `buildCustomerReceipt()`, `quoteIndividual()` |
| `backend/services/NecoValidationService.php` | `NecoValidationService` | 30,456 B | 660 | Centralized NECO NCEE Candidate Validation, Normalization & Formula Safety Service. Shared across individual, manual bulk row entry, Excel/CSV import, and passp |
| `backend/services/NimcPartnerAdapter.php` | `NimcPartnerAdapter` | 10,053 B | 241 | NIMC Verified Enterprise Partner Desk Adapter Implements national identity verification, tracking ID lookups, pre-enrolment validation, and digital identity sli |
| `backend/services/PinSecurityService.php` | `PinSecurityService` | 34,627 B | 775 | Centralized Compulsory Transaction PIN Policy, Verification, Lockout & OTP Recovery Engine |
| `backend/services/PinService.php` | `PinService` | 1,738 B | 54 | @deprecated Legacy v1 Prisma PIN service — quarantined in Phase 7E. Active transaction PIN workflows run through HambakTech\Controllers\AuthController and Refer |
| `backend/services/PricingSafeguardService.php` | `PricingSafeguardService` | 56,558 B | 1188 | Central Pre-Debit Financial Loss Prevention & Service Pricing Governance Engine Guarantees: 1. Separates customer_price (selling price), external provider_cost  |
| `backend/services/PrintingService.php` | `PrintingService` | 22,449 B | 518 | Production Business Logic, Pricing Engine, Confidentiality Guard & Notifications for HAMBAK TECH & SERVICES — Printing & Document Services Module. |
| `backend/services/ProviderCostExtractor.php` | `ProviderCostExtractor` | 13,206 B | 282 | Extracts documented upstream provider costs and separates: 1. Customer selling price 2. External provider wholesale cost 3. Internal HAMBAK fulfilment cost 4. H |
| `backend/services/ProviderManager.php` | `ProviderManager` | 62,269 B | 1385 | Enterprise Provider Manager & Routing Engine Directs service fulfillment to the appropriate vendor adapter, performs health checks, resolves dynamic tariffs, an |
| `backend/services/ProviderResponseSanitizer.php` | `ProviderResponseSanitizer` | 7,584 B | 201 | Redacts sensitive secrets, authorization headers, payment credentials, full identity numbers, oversized base64/binary payloads, and executable content from stor |
| `backend/services/RandaAdapter.php` | `RandaAdapter` | 26,859 B | 698 | RandaVerify Identity & Official Slip Provider Adapter (Production PHP) Provider: RandaVerify (https://randaverify.com \| https://docs.randaverify.com) API Base: |
| `backend/services/ReferralEngineService.php` | `ReferralEngineService` | 88,328 B | 1819 | Enterprise Referral Attribution, Configurable Reward/Points Engine, Anti-Fraud Guard, Profit-Safe Settlement Hold, Wallet Conversion, Bank Withdrawal & Report # |
| `backend/services/RefundGuardService.php` | `RefundGuardService` | 28,408 B | 676 | Atomic Refund & Reversal Mutual-Exclusion Guard. Prevents cross-prefix duplicate refunds (REFUND_, REFUND_WH_, REFUND_VQ_, REFUND_VT_, MREF_, PRT_REF_), blocks  |
| `backend/services/ResultDocumentService.php` | `ResultDocumentService` | 175,360 B | 3883 | Secure Provider-Issued, Manual Result & Supporting Document Foundation (Phase 6B) Responsibilities: - Resolve isolated, private storage roots outside public web |
| `backend/services/SecurityControlService.php` | `SecurityControlService` | 55,779 B | 1203 | Centralized Enterprise Security Enforcement Engine: - Server-backed Session Tracking, Idle Timeouts, Concurrent Limits & Revocation - Super Admin & Admin MFA (E |
| `backend/services/ServiceAvailabilityService.php` | `ServiceAvailabilityService` | 77,568 B | 1645 | Centralized Service Availability, Provider Health & Customer Visibility Engine Enforces the 5-gate customer visibility rule: 1. Administrative status is ACTIVE  |
| `backend/services/ServiceCatalogService.php` | `ServiceCatalogService` | 31,902 B | 674 | Service Catalog Business Logic Service |
| `backend/services/ServiceProviderAdapterInterface.php` | `ServiceProviderAdapterInterface` | 3,570 B | 109 | Universal Integration Provider Adapter Interface Enforces decoupling between the core order engine and external service providers. All third-party fulfillment v |
| `backend/services/SmsService.php` | `SmsService` | 9,630 B | 267 | Transactional & OTP SMS Delivery Service (Termii Integration) Dispatches SMS alerts and redacted-log OTP messages without fabricating delivery. |
| `backend/services/SmtpTransport.php` | `SmtpTransport` | 14,911 B | 402 | RFC 5321 / RFC 2822 Native SMTP Socket Transport Pure PHP implementation supporting SSL, TLS/STARTTLS, AUTH LOGIN/PLAIN. |
| `backend/services/StatusNormalizationService.php` | `StatusNormalizationService` | 9,480 B | 233 | Canonical HAMBAK normalized status vocabulary, provider status mapping, terminal-state protections, and customer/admin status DTO helpers. |
| `backend/services/TwoSureVerifyAdapter.php` | `TwoSureVerifyAdapter` | 45,124 B | 1114 | Methods: `getCode()`, `getName()`, `getCategory()`, `getEnvironment()`, `isLive()`, `getSupportedServices()` |
| `backend/services/UlamadataAdapter.php` | `UlamadataAdapter` | 18,035 B | 508 | Ulamadata Telecom & VTU Integration Provider Adapter Provider: Ulamadata / Hambak Tech & Services Base URL: https://ulamadata.ng/api Authentication: Authorizati |
| `backend/services/VeripineAdapter.php` | `VeripineAdapter` | 35,628 B | 754 | Veripine Identity Provider Adapter (Production PHP) Provider: Veripine NIN/BVN Verification (https://veripine.com/api) Verified Capabilities: - NIN Verification |
| `backend/services/VtpassAdapter.php` | `VtpassAdapter` | 3,843 B | 106 | Enterprise VTpass Integration Provider Adapter Implements ServiceProviderAdapterInterface for ProviderManager compatibility. |
| `backend/services/VtuProviderAdapter.php` | `VtuProviderAdapter` | 14,348 B | 329 | Telecom & VTU Carrier Gateway Adapter Implements automated airtime top-up, data bundle activation, network detection, and vendor balance monitoring. |
| `backend/services/WalletService.php` | `WalletService` | 35,698 B | 813 | High-Integrity Financial Settlement Engine Guarantees ACID compliance, SELECT ... FOR UPDATE row-level locking, negative balance prevention, idempotency, and im |
| `backend/services/WebPushService.php` | `WebPushService` | 30,605 B | 722 | HAMBAK — Pure PHP 8.3 Web Push Engine (RFC 8291 aes128gcm + RFC 8292 VAPID ES256). - Zero external Composer dependencies (uses native OpenSSL prime256v1, HKDF,  |

## HOCOS AI Operating System Services (39 files in `backend/services/Hacos/`)
| File | Class / Symbol | Size | Lines | Summary / Key Public Methods |
|---|---|---:|---:|---|
| `backend/services/Hacos/AiProviderGateway.php` | `AiProviderGateway` | 60,915 B | 1194 | HACOS Phase F — Unified Multi-Provider AI Gateway & Runware Execution Pipeline. Enforces: 1. Request validation & capability verification (zero unverified provi |
| `backend/services/Hacos/HacosAiEmployeeService.php` | `HacosAiEmployeeService` | 45,372 B | 873 | HACOS Phase E — Managed Non-Human AI Employees, Lifecycle State Machine, Permissions & Controlled Task Runs. Security Guarantees: - AI Employees NEVER create `u |
| `backend/services/Hacos/HacosAiProviderService.php` | `HacosAiProviderService` | 64,346 B | 1283 | HACOS Phase E — Multi-Provider AI Registry, Model Registry & Department Model Policies. Security Guarantees: - Provider API keys are encrypted via AEAD/HKDF Enc |
| `backend/services/Hacos/HacosApiOpsService.php` | `HacosApiOpsService` | 40,306 B | 774 | HACOS Phase 5 Addition — AI-Operated API Management, Automated Error Detection, 12-Step Diagnosis & Resolution Workflow, Controlled Low-Risk Auto-Repair, Strict |
| `backend/services/Hacos/HacosApprovalService.php` | `HacosApprovalService` | 60,302 B | 1118 | HACOS Phase E — Human / CEO Governance Approval Workflows & Hard-Blocked AI Guardrails. Security Guarantees: - Strict anti-self-approval: requester CANNOT appro |
| `backend/services/Hacos/HacosBillingCommercialService.php` | `HacosBillingCommercialService` | 19,766 B | 364 | HACOS Phase S — Billing, Usage & Commercial Management Service. Financial Source-of-Truth Guarantee: - ZERO duplicate wallet or ledger tables. - Live wallet set |
| `backend/services/Hacos/HacosBudgetUsageService.php` | `HacosBudgetUsageService` | 86,470 B | 1711 | HACOS Phase E — AI Budgets, Hard-Stop Enforcement, Usage Ledger & Performance Analytics. Guarantees: - Tracks spend caps across global, department, ai_employee, |
| `backend/services/Hacos/HacosBusinessIntegrationService.php` | `HacosBusinessIntegrationService` | 14,398 B | 274 | HACOS Phase L — Read-Only Business Integration Adapters & Approval-Gated Action Proposals. Strictly zero duplicated transaction or wallet ledgers; reads directl |
| `backend/services/Hacos/HacosCommandCentreService.php` | `HacosCommandCentreService` | 161,096 B | 2588 | HACOS Phase I — Chief of Staff & CEO Command Centre Service. Implements all 12 Appendix A Executive Overview Widgets, Grounded Chief of Staff Advisor with Citat |
| `backend/services/Hacos/HacosCommercialService.php` | `HacosCommercialService` | 104,449 B | 2019 | HACOS Phase F/G — Live Provider Catalogue Sync, Immutable Cost Snapshots, Guided Internal Staff/Department/AI Model Assignments, Commercial Customer Pricing Eng |
| `backend/services/Hacos/HacosCosAttachmentService.php` | `HacosCosAttachmentService` | 65,241 B | 1354 | Secure Private Attachment Processing, Safe Archive Inventory, SSRF-Safe Link Preview, and Server-Side Speech-to-Text Dispatch for the existing CEO–Chief of Staf |
| `backend/services/Hacos/HacosCosResponseEngine.php` | `HacosCosResponseEngine` | 162,129 B | 2378 | Professional Executive & Technical Response Engine for the existing HOCOS Chief of Staff. Guarantees: - Zero fabricated metrics: distinguishes human employees,  |
| `backend/services/Hacos/HacosCredentialAccessService.php` | `HacosCredentialAccessService` | 52,322 B | 1168 | Methods: `isMrCrisIdentity()`, `getMrCrisProfile()`, `expireOverdueRecords()`, `getOverview()`, `createRequest()`, `decideRequest()` |
| `backend/services/Hacos/HacosCustomerServiceIntelligenceService.php` | `HacosCustomerServiceIntelligenceService` | 20,163 B | 370 | HACOS Phase M — Customer Service Intelligence, Grounded Triage & Human-Approved Reply Dispatch. |
| `backend/services/Hacos/HacosDepartmentWorkflowService.php` | `HacosDepartmentWorkflowService` | 18,452 B | 351 | HACOS Phase K — Department Workflows & 40 Canonical Position Templates across 12 Departments. |
| `backend/services/Hacos/HacosDevPortalService.php` | `HacosDevPortalService` | 30,413 B | 572 | HACOS Phase R — Customer Developer Portal & OpenAPI 3.1 Specification Service. Strictly isolated to authenticated customers managing THEIR OWN sandbox apps, key |
| `backend/services/Hacos/HacosDeveloperPricingService.php` | `HacosDeveloperPricingService` | 20,147 B | 393 | HACOS Phase 5A — Separate Developer API Pricing System. Guarantees: - Completely separated from retail customer pricing tables (read-only snapshot links). - NEV |
| `backend/services/Hacos/HacosDeveloperWorkforceService.php` | `HacosDeveloperWorkforceService` | 55,260 B | 1169 | HACOS Developer Workforce — Grounded System Knowledge, Source Code Intelligence, Production/Staging Topology, 16-Step Task Execution, Escalation Governance & Qu |
| `backend/services/Hacos/HacosEngineeringService.php` | `HacosEngineeringService` | 62,884 B | 1306 | HACOS Phase O — Software Development Department Engineering Capabilities: - 12 Configurable Engineering Roles mapped cleanly to DEV & canonical templates - 10 E |
| `backend/services/Hacos/HacosFeatureFlagService.php` | `HacosFeatureFlagService` | 23,602 B | 579 | HACOS Phase C — Master Kill Switch, Subsection Flags & Immutable Future-Phase Guard |
| `backend/services/Hacos/HacosFinanceService.php` | `HacosFinanceService` | 13,500 B | 255 | HACOS Phase N — Finance & Reconciliation Governance Service. Integrates directly with authoritative `AccountingReconciliationService` and `HacosBudgetUsageServi |
| `backend/services/Hacos/HacosFoundationService.php` | `HacosFoundationService` | 34,263 B | 757 | HACOS Phase C — Foundation Data, Organization, Governance & Hash-Chained Audit Service Guarantees: - Zero fake or placeholder AI employee counts, model telemetr |
| `backend/services/Hacos/HacosIdentityService.php` | `HacosIdentityService` | 62,606 B | 1407 | HACOS Phase D — Identity Directory, CEO Governance, Scoped Role & Permission Overrides, Session Security Enforcement, Non-Login AI Identity Registry & Change Hi |
| `backend/services/Hacos/HacosKnowledgeService.php` | `HacosKnowledgeService` | 98,746 B | 2078 | HACOS Phase H — Corporate Knowledge Repository, Ingestion & Extraction Pipeline, Versioning, Governance Approval, Expiry/Conflict Detection, Prompt-Injection Sa |
| `backend/services/Hacos/HacosLiveAuditRouter.php` | `HacosLiveAuditRouter` | 20,472 B | 357 | Proportional intent-based live production audit router for the HOCOS Chief of Staff. Guarantees: - Only runs checks proportional to the CEO's actual question (n |
| `backend/services/Hacos/HacosNotificationService.php` | `HacosNotificationService` | 20,041 B | 442 | HACOS Phase AA — Multi-Channel Governance Notification Engine. Dispatches real notifications across: 1. In-App Notification Center (`notifications` table) 2. Em |
| `backend/services/Hacos/HacosOperationsService.php` | `HacosOperationsService` | 30,681 B | 591 | HACOS Phase X — Production Operations & Continuous Improvement Service Enforces: - Incident management (SEV-1/SEV-2 cannot resolve/close without linked postmort |
| `backend/services/Hacos/HacosOrgService.php` | `HacosOrgService` | 45,322 B | 975 | HACOS Phase E — Organisation Management: Departments (create/edit/enable/disable/hierarchy), Positions (with cycle prevention), Human Employees (CRUD/link/suspe |
| `backend/services/Hacos/HacosOutboundProviderService.php` | `HacosOutboundProviderService` | 53,645 B | 1060 | HACOS Phase P — Outbound External Provider Integrations Service. Security & Architectural Guarantees: - Outbound-only boundary (strictly separated from Phase Q  |
| `backend/services/Hacos/HacosPermissionService.php` | `HacosPermissionService` | 42,293 B | 1067 | HACOS Phase C + D — Central Server-Side Identity, CEO Governance, Role & RBAC Resolution Engine Security Guarantees: - Denies all portal roles (customer, studen |
| `backend/services/Hacos/HacosPublicApiService.php` | `HacosPublicApiService` | 87,209 B | 1682 | HACOS Phase Q — Inbound Public API Gateway Service. Security & Boundary Guarantees: - Strictly serves approved external endpoints under `/api/v1/public/*` ONLY. |
| `backend/services/Hacos/HacosReportingAutomationService.php` | `HacosReportingAutomationService` | 60,267 B | 1151 | HACOS Phase T — Reporting, Schedules, Workflow Automation & Dead-Letter Governance Guarantees: - Zero duplicate finance, wallet, transaction, customer, or task  |
| `backend/services/Hacos/HacosResilienceService.php` | `HacosResilienceService` | 15,742 B | 352 | HACOS Phase V — Performance, Reliability & Resilience Service Capabilities: - Provider circuit-breaker state inspection & bounded transitions (closed / open / h |
| `backend/services/Hacos/HacosScaleMultiTenantService.php` | `HacosScaleMultiTenantService` | 57,857 B | 1169 | HACOS Phase Y — Scale, Multi-Tenant Isolation, Multi-Country, Multi-Currency, Mobile & Service Expansion Engine Guarantees: - Hierarchy: Platform -> Tenant/Orga |
| `backend/services/Hacos/HacosSecretReferenceService.php` | `HacosSecretReferenceService` | 11,194 B | 267 | Read-only secret reference & configuration metadata registry for HOCOS. SECURITY CONTRACT: - NEVER returns raw secret values, passwords, bearer tokens, API keys |
| `backend/services/Hacos/HacosSecurityComplianceService.php` | `HacosSecurityComplianceService` | 40,648 B | 818 | HACOS Phase U — Security, Privacy & Compliance Hardening Service Guarantees: - Zero duplicate users, wallets, wallet_ledger, transactions, approvals, or audit t |
| `backend/services/Hacos/HacosTaskProjectService.php` | `HacosTaskProjectService` | 54,047 B | 1042 | HACOS Phase J — Central Task & Project Execution Engine. Guarantees: - DAG dependency cycle detection (DEPENDENCY_CYCLE_DETECTED) - Dependency completion gating |
| `backend/services/Hacos/HacosToolRegistryService.php` | `HacosToolRegistryService` | 28,653 B | 508 | HACOS Phase E — AI Tool Registry, Allowlist Assignments & Governed Tool Execution. Security Guarantees: - Tools explicitly classify risk (`low\|medium\|high\|cr |
| `backend/services/Hacos/HacosWebhookService.php` | `HacosWebhookService` | 21,702 B | 504 | HACOS Phase 5A — Secure Outbound Developer Webhooks Service. Security & Reliability Guarantees: - HTTPS-only URLs with strict SSRF blocklist (blocks loopback, R |

## Error Handling & Logging Conventions
- Standard JSON responses via `HambakTech\Core\Response::success()` and `Response::error($msg, $status, $errors, $code)`.
- **Critical HTTP status rule:** Reserve HTTP `401` strictly for missing/expired/invalid **login sessions** (`SESSION_EXPIRED` / `UNAUTHORIZED`). Return HTTP `422` (`INVALID_PIN`) for wrong Transaction PINs and HTTP `400` (`INVALID_OTP`) for wrong OTP codes so the frontend never logs users out on a PIN typo.
- Private exception details logged via `Security::logPrivateError()`; customer-facing errors scrubbed via `Security::sanitizeCustomerError()` and frontend `sanitizeClientFacingError()` to prevent leaking provider names, merchant balances, SQL traces, or API keys.
