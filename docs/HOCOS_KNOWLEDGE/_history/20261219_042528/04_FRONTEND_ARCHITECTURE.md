# 04 — Frontend Architecture

> **Last Audited:** `2026-12-19T04:24:56Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Tech Stack & Build Pipeline `[CODE-VERIFIED]`
- **Framework:** React + TypeScript + Vite (`vite.config.ts`) + Tailwind CSS v4 (`@tailwindcss/vite`).
- **PWA:** `vite-plugin-pwa` with custom service worker (`src/sw.ts` → `dist/sw.js`), `manifest.webmanifest`, `offline.html`, and precaching.
- **Scripts:** `{"dev": "tsx server.ts", "build": "NODE_ENV=production vite build", "preview": "vite preview", "start": "node server.ts", "clean": "rm -rf dist server.js", "lint": "tsc --noEmit"}`
- **Runtime Dependencies:** `@google/genai`, `@tailwindcss/vite`, `@types/bcryptjs`, `@types/canvas-confetti`, `@types/cors`, `@types/nodemailer`, `@types/qrcode`, `@vitejs/plugin-react`, `bcryptjs`, `canvas-confetti`, `cors`, `dotenv`, `express`, `jspdf`, `lucide-react`, `motion`, `nodemailer`, `qrcode`, `react`, `react-dom`, `vite`
- **Dev Dependencies:** `@types/express`, `@types/node`, `@types/react`, `@types/react-dom`, `autoprefixer`, `esbuild`, `tailwindcss`, `tsx`, `typescript`, `vite-plugin-pwa`
- **Production Build:** `npm run build` outputs hashed bundles into `dist/assets/` plus `dist/index.html` and `dist/sw.js`. Note: upload new `dist/assets/*` chunks **before** uploading `dist/index.html` so users never hit 404 chunk errors during deployment.

## Critical Frontend Modules
- **`src/lib/api.ts`** (~9,367 lines): Central typed HTTP client with bearer token injection, request timeout/abort handling, idempotency headers (`X-Idempotency-Key`), customer-safe error sanitization, `shouldHandleSessionExpiry()` (explicitly excludes all PIN/OTP endpoints and `INVALID_PIN`/`INVALID_OTP`/`PIN_LOCKED` codes from logout redirects), and `hambak:pin-setup-required` / `hambak:email-verification-required` / `hambak:session-expired` events.
- **`src/context/AuthContext.tsx`**: Global auth session state, token hydration, `/api/auth/me` refresh, idle timeout, and `hambak:session-expired` listener.
- **`src/components/customer/TransactionPinModal.tsx`**: Reusable keypad modal across all 11 transactional modules (`TelecomPage`, `NinServicesPage`, `ModificationSection`, `EnrolmentSection`, `AdditionalServicesSection`, `PrintingServicesPage`, `DigitalServicesPage`, `ReferralCentrePage`, `NecoPaymentCheckoutModal`, etc.). Includes inline Forgot PIN email OTP reset and professional error alerts (`Incorrect Transaction PIN`, `Transaction PIN Locked`, `Unable to Verify PIN`).
- **`src/components/customer/AdditionalServicesSection.tsx`**: Dynamic provider-category selector (`Clearance Category`, `Validation Type`, `Personalisation Slip Type`, `Modification Category`, `Service Mode`) keyed to active/override provider (`2sureverify` vs `thegreendome` vs `hambak_manual`).
- **`src/components/customer/NinServicesPage.tsx`** & **`IdentitySlipModal.tsx`**: NIN/BVN instant verification, Demographic Search, PDF/official slip rendering, download, and print.
- **`src/pages/admin/hacos/HacosWorkspace.tsx`**: Full 25-page HOCOS Executive & AI Staff console (Overview, Command Centre, Knowledge Repository, Approvals, AI Employees, AI Providers, AI Tools, Budgets, Org, Departments, Tasks, Finance, Operations, CS, Developer Workforce, Commercial, Reports, Security & Compliance, Resilience, Multi-Tenant, Settings).
- **`src/components/admin/accounting/BusinessManagementAccounting.tsx`**: Enterprise accounting, reconciliation, and BI views.
- **`android-app/`**: Android packaging wrapper pointing to the live web app.

## Complete `src/` Module Breakdown
- **`src/App.tsx/`** (1 files): `App.tsx`
- **`src/components/Navbar.tsx/`** (1 files): `Navbar.tsx`
- **`src/components/Phase9IntegrationQa.tsx/`** (1 files): `Phase9IntegrationQa.tsx`
- **`src/components/RootErrorBoundary.tsx/`** (1 files): `RootErrorBoundary.tsx`
- **`src/components/ThemeToggle.tsx/`** (1 files): `ThemeToggle.tsx`
- **`src/components/WalletModal.tsx/`** (1 files): `WalletModal.tsx`
- **`src/components/academy/`** (2 files): `StudentIdCardModal.tsx`, `StudentLmsWorkspace.tsx`
- **`src/components/admin/`** (62 files): `AcademyManagement.tsx`, `AdminKycManagement.tsx`, `AdminNinBvnOperationsSection.tsx`, `AdminOverview.tsx`, `AdminPrintingManagement.tsx`, `AdminReferralCentre.tsx`, `AdminSecurityPinManagement.tsx`, `AdminSupportManagement.tsx`, `AdminWithdrawalCentre.tsx`, `AuditLogsViewer.tsx`, `AvailabilityNotificationCentre.tsx`, `CustomerManagement.tsx`, `DashboardModuleManagement.tsx`, `DigitalServicesManagement.tsx`, `EmailTemplatesManagement.tsx`, `EnrolmentManagement.tsx`, `FootprintsManagement.tsx`, `GlobalSettingsManagement.tsx`, `HambakManualDashboard.tsx`, `LogoUploader.tsx`, `ManualFundingQueue.tsx`, `ManualProviderCostManagement.tsx`, `ModificationManagement.tsx`, `NecoAdminFulfilmentSection.tsx` *(+38 more)*
- **`src/components/cms/`** (1 files): `CmsStudioModal.tsx`
- **`src/components/common/`** (2 files): `BrandLogo.tsx`, `ResultAvailabilityBadge.tsx`
- **`src/components/customer/`** (59 files): `AcademyComingSoonPage.tsx`, `AdditionalInfoSubmissionSection.tsx`, `AdditionalServicesSection.tsx`, `CustomerDashboard.tsx`, `CustomerKycPage.tsx`, `CustomerLoginScreen.tsx`, `DashboardOverview.tsx`, `DedicatedUnverifiedNoticeCard.tsx`, `DigitalServicesPage.tsx`, `EmailVerificationScreen.tsx`, `EnrolmentSection.tsx`, `IdentitySlipModal.tsx`, `LiveNotificationToast.tsx`, `MandatoryPasswordResetModal.tsx`, `MandatoryPinSetupModal.tsx`, `MessagesPage.tsx`, `ModificationSection.tsx`, `NinServicesPage.tsx`, `NotificationsPage.tsx`, `OrdersPage.tsx`, `PrintingServicesPage.tsx`, `ProfilePage.tsx`, `ReferralCentrePage.tsx`, `ReportsComingSoonPage.tsx` *(+35 more)*
- **`src/components/developer/`** (2 files): `DeveloperPortalPage.tsx`, `DeveloperWebhooksAndIncidents.tsx`
- **`src/components/hacos/`** (20 files): `HacosApiOpsTab.tsx`, `HacosBreadcrumbs.tsx`, `HacosCommercialBillingTab.tsx`, `HacosConfirmDialog.tsx`, `HacosCosCameraModal.tsx`, `HacosCosChatComposer.tsx`, `HacosCosMessageItem.tsx`, `HacosCosProcessingSteps.tsx`, `HacosCredentialAccessPanel.tsx`, `HacosDataPanel.tsx`, `HacosDeveloperPricingPanel.tsx`, `HacosFuturePhaseBanner.tsx`, `HacosHeader.tsx`, `HacosPermissionGuard.tsx`, `HacosPublicGatewayTab.tsx`, `HacosSectionNav.tsx`, `HacosStateViews.tsx`, `HacosStatusBadge.tsx`, `HacosSummaryCards.tsx`, `SafeExecutiveMarkdown.tsx`
- **`src/components/instructor/`** (1 files): `InstructorDashboard.tsx`
- **`src/components/public/`** (16 files): `AboutPage.tsx`, `AcademyPage.tsx`, `AnnouncementsPage.tsx`, `AuthModal.tsx`, `ContactPage.tsx`, `FaqPage.tsx`, `Footer.tsx`, `HowItWorksPage.tsx`, `LandingPage.tsx`, `PrivacyPage.tsx`, `PublicNavbar.tsx`, `RatesCalculator.tsx`, `RefundPolicyPage.tsx`, `ServicesPage.tsx`, `StudentVerifyPage.tsx`, `TermsPage.tsx`
- **`src/components/pwa/`** (1 files): `InstallPromptSystem.tsx`
- **`src/context/AdminOpsWorkbenchContext.tsx/`** (1 files): `AdminOpsWorkbenchContext.tsx`
- **`src/context/AuthContext.tsx/`** (1 files): `AuthContext.tsx`
- **`src/context/CmsContext.tsx/`** (1 files): `CmsContext.tsx`
- **`src/context/ThemeContext.tsx/`** (1 files): `ThemeContext.tsx`
- **`src/data/nigeriaGeoData.ts/`** (1 files): `nigeriaGeoData.ts`
- **`src/hooks/usePWAInstall.ts/`** (1 files): `usePWAInstall.ts`
- **`src/lib/api.ts/`** (1 files): `api.ts`
- **`src/lib/avatar.ts/`** (1 files): `avatar.ts`
- **`src/lib/customerMessages.ts/`** (1 files): `customerMessages.ts`
- **`src/lib/hacos/`** (3 files): `api.ts`, `mediaPermissions.ts`, `permissions.ts`
- **`src/lib/idempotency.ts/`** (1 files): `idempotency.ts`
- **`src/lib/lazyWithRetry.ts/`** (1 files): `lazyWithRetry.ts`
- **`src/lib/manualPermissions.ts/`** (1 files): `manualPermissions.ts`
- **`src/lib/navigationHistory.ts/`** (1 files): `navigationHistory.ts`
- **`src/lib/notificationAlerts.ts/`** (1 files): `notificationAlerts.ts`
- **`src/lib/notificationSound.ts/`** (1 files): `notificationSound.ts`
- **`src/lib/pdfReport.ts/`** (1 files): `pdfReport.ts`
- **`src/lib/recoveryState.ts/`** (1 files): `recoveryState.ts`
- **`src/lib/resultFormat.ts/`** (1 files): `resultFormat.ts`
- **`src/lib/roles.ts/`** (1 files): `roles.ts`
- **`src/lib/startupDiagnostics.ts/`** (1 files): `startupDiagnostics.ts`
- **`src/main.tsx/`** (1 files): `main.tsx`
- **`src/pages/admin/`** (25 files): `HacosAiEmployeesPage.tsx`, `HacosAiProvidersPage.tsx`, `HacosAiToolsPage.tsx`, `HacosApprovalsPage.tsx`, `HacosAuditPreviewPanel.tsx`, `HacosBudgetsUsagePage.tsx`, `HacosCommandCentrePage.tsx`, `HacosCommercialPage.tsx`, `HacosCustomerServicePage.tsx`, `HacosDepartmentWorkflowsPage.tsx`, `HacosDeveloperWorkforcePage.tsx`, `HacosFinancePage.tsx`, `HacosIdentityPage.tsx`, `HacosIntegrationsPage.tsx`, `HacosKnowledgeRepositoryPage.tsx`, `HacosOperationsPage.tsx`, `HacosOrganizationPage.tsx`, `HacosOverviewPage.tsx`, `HacosPerformanceResiliencePage.tsx`, `HacosReportsAutomationPage.tsx`, `HacosScaleMultiTenantPage.tsx`, `HacosSecurityCompliancePage.tsx`, `HacosSettingsPage.tsx`, `HacosTasksProjectsPage.tsx` *(+1 more)*
- **`src/sw.ts/`** (1 files): `sw.ts`
- **`src/types.ts/`** (1 files): `types.ts`
- **`src/types/hacos/`** (1 files): `index.ts`
