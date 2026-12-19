# 10 — Business Services & Operational Workflows

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

Every transactional flow follows the standard HAMBAK lifecycle:
**Customer Request → Auth & Email/KYC Gate → Transaction PIN Check (`422` on error) → Idempotency Check → Atomic Wallet Debit (`FOR UPDATE`) → Provider Routing (`FulfilmentRouterService`) → DB Update & Slip/Document Save → Email/Push Notification → Auto-Refund on Confirmed Failure (`RefundGuardService`)**.

## Discovered Platform Modules `[CODE-VERIFIED]`
1. **Authentication & Security** (`AuthController.php`, `MfaService.php`, `PinSecurityService.php`): Registration, email OTP verification, login, MFA (TOTP/email), password reset, session management, compulsory PIN setup/change/reset.
2. **NIN & BVN Instant Verification** (`VerificationController.php`, `IdentityNormalizationService.php`, `ResultDocumentService.php`): `nin_v1`, `phone_v1`, `demo_v1`, `bvn_v1`, `bvn_retrieval` with PDF/official slip normalization, preview, download, and print.
3. **Additional NIN Services** (`AdditionalServicesController.php`): `nin_validation`, `ipe_clearance`, `nin_personalization`, `nin_personalization_2`, `modification_clearance`, `nin_delinking`. Dynamic provider-specific category injection for `2sureverify` vs `thegreendome` vs `hambak_manual`.
4. **NIN & BVN Modifications** (`ModificationController.php`): Name/DOB/phone/address/gender/over-age/child modifications; BVN modification bank sync from 2SureVerify.
5. **Enrolments** (`EnrolmentController.php`): New NIN/BVN enrolment submissions and tracking.
6. **HAMBAK Manual Fulfilment Desk** (`HambakManualController.php`): Internal operator queues, document previews, workload assignment, history, manual cost tracking.
7. **Telecom & VTU** (`TelecomController.php`): Data, airtime, airtime pins, data pins, airtime swap, cable TV, electricity, exam PINs, bulk SMS (primary `ulamadata`, secondary `vtpass`).
8. **KYC & Compliance** (`CustomerController.php`, `AdminKycManagement.tsx`): Tier 1–3 upgrades, secure document storage outside webroot.
9. **Printing Services** (`PrintingController.php`, `PrintingService.php`): Custom slip/card print orders and fulfilment queue.
10. **Academy (HTDA LMS)** (`AcademyController.php`, `AcademyLmsController.php`, 21 `academy_*` tables): Applications, cohorts, labs, faculty, tuition, certificates, student ID cards.
11. **NECO / NCEE Exam Portal** (`NecoNceeController.php`, 9 `neco_*` tables): Bulk Excel import, multi-passport workbench, photocard fulfilment, payment batches.
12. **Referrals & Rewards** (`ReferralController.php`, `ReferralEngineService.php`, 7 `referral_*` tables): Codes, commissions, withdrawals.
13. **Digital Services & Store** (`DigitalServicesController.php`, `StoreManagement.tsx`): Digital product catalogue & order tracking.
14. **Developer Portal & Public API Gateway** (`HacosDevPortalController.php`, `PublicApiGatewayController.php`): External API keys, `/api/v1/public/*` (12 endpoints), usage metering.
15. **Notifications, Email, SMS & Web Push** (`MailService.php`, `SmsService.php`, `WebPushService.php`, `AnnouncementEmailService.php`, `AvailabilityNotificationService.php`).
16. **Support & Messaging** (`SupportController.php`, `MessagesPage.tsx`, `SupportManagement.tsx`).
17. **CMS & Website Management** (`WebsiteManagement.tsx`, `CmsStudioModal.tsx`, `cms_*` tables).
