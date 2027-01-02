<?php
/**
 * @file index.php
 * Master API Entry Point & Front Controller for HambakTech Enterprise Portal
 * Standard PHP 8.2+ Architecture
 */

declare(strict_types=1);

namespace HambakTech;

define('HAMBAKTECH_ROOT', __DIR__);
require_once __DIR__ . '/core/autoload.php';

use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Router;
use HambakTech\Middleware\RateLimitMiddleware;

use HambakTech\Controllers\AuthController;
use HambakTech\Controllers\WalletController;
use HambakTech\Controllers\VerificationController;
use HambakTech\Controllers\TelecomController;
use HambakTech\Controllers\AdminController;
use HambakTech\Controllers\AdminOpsController;
use HambakTech\Controllers\CmsController;
use HambakTech\Controllers\CustomerController;
use HambakTech\Controllers\SystemController;
use HambakTech\Controllers\SupportController;
use HambakTech\Controllers\SettingsController;
use HambakTech\Controllers\NotificationController;
use HambakTech\Controllers\AcademyController;
use HambakTech\Controllers\AcademyLmsController;
use HambakTech\Controllers\ModificationController;
use HambakTech\Controllers\EnrolmentController;
use HambakTech\Controllers\ReferralController;
use HambakTech\Controllers\AccountingController;
use HambakTech\Controllers\PrintingController;
use HambakTech\Controllers\AdditionalServicesController;
use HambakTech\Controllers\HambakManualController;
use HambakTech\Controllers\NecoNceeController;
use HambakTech\Controllers\HacosController;
use HambakTech\Controllers\HacosIdentityController;
use HambakTech\Controllers\HacosCredentialAccessController;
use HambakTech\Controllers\HacosOrgController;
use HambakTech\Controllers\HacosAiController;
use HambakTech\Controllers\HacosGovernanceController;
use HambakTech\Controllers\HacosDeveloperController;
use HambakTech\Controllers\HacosCommercialController;
use HambakTech\Controllers\HacosKnowledgeController;
use HambakTech\Controllers\HacosCommandCentreController;
use HambakTech\Controllers\HacosTaskProjectController;
use HambakTech\Controllers\HacosDepartmentWorkflowController;
use HambakTech\Controllers\HacosIntegrationsController;
use HambakTech\Controllers\HacosCustomerServiceController;
use HambakTech\Controllers\HacosFinanceController;
use HambakTech\Controllers\PublicApiGatewayController;
use HambakTech\Controllers\HacosDevPortalController;
use HambakTech\Controllers\HacosBillingCommercialController;
use HambakTech\Controllers\HacosReportingAutomationController;
use HambakTech\Controllers\HacosSecurityComplianceController;
use HambakTech\Controllers\HacosResilienceController;
use HambakTech\Controllers\HacosOperationsController;
use HambakTech\Controllers\HacosScaleMultiTenantController;
use HambakTech\Controllers\HacosApiOpsController;
use HambakTech\Controllers\HacosGovernanceOpsController;
use HambakTech\Controllers\HacosProviderDocIntakeController;
use HambakTech\Controllers\PrivateAiStudioController;
use HambakTech\Controllers\NodeQueueController;
use HambakTech\Controllers\GlobalServiceActivityController;
use HambakTech\Controllers\CeoActionRegisterController;
use HambakTech\Controllers\ServiceVisibilityController;
use HambakTech\Controllers\DiagnosticsController;

$request = new Request();
RateLimitMiddleware::handle($request);
$router = new Router();

// -----------------------------------------------------------------------------
// 1. SYSTEM, CPANEL & SCHEMA SYNC
// -----------------------------------------------------------------------------
$router->get('/api/health', [SystemController::class, 'health']);
$router->get('/api/app/version', [SystemController::class, 'appVersion']);
$router->get('/api/system/status', [SystemController::class, 'status']);
$router->get('/api/system/settings', [SystemController::class, 'settings']);
$router->get('/api/system/rates', [SystemController::class, 'rates']);
$router->get('/api/system/audit-logs', [AdminController::class, 'auditLogs']);
$router->post('/api/system/test-smtp', [SystemController::class, 'testSmtp']);
$router->post('/api/system/sync-schema', [SystemController::class, 'syncSchema']);
$router->post('/api/system/init-database', [SystemController::class, 'initDatabase']);
$router->get('/api/cpanel/diagnostics', [SystemController::class, 'cpanelDiagnostics']);
$router->get('/api/cpanel/info', [SystemController::class, 'cpanelInfo']);
$router->post('/api/cpanel/test-sftp', [SystemController::class, 'testSftp']);
$router->get('/api/cpanel/export-package', [SystemController::class, 'exportPackage']);

// -----------------------------------------------------------------------------
// 2. CMS & BRANDING
// -----------------------------------------------------------------------------
$router->get('/api/cms/public-data', [CmsController::class, 'publicData']);
$router->get('/api/cms/public-content', [CmsController::class, 'publicData']);
$router->get('/api/cms/public', [CmsController::class, 'publicData']);
$router->get('/api/cms/admin', [CmsController::class, 'adminData']);
$router->post('/api/cms/branding', [CmsController::class, 'updateBranding']);
$router->put('/api/cms/branding', [CmsController::class, 'updateBranding']);
$router->post('/api/cms/sections', [CmsController::class, 'updateSections']);
$router->put('/api/cms/sections', [CmsController::class, 'updateSections']);
$router->post('/api/cms/visibility', [CmsController::class, 'updateVisibility']);
$router->put('/api/cms/visibility', [CmsController::class, 'updateVisibility']);
$router->put('/api/cms/page-visibility', [CmsController::class, 'updateVisibility']);
$router->post('/api/cms/announcements', [CmsController::class, 'saveAnnouncement']);
$router->put('/api/cms/announcements/:id', [CmsController::class, 'updateAnnouncement']);
$router->delete('/api/cms/announcements/:id', [CmsController::class, 'deleteAnnouncement']);
$router->post('/api/cms/faqs', [CmsController::class, 'saveFaq']);
$router->put('/api/cms/faqs/:id', [CmsController::class, 'updateFaq']);
$router->delete('/api/cms/faqs/:id', [CmsController::class, 'deleteFaq']);
$router->post('/api/cms/navigation', [CmsController::class, 'updateNavigation']);
$router->put('/api/cms/navigation', [CmsController::class, 'updateNavigation']);
$router->post('/api/cms/contact', [CmsController::class, 'contact']);

// -----------------------------------------------------------------------------
// 3. AUTHENTICATION & USER PROFILE
// -----------------------------------------------------------------------------
$router->post('/api/auth/login', [AuthController::class, 'login']);
$router->post('/api/auth/register', [AuthController::class, 'register']);
$router->get('/api/auth/verify-email', [AuthController::class, 'verifyEmail']);
$router->post('/api/auth/verify-email', [AuthController::class, 'verifyEmail']);
$router->post('/api/auth/resend-verification', [AuthController::class, 'resendVerification']);
$router->post('/api/auth/forgot-password', [AuthController::class, 'forgotPassword']);
$router->post('/api/auth/resend-otp', [AuthController::class, 'resendOtp']);
$router->post('/api/auth/verify-otp', [AuthController::class, 'verifyOtp']);
$router->post('/api/auth/reset-password', [AuthController::class, 'resetPassword']);
$router->get('/api/auth/me', [AuthController::class, 'me']);
$router->put('/api/auth/profile', [AuthController::class, 'updateProfile']);
$router->post('/api/auth/change-password', [AuthController::class, 'changePassword']);
$router->post('/api/auth/complete-required-password-reset', [AuthController::class, 'completeRequiredPasswordReset']);
$router->post('/api/auth/set-pin', [AuthController::class, 'setPin']);
$router->post('/api/auth/verify-pin', [AuthController::class, 'verifyPin']);
$router->get('/api/auth/pin-policy', [ReferralController::class, 'publicPinPolicy']);
$router->post('/api/auth/pin/request-otp', [ReferralController::class, 'requestPinResetOtp']);
$router->post('/api/auth/pin/reset-otp', [ReferralController::class, 'confirmPinResetOtp']);
$router->post('/api/auth/mfa/verify', [ReferralController::class, 'verifyMfaChallenge']);
$router->get('/api/auth/mfa/status', [ReferralController::class, 'mfaStatus']);
$router->post('/api/auth/mfa/totp/setup', [ReferralController::class, 'beginTotpSetup']);
$router->post('/api/auth/mfa/totp/confirm', [ReferralController::class, 'confirmTotpSetup']);
$router->post('/api/auth/mfa/email', [ReferralController::class, 'setEmailMfa']);
$router->post('/api/auth/mfa/disable', [ReferralController::class, 'disableMfa']);
$router->post('/api/auth/logout', [ReferralController::class, 'logout']);
$router->post('/api/auth/logout-all', [ReferralController::class, 'logoutAll']);
$router->get('/api/auth/sessions', [ReferralController::class, 'listSessions']);
$router->delete('/api/auth/sessions/:id', [ReferralController::class, 'revokeOwnSession']);

// -----------------------------------------------------------------------------
// 4. FINANCIAL WALLET & SETTLEMENT
// -----------------------------------------------------------------------------
$router->get('/api/wallet/summary', [WalletController::class, 'summary']);
$router->get('/api/wallet/transactions', [WalletController::class, 'transactions']);
$router->get('/api/wallet/statement', [WalletController::class, 'statement']);
$router->get('/api/wallet/gateways', [WalletController::class, 'gateways']);
$router->post('/api/wallet/admin/gateways/switch', [WalletController::class, 'switchGateway']);
$router->post('/api/wallet/fund/initiate', [WalletController::class, 'initiateFunding']);
$router->post('/api/wallet/paystack/initialize', [WalletController::class, 'initiateFunding']);
$router->post('/api/wallet/flutterwave/initialize', [WalletController::class, 'initiateFunding']);
$router->post('/api/wallet/fund/verify', [WalletController::class, 'verifyFunding']);
$router->post('/api/wallet/paystack/verify', [WalletController::class, 'verifyFunding']);
$router->post('/api/wallet/flutterwave/verify', [WalletController::class, 'verifyFunding']);
$router->post('/api/wallet/paystack/webhook', [WalletController::class, 'paystackWebhook']);
$router->post('/api/webhooks', [WalletController::class, 'paystackWebhook']);
$router->post('/api/webhooks/paystack', [WalletController::class, 'paystackWebhook']);
$router->post('/api/wallet/flutterwave/webhook', [WalletController::class, 'flutterwaveWebhook']);
$router->post('/api/wallet/manual-funding', [WalletController::class, 'manualFunding']);
$router->get('/api/wallet/receipt/:filename', [WalletController::class, 'getReceipt']);
$router->get('/api/wallet/virtual-account', [WalletController::class, 'virtualAccount']);
$router->get('/api/wallet/virtual-account/banks', [WalletController::class, 'listDvaBanks']);
$router->post('/api/wallet/virtual-account/provision', [WalletController::class, 'provisionVirtualAccount']);

// Aliases for Wallet Admin (Pending fundings, Approve, Reject, Adjust Balance, Reports, Paystack DVA Telemetry)
$router->get('/api/wallet/admin/pending-fundings', [AdminController::class, 'manualFundingRequests']);
$router->get('/api/wallet/admin/financial-reports', [AdminController::class, 'financialReports']);
$router->post('/api/wallet/admin/approve-funding/:id', [AdminController::class, 'approveFunding']);
$router->post('/api/wallet/admin/reject-funding/:id', [AdminController::class, 'rejectFunding']);
$router->post('/api/wallet/admin/adjust-balance', [AdminController::class, 'creditDebitUser']);
$router->get('/api/admin/wallet/paystack/dva-status', [WalletController::class, 'adminDvaStatus']);
$router->get('/api/admin/wallet/paystack/dva-customer/:id', [WalletController::class, 'adminDvaCustomerDetail']);
$router->post('/api/admin/wallet/paystack/dva-requery', [WalletController::class, 'adminRequeryDva']);
$router->post('/api/admin/wallet/paystack/dva-action', [WalletController::class, 'adminDvaAction']);
$router->post('/api/admin/wallet/paystack/dva-resolve-settlement', [WalletController::class, 'adminResolveDvaSettlement']);
$router->post('/api/admin/wallet/paystack/dva-settings', [WalletController::class, 'adminSaveDvaSettings']);
$router->post('/api/admin/wallet/paystack/reconcile', [WalletController::class, 'adminReconcilePaystack']);

// -----------------------------------------------------------------------------
// 5. IDENTITY VERIFICATION (NIN & BVN)
// -----------------------------------------------------------------------------
$router->get('/api/verification/services', [VerificationController::class, 'services']);
$router->get('/api/verification/service-options', [VerificationController::class, 'serviceOptions']);
$router->post('/api/verification/verify', [VerificationController::class, 'verify']);
$router->get('/api/verification/history', [VerificationController::class, 'history']);
$router->get('/api/verification/slip-templates', [VerificationController::class, 'slipTemplates']);
$router->get('/api/verification/banks', [VerificationController::class, 'banks']);
$router->get('/api/verification/banks/modification', [VerificationController::class, 'modificationBanks']);
$router->get('/api/verification/banks/enrollment', [VerificationController::class, 'enrollmentBanks']);
$router->get('/api/verification/status/:ref', [VerificationController::class, 'checkStatus']);
$router->get('/api/verification/recover', [VerificationController::class, 'recover']);
$router->get('/api/verification/record/:id', [VerificationController::class, 'getRecord']);
$router->get('/api/verification/record/:id/pdf', [VerificationController::class, 'downloadPdf']);
$router->post('/api/verification/upload-document', [VerificationController::class, 'uploadDocument']);
$router->get('/api/verification/document/:id', [VerificationController::class, 'getDocument']);
$router->post('/api/verification/:id/submit-info', [VerificationController::class, 'submitAdditionalInfo']);
$router->post('/api/verification/:id/poll', [VerificationController::class, 'pollStatus']);
$router->post('/api/admin/verification/:id/poll', [VerificationController::class, 'adminPollStatus']);
$router->post('/api/manual-orders/:domain/:id/cancel', [HambakManualController::class, 'cancelOrderCustomer']);

// -----------------------------------------------------------------------------
// 5B. MANUAL NIN & BVN MODIFICATIONS (STAGE 3)
// -----------------------------------------------------------------------------
$router->get('/api/modifications/services', [ModificationController::class, 'services']);
$router->get('/api/modifications/bvn-types', [ModificationController::class, 'bvnTypes']);
$router->post('/api/modifications/upload-document', [ModificationController::class, 'uploadDocument']);
$router->get('/api/modifications/document/:id', [ModificationController::class, 'getDocument']);
$router->post('/api/modifications/submit', [ModificationController::class, 'submit']);
$router->get('/api/modifications/history', [ModificationController::class, 'history']);
$router->get('/api/modifications/:id/status', [ModificationController::class, 'requestStatus']);
$router->get('/api/modifications/:id/result-document', [ModificationController::class, 'downloadResultDocument']);
$router->post('/api/modifications/:id/poll', [ModificationController::class, 'pollStatus']);
$router->post('/api/modifications/:id/submit-info', [ModificationController::class, 'submitAdditionalInfo']);
$router->post('/api/modifications/webhook', [ModificationController::class, 'webhook']);

// -----------------------------------------------------------------------------
// 5C. HAMBAK ENROLMENT CENTRE — VERIFIED MANUAL NIN ENROLMENT (STAGE 4)
// -----------------------------------------------------------------------------
$router->get('/api/enrolments/services', [EnrolmentController::class, 'services']);
$router->post('/api/enrolments/upload-document', [EnrolmentController::class, 'uploadDocument']);
$router->get('/api/enrolments/document/:id', [EnrolmentController::class, 'getDocument']);
$router->get('/api/enrolments/sample/:id', [EnrolmentController::class, 'getSampleDocument']);
$router->post('/api/enrolments/submit', [EnrolmentController::class, 'submit']);
$router->get('/api/enrolments/history', [EnrolmentController::class, 'history']);
$router->get('/api/enrolments/:id/status', [EnrolmentController::class, 'orderStatus']);
$router->get('/api/enrolments/:id/result-document', [EnrolmentController::class, 'downloadResultDocument']);
$router->post('/api/enrolments/:id/poll', [EnrolmentController::class, 'pollStatus']);
$router->post('/api/enrolments/:id/submit-info', [EnrolmentController::class, 'submitAdditionalInfo']);
$router->post('/api/enrolments/:id/submit-additional-info', [EnrolmentController::class, 'submitAdditionalInfo']);
$router->post('/api/enrolments/webhook', [EnrolmentController::class, 'webhook']);

// -----------------------------------------------------------------------------
// 5D. VERIFIED ASYNC CLEARANCE, VALIDATION, PERSONALISATION & NPC SERVICES (PHASE 4)
// -----------------------------------------------------------------------------
$router->get('/api/additional-services/catalog', [AdditionalServicesController::class, 'catalog']);
$router->post('/api/additional-services/upload', [AdditionalServicesController::class, 'uploadDocument']);
$router->get('/api/additional-services/document/:id', [AdditionalServicesController::class, 'getDocument']);
$router->get('/api/additional-services/:id/result-document', [AdditionalServicesController::class, 'downloadResultDocument']);
$router->post('/api/additional-services/submit', [AdditionalServicesController::class, 'submit']);
$router->post('/api/additional-services/batch', [AdditionalServicesController::class, 'submitBatchTracking']);
$router->post('/api/additional-services/validation/batch', [AdditionalServicesController::class, 'submitBatchValidation']);
$router->post('/api/additional-services/validation/check-nin', [AdditionalServicesController::class, 'manualCheckNinValidation']);
$router->post('/api/additional-services/check-tracking', [AdditionalServicesController::class, 'manualCheckByTracking']);
$router->get('/api/additional-services/history', [AdditionalServicesController::class, 'history']);
$router->get('/api/additional-services/:id/status', [AdditionalServicesController::class, 'requestStatus']);
$router->post('/api/additional-services/:id/poll', [AdditionalServicesController::class, 'pollStatus']);
$router->post('/api/additional-services/:id/retry-express-slip', [AdditionalServicesController::class, 'retryExpressSlip']);
$router->post('/api/additional-services/:id/submit-info', [AdditionalServicesController::class, 'submitAdditionalInfo']);
$router->post('/api/additional-services/webhook', [AdditionalServicesController::class, 'webhook']);
$router->get('/api/webhooks/thegreendome', [AdditionalServicesController::class, 'theGreenDomeWebhookHealth']);
$router->post('/api/webhooks/thegreendome', [AdditionalServicesController::class, 'theGreenDomeWebhook']);

// -----------------------------------------------------------------------------
// 6. TELECOMMUNICATIONS (DATA, AIRTIME, BILLS, PINS, EXAMS, SWAP, BULKSMS)
// -----------------------------------------------------------------------------
$router->get('/api/telecom/plans', [TelecomController::class, 'plans']);
$router->post('/api/telecom/plans/sync', [TelecomController::class, 'syncPlans']);
$router->post('/api/telecom/validate-phone', [TelecomController::class, 'validatePhone']);
$router->post('/api/telecom/data', [TelecomController::class, 'purchaseData']);
$router->post('/api/telecom/purchase-data', [TelecomController::class, 'purchaseData']);
$router->post('/api/telecom/airtime', [TelecomController::class, 'topupAirtime']);
$router->post('/api/telecom/purchase-airtime', [TelecomController::class, 'topupAirtime']);
$router->get('/api/telecom/airtime-pins/denominations', [TelecomController::class, 'airtimePinDenominations']);
$router->post('/api/telecom/airtime-pin', [TelecomController::class, 'vendAirtimePin']);
$router->post('/api/telecom/purchase-airtime-pin', [TelecomController::class, 'vendAirtimePin']);
$router->get('/api/telecom/data-pins/denominations', [TelecomController::class, 'dataPinDenominations']);
$router->post('/api/telecom/data-pin', [TelecomController::class, 'vendDataPin']);
$router->post('/api/telecom/purchase-data-pin', [TelecomController::class, 'vendDataPin']);
$router->get('/api/telecom/vouchers/:id', [TelecomController::class, 'orderVouchers']);
$router->get('/api/telecom/airtime-swap/config', [TelecomController::class, 'airtimeSwapConfig']);
$router->post('/api/telecom/airtime-swap', [TelecomController::class, 'processAirtimeSwap']);
$router->get('/api/telecom/cable-packages', [TelecomController::class, 'cablePackages']);
$router->get('/api/telecom/cable/validate', [TelecomController::class, 'validateSmartcard']);
$router->post('/api/telecom/verify-smartcard', [TelecomController::class, 'validateSmartcard']);
$router->post('/api/telecom/cable/subscribe', [TelecomController::class, 'renewCable']);
$router->post('/api/telecom/purchase-cable', [TelecomController::class, 'renewCable']);
$router->get('/api/telecom/electricity-discos', [TelecomController::class, 'electricityDiscos']);
$router->get('/api/telecom/electricity/validate', [TelecomController::class, 'validateMeter']);
$router->post('/api/telecom/verify-meter', [TelecomController::class, 'validateMeter']);
$router->post('/api/telecom/electricity/pay', [TelecomController::class, 'vendElectricity']);
$router->post('/api/telecom/purchase-electricity', [TelecomController::class, 'vendElectricity']);
$router->get('/api/telecom/exam-packages', [TelecomController::class, 'examPackages']);
$router->post('/api/telecom/exam/purchase', [TelecomController::class, 'vendExamPin']);
$router->post('/api/telecom/purchase-exam-pin', [TelecomController::class, 'vendExamPin']);
$router->post('/api/telecom/bulksms', [TelecomController::class, 'sendBulkSms']);
$router->post('/api/telecom/send-bulksms', [TelecomController::class, 'sendBulkSms']);
$router->get('/api/telecom/bulksms/report', [TelecomController::class, 'smsReport']);
$router->get('/api/telecom/config', [TelecomController::class, 'telecomConfig']);
$router->post('/api/telecom/webhook', [TelecomController::class, 'webhook']);
$router->post('/api/telecom/webhook/ulamadata', [TelecomController::class, 'webhook']);
$router->post('/api/telecom/webhook/vtpass', [TelecomController::class, 'vtpassWebhook']);
$router->get('/api/telecom/orders', [TelecomController::class, 'orders']);
$router->get('/api/telecom/history', [TelecomController::class, 'orders']);
$router->get('/api/telecom/verify/:ref', [TelecomController::class, 'verifyTransaction']);
$router->get('/api/telecom/providers', [TelecomController::class, 'providers']);
$router->post('/api/telecom/providers/switch', [TelecomController::class, 'switchProvider']);

// -----------------------------------------------------------------------------
// 7. CUSTOMER PORTAL & KYC STATUS
// -----------------------------------------------------------------------------
$router->get('/api/customer/dashboard', [CustomerController::class, 'dashboard']);
$router->get('/api/customer/summary', [CustomerController::class, 'summary']);
$router->get('/api/dashboard/config', [CustomerController::class, 'dashboardConfig']);
$router->put('/api/customer/profile', [AuthController::class, 'updateProfile']);
$router->put('/api/customer/password', [AuthController::class, 'changePassword']);
$router->put('/api/customer/pin', [CustomerController::class, 'updatePin']);
$router->post('/api/customer/verify-pin', [AuthController::class, 'verifyPin']);
$router->put('/api/customer/preferences', [CustomerController::class, 'updatePreferences']);
$router->post('/api/customer/kyc', [CustomerController::class, 'submitKyc']);
$router->post('/api/customer/kyc-submit', [CustomerController::class, 'submitKyc']);
$router->post('/api/customer/manual-funding', [WalletController::class, 'manualFunding']);
$router->get('/api/customer/notifications', [CustomerController::class, 'notifications']);
$router->post('/api/customer/notifications/:id/read', [CustomerController::class, 'markNotificationRead']);
$router->put('/api/customer/notifications/:id/read', [CustomerController::class, 'markNotificationRead']);
$router->put('/api/customer/notifications/read-all', [CustomerController::class, 'markAllNotificationsRead']);
$router->get('/api/push/vapid-public-key', [CustomerController::class, 'pushVapidPublicKey']);
$router->post('/api/customer/push/subscribe', [CustomerController::class, 'pushSubscribe']);
$router->post('/api/customer/push/unsubscribe', [CustomerController::class, 'pushUnsubscribe']);
$router->get('/api/customer/push/status', [CustomerController::class, 'pushStatus']);
$router->post('/api/customer/push/test', [CustomerController::class, 'pushTest']);
$router->get('/api/customer/statement', [WalletController::class, 'statement']);
$router->post('/api/customer/upload', [CustomerController::class, 'uploadDocument']);
$router->get('/api/customer/document/:id', [CustomerController::class, 'getDocument']);
$router->post('/api/customer/avatar', [CustomerController::class, 'uploadAvatar']);
$router->get('/api/customer/avatar/:filename', [CustomerController::class, 'serveAvatar']);
$router->get('/api/customer/store', [CustomerController::class, 'storeItems']);
$router->post('/api/customer/store/waitlist', [CustomerController::class, 'subscribeStoreWaitlist']);
$router->get('/api/customer/academy', [AcademyController::class, 'customerAcademy']);
$router->post('/api/customer/academy/apply', [AcademyController::class, 'customerApply']);
$router->post('/api/customer/academy/applications/:id/respond', [AcademyController::class, 'customerRespondApplication']);
$router->post('/api/customer/academy/applications/:id/enroll', [AcademyController::class, 'customerCompleteEnrollment']);
$router->post('/api/customer/academy/applications/:id/withdraw', [AcademyController::class, 'customerWithdrawApplication']);
$router->post('/api/customer/academy/upload-passport', [AcademyController::class, 'customerUploadPassport']);
$router->get('/api/customer/reports', [CustomerController::class, 'reports']);
$router->post('/api/customer/reports/notify', [CustomerController::class, 'subscribeReportsNotify']);
$router->get('/api/customer/messages', [CustomerController::class, 'messages']);
$router->put('/api/customer/messages/:id/read', [CustomerController::class, 'markMessageRead']);

// Public Digital Training Academy & Student Verification Routes
$router->get('/api/academy/public', [AcademyController::class, 'publicOverview']);
$router->post('/api/academy/apply', [AcademyController::class, 'apply']);
$router->get('/api/academy/application-status', [AcademyController::class, 'applicationStatus']);
$router->get('/api/academy/invitations/validate', [AcademyController::class, 'validateInvitation']);
$router->post('/api/academy/activate-account', [AcademyController::class, 'activateAccount']);
$router->post('/api/academy/applications/:id/resubmit', [AcademyController::class, 'resubmitApplication']);
$router->post('/api/academy/upload-passport', [AcademyController::class, 'uploadPassport']);
$router->get('/api/academy/passport/:filename', [AcademyController::class, 'servePassport']);
$router->get('/api/academy/verify', [AcademyController::class, 'verifyStudent']);
$router->get('/api/academy/verify/:p1/:p2/:p3', [AcademyController::class, 'verifyStudent']);
$router->get('/api/academy/verify/:p1/:p2', [AcademyController::class, 'verifyStudent']);
$router->get('/api/academy/verify/:student_id', [AcademyController::class, 'verifyStudent']);

// Customer KYC & Purchase Authorization
$router->get('/api/kyc/status', [CustomerController::class, 'kycStatus']);
$router->post('/api/kyc/submit', [CustomerController::class, 'submitKycFull']);
$router->post('/api/kyc/authorize-purchase', [CustomerController::class, 'authorizePurchase']);
$router->get('/api/kyc/virtual-account', [CustomerController::class, 'virtualAccount']);
$router->post('/api/kyc/virtual-account/provision', [WalletController::class, 'provisionVirtualAccount']);

// Customer Referral, Rewards, Points & Withdrawal Centre
$router->get('/api/referrals/public-config', [ReferralController::class, 'publicConfig']);
$router->get('/api/referrals/validate-code', [ReferralController::class, 'validateCode']);
$router->get('/api/referrals/dashboard', [ReferralController::class, 'dashboard']);
$router->post('/api/referrals/convert-to-wallet', [ReferralController::class, 'convertToWallet']);
$router->post('/api/referrals/convert-points', [ReferralController::class, 'convertPoints']);
$router->get('/api/referrals/withdrawals', [ReferralController::class, 'listWithdrawals']);
$router->post('/api/referrals/withdrawals', [ReferralController::class, 'requestWithdrawal']);
$router->post('/api/referrals/withdrawals/:id/cancel', [ReferralController::class, 'cancelWithdrawal']);

// -----------------------------------------------------------------------------
// 8. SUPER ADMIN CONSOLE & OPERATIONS
// -----------------------------------------------------------------------------
// Overview & Metrics
$router->get('/api/admin/overview', [AdminController::class, 'overview']);

// Private Admin NIN & BVN Operations Wallet & Cost-Mode Execution Module
$router->get('/api/admin/ops/wallet', [AdminOpsController::class, 'walletSummary']);
$router->get('/api/admin/ops/wallet/summary', [AdminOpsController::class, 'opsWalletSummary']);
$router->get('/api/admin/ops/thegreendome-wallet', [AdminOpsController::class, 'theGreenDomeWallet']);
$router->get('/api/admin/ops/pricing', [AdminOpsController::class, 'pricingCatalog']);
$router->get('/api/admin/ops/verification/services', [AdminOpsController::class, 'verificationServices']);
$router->get('/api/admin/ops/banks/modification', [AdminOpsController::class, 'modificationBanks']);
$router->get('/api/admin/ops/modifications/services', [AdminOpsController::class, 'modificationServices']);
$router->get('/api/admin/ops/modifications/bvn-types', [AdminOpsController::class, 'modificationBvnTypes']);
$router->get('/api/admin/ops/enrolments/services', [AdminOpsController::class, 'enrolmentServices']);
$router->get('/api/admin/ops/additional-services/catalog', [AdminOpsController::class, 'additionalCatalog']);
$router->get('/api/admin/ops/ledger', [AdminOpsController::class, 'ledger']);
$router->get('/api/admin/ops/transactions', [AdminOpsController::class, 'transactions']);
$router->get('/api/admin/ops/funding-requests', [AdminOpsController::class, 'listFundingRequests']);
$router->post('/api/admin/ops/funding-requests', [AdminOpsController::class, 'createFundingRequest']);
$router->post('/api/admin/ops/funding-requests/:id/approve', [AdminOpsController::class, 'approveFundingRequest']);
$router->post('/api/admin/ops/funding-requests/:id/reject', [AdminOpsController::class, 'rejectFundingRequest']);
$router->get('/api/admin/ops/accounting', [AdminOpsController::class, 'accountingReport']);
$router->get('/api/admin/ops/accounting/export', [AdminOpsController::class, 'exportAccountingCsv']);
$router->get('/api/admin/ops/markup-settings', [AdminOpsController::class, 'getMarkupSettings']);
$router->put('/api/admin/ops/markup-settings', [AdminOpsController::class, 'saveMarkupSettings']);
$router->put('/api/admin/ops/markup-settings/services/:serviceKey', [AdminOpsController::class, 'saveServiceMarkup']);
$router->get('/api/admin/ops/daily-report/settings', [AdminOpsController::class, 'getDailyReportSettings']);
$router->put('/api/admin/ops/daily-report/settings', [AdminOpsController::class, 'saveDailyReportSettings']);
$router->get('/api/admin/ops/daily-report/logs', [AdminOpsController::class, 'listDailyReportLogs']);
$router->post('/api/admin/ops/daily-report/send-now', [AdminOpsController::class, 'sendDailyReportNow']);
$router->post('/api/admin/ops/verify', [AdminOpsController::class, 'executeVerification']);
$router->post('/api/admin/ops/additional/submit', [AdminOpsController::class, 'executeAdditional']);
$router->post('/api/admin/ops/additional/batch', [AdminOpsController::class, 'executeBatchTracking']);
$router->post('/api/admin/ops/additional/validation/batch', [AdminOpsController::class, 'executeBatchValidation']);
$router->post('/api/admin/ops/modifications/submit', [AdminOpsController::class, 'executeModification']);
$router->post('/api/admin/ops/enrolments/submit', [AdminOpsController::class, 'executeEnrolment']);

// Customers Management
$router->get('/api/admin/customers', [AdminController::class, 'customers']);
$router->get('/api/admin/customers/:id', [AdminController::class, 'customerDetail']);
$router->put('/api/admin/customers/:id', [AdminController::class, 'updateCustomer']);
$router->post('/api/admin/customers/:id/status', [AdminController::class, 'updateCustomerStatus']);
$router->post('/api/admin/customers/:id/wallet-adjust', [AdminController::class, 'customerWalletAdjust']);
$router->post('/api/admin/customers/:id/kyc', [AdminController::class, 'reviewCustomerKyc']);
$router->post('/api/admin/customers/:id/notify', [AdminController::class, 'notifyCustomer']);
$router->post('/api/admin/customers/adjust-balance', [AdminController::class, 'creditDebitUser']);
$router->post('/api/admin/customers/create', [AdminController::class, 'createCustomer']);
$router->post('/api/admin/customers/:id/role', [AdminController::class, 'assignCustomerRole']);
$router->put('/api/admin/customers/:id/role', [AdminController::class, 'assignCustomerRole']);
$router->post('/api/admin/customers/:id/reset-password', [AdminController::class, 'superAdminResetUserPassword']);
$router->post('/api/admin/customers/:id/reveal-identity', [AdminController::class, 'revealCustomerIdentity']);
$router->post('/api/admin/users/:id/reset-password', [AdminController::class, 'superAdminResetUserPassword']);
$router->delete('/api/admin/customers/:id', [AdminController::class, 'deleteCustomer']);

// Funding Approvals
$router->get('/api/admin/funding-requests', [AdminController::class, 'manualFundingRequests']);
$router->get('/api/admin/manual-funding/queue', [AdminController::class, 'manualFundingRequests']);
$router->get('/api/admin/funding/pending', [AdminController::class, 'manualFundingRequests']);
$router->post('/api/admin/funding/:id/approve', [AdminController::class, 'approveFunding']);
$router->post('/api/admin/funding/:id/reject', [AdminController::class, 'rejectFunding']);
$router->post('/api/admin/funding-requests/:id/action', [AdminController::class, 'approveFunding']);
$router->post('/api/admin/funding-requests/:id/approve', [AdminController::class, 'approveFunding']);
$router->post('/api/admin/funding-requests/:id/reject', [AdminController::class, 'rejectFunding']);

// Reports & Financial Settlements
$router->get('/api/admin/financial-reports', [AdminController::class, 'financialReports']);
$router->get('/api/admin/reports', [AdminController::class, 'detailedReports']);
$router->get('/api/admin/reports/detailed', [AdminController::class, 'detailedReports']);
$router->get('/api/admin/reports/settings', [AdminController::class, 'reportsSettings']);
$router->put('/api/admin/reports/settings', [AdminController::class, 'reportsSettings']);
$router->post('/api/admin/transactions/reverse', [AdminController::class, 'reverseTransaction']);
$router->post('/api/admin/bank-settings', [AdminController::class, 'updateBankSettings']);

// Core Services, Pricing, Wholesale & Providers
$router->get('/api/admin/services', [AdminController::class, 'services']);
$router->post('/api/admin/services/update-price', [AdminController::class, 'updateServicePrice']);
$router->put('/api/admin/services/update-price', [AdminController::class, 'updateServicePrice']);
$router->put('/api/admin/services/pricing', [AdminController::class, 'updatePricing']);
$router->put('/api/admin/services/providers', [AdminController::class, 'updateProviders']);
$router->get('/api/admin/services/verification', [AdminController::class, 'verificationServices']);
$router->put('/api/admin/services/verification/:key', [AdminController::class, 'updateVerificationService']);
$router->post('/api/admin/services/verification/sync-wholesale', [AdminController::class, 'syncWholesalePrices']);
$router->get('/api/admin/service-categories', [AdminController::class, 'listServiceCategories']);
$router->post('/api/admin/service-categories', [AdminController::class, 'saveServiceCategory']);
$router->post('/api/admin/services/catalog', [AdminController::class, 'createCatalogService']);
$router->put('/api/admin/services/catalog/:key', [AdminController::class, 'updateCatalogService']);
$router->delete('/api/admin/services/catalog/:key', [AdminController::class, 'deleteCatalogService']);

// Financial Loss Prevention & Pricing Safeguard Governance
$router->get('/api/admin/pricing/safeguard/overview', [AdminController::class, 'pricingSafeguardOverview']);
$router->post('/api/admin/pricing/safeguard/airtime', [AdminController::class, 'updateAirtimeSafeguardConfig']);
$router->post('/api/admin/pricing/safeguard/exceptions', [AdminController::class, 'approvePricingException']);
$router->post('/api/admin/pricing/safeguard/exceptions/:id/revoke', [AdminController::class, 'revokePricingException']);
$router->post('/api/admin/pricing/safeguard/verify-cost', [AdminController::class, 'verifyServiceCost']);

// Centralized Service Availability & Customer Visibility Governance
$router->get('/api/availability/public', [AdminController::class, 'publicServiceAvailability']);
$router->get('/api/services/availability', [AdminController::class, 'publicServiceAvailability']);
$router->get('/api/admin/availability/overview', [AdminController::class, 'adminAvailabilityOverview']);
$router->post('/api/admin/availability/status', [AdminController::class, 'adminUpdateServiceAvailability']);
$router->post('/api/admin/availability/mark-recovered', [AdminController::class, 'adminMarkServiceRecovered']);
$router->get('/api/admin/availability/events', [AdminController::class, 'adminAvailabilityEvents']);
$router->post('/api/admin/availability/health-check', [AdminController::class, 'adminRunProviderHealthCheck']);
$router->post('/api/admin/availability/ulamadata-sync', [AdminController::class, 'adminSyncUlamadataMonitor']);
$router->get('/api/admin/availability/notifications/overview', [AdminController::class, 'adminAvailabilityNotificationsOverview']);
$router->post('/api/admin/availability/notifications/settings', [AdminController::class, 'adminAvailabilityNotificationsSettings']);
$router->post('/api/admin/availability/notifications/incidents/:id/read', [AdminController::class, 'adminMarkAvailabilityIncidentRead']);
$router->post('/api/admin/availability/notifications/mark-all-read', [AdminController::class, 'adminMarkAllAvailabilityIncidentsRead']);
$router->post('/api/admin/availability/notifications/deliveries/:id/retry', [AdminController::class, 'adminRetryAvailabilityDelivery']);
$router->post('/api/admin/availability/notifications/process-queue', [AdminController::class, 'adminProcessAvailabilityNotificationQueue']);

// Unified Service Routing & Fulfilment Configuration + HAMBAK MANUAL Queue (Phase 3)
$router->get('/api/admin/routing/services', [HambakManualController::class, 'routingServices']);
$router->put('/api/admin/routing/services/:key', [HambakManualController::class, 'updateServiceRouting']);
$router->get('/api/admin/routing/audit-logs', [HambakManualController::class, 'routingAuditLogs']);
$router->get('/api/admin/routing/provider-mappings', [HambakManualController::class, 'providerMappings']);
$router->post('/api/admin/routing/provider-mappings', [HambakManualController::class, 'createProviderMapping']);
$router->put('/api/admin/routing/provider-mappings/:id', [HambakManualController::class, 'updateProviderMapping']);
$router->delete('/api/admin/routing/provider-mappings/:id', [HambakManualController::class, 'deleteProviderMapping']);
$router->get('/api/admin/manual-costs', [HambakManualController::class, 'manualCosts']);
$router->put('/api/admin/manual-costs/:key', [HambakManualController::class, 'updateManualCost']);
$router->get('/api/admin/provider-price-audit', [HambakManualController::class, 'providerPriceAudit']);
$router->post('/api/admin/provider-price-audit/refresh', [HambakManualController::class, 'refreshProviderPriceAudit']);
$router->put('/api/admin/provider-price-audit/options/:id', [HambakManualController::class, 'updateProviderOptionPrice']);
$router->get('/api/admin/routing/intelligence', [HambakManualController::class, 'routingIntelligence']);
$router->post('/api/admin/routing/intelligence/refresh', [HambakManualController::class, 'refreshRoutingIntelligence']);
$router->get('/api/admin/diagnostics/errors', [DiagnosticsController::class, 'errors']);
$router->get('/api/admin/diagnostics/summary', [DiagnosticsController::class, 'summary']);
$router->get('/api/admin/manual-fulfilment/orders', [HambakManualController::class, 'orders']);
$router->get('/api/admin/manual-fulfilment/orders/:domain/:id', [HambakManualController::class, 'orderDetail']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/claim', [HambakManualController::class, 'claimOrder']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/assign', [HambakManualController::class, 'assignOrder']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/accept', [HambakManualController::class, 'acceptOrder']);
$router->get('/api/admin/manual-fulfilment/orders/:domain/:id/notes', [HambakManualController::class, 'listInternalNotes']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/notes', [HambakManualController::class, 'addInternalNote']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/checklist', [HambakManualController::class, 'updateChecklist']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/request-clarification', [HambakManualController::class, 'requestClarification']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/review-clarification', [HambakManualController::class, 'reviewClarification']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/status', [HambakManualController::class, 'updateStatus']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/upload-result', [HambakManualController::class, 'uploadResultDocument']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/verify-result', [HambakManualController::class, 'verifyResult']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/approve-completion', [HambakManualController::class, 'approveCompletion']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/reject', [HambakManualController::class, 'rejectOrder']);
$router->post('/api/admin/manual-fulfilment/orders/:domain/:id/cancel', [HambakManualController::class, 'cancelOrderAdmin']);
$router->get('/api/admin/manual-fulfilment/orders/:domain/:id/history', [HambakManualController::class, 'orderHistory']);

// Admin NIN & BVN Modification Operations (Stage 3 + Phase 4 Manual Review)
$router->get('/api/admin/modifications', [ModificationController::class, 'adminList']);
$router->get('/api/admin/modifications/staff', [ModificationController::class, 'adminStaffList']);
$router->get('/api/admin/modifications/services', [ModificationController::class, 'adminServices']);
$router->put('/api/admin/modifications/services/:key', [ModificationController::class, 'adminUpdateService']);
$router->get('/api/admin/modifications/bvn-types', [ModificationController::class, 'adminBvnTypes']);
$router->post('/api/admin/modifications/bvn-types', [ModificationController::class, 'adminCreateBvnType']);
$router->put('/api/admin/modifications/bvn-types/:id', [ModificationController::class, 'adminUpdateBvnType']);
$router->post('/api/admin/modifications/sync-catalog', [ModificationController::class, 'adminSyncCatalog']);
$router->get('/api/admin/modifications/:id', [ModificationController::class, 'adminDetail']);
$router->post('/api/admin/modifications/:id/poll', [ModificationController::class, 'adminPollStatus']);
$router->post('/api/admin/modifications/:id/retry-result', [ModificationController::class, 'adminRetryResultFetch']);
$router->post('/api/admin/modifications/:id/result-document', [ModificationController::class, 'adminUploadResultDocument']);
$router->post('/api/admin/modifications/:id/update', [ModificationController::class, 'adminUpdateRequest']);
$router->post('/api/admin/modifications/:id/assign', [ModificationController::class, 'adminAssign']);
$router->post('/api/admin/modifications/:id/checklist', [ModificationController::class, 'adminUpdateChecklist']);
$router->post('/api/admin/modifications/:id/review-info', [ModificationController::class, 'adminReviewInfo']);

// Admin Enrolment Centre Operations (Stage 4 + Phase 4 Manual Review)
$router->get('/api/admin/enrolments', [EnrolmentController::class, 'adminList']);
$router->get('/api/admin/enrolments/staff', [EnrolmentController::class, 'adminStaffList']);
$router->get('/api/admin/enrolments/services', [EnrolmentController::class, 'adminServices']);
$router->put('/api/admin/enrolments/services/:key', [EnrolmentController::class, 'adminUpdateService']);
$router->post('/api/admin/enrolments/services/:key/sample', [EnrolmentController::class, 'adminUploadSample']);
$router->delete('/api/admin/enrolments/samples/:id', [EnrolmentController::class, 'adminDeleteSample']);
$router->post('/api/admin/enrolments/sync-catalog', [EnrolmentController::class, 'adminSyncCatalog']);
$router->get('/api/admin/enrolments/:id', [EnrolmentController::class, 'adminDetail']);
$router->post('/api/admin/enrolments/:id/poll', [EnrolmentController::class, 'adminPollStatus']);
$router->post('/api/admin/enrolments/:id/retry-result', [EnrolmentController::class, 'adminRetryResultFetch']);
$router->post('/api/admin/enrolments/:id/result-document', [EnrolmentController::class, 'adminUploadResultDocument']);
$router->post('/api/admin/enrolments/:id/update', [EnrolmentController::class, 'adminUpdateOrder']);
$router->post('/api/admin/enrolments/:id/assign', [EnrolmentController::class, 'adminAssign']);
$router->post('/api/admin/enrolments/:id/checklist', [EnrolmentController::class, 'adminUpdateChecklist']);
$router->post('/api/admin/enrolments/:id/review-info', [EnrolmentController::class, 'adminReviewInfo']);

// Admin Additional & Clearance Services Operations (Phase 4)
$router->get('/api/admin/additional-services', [AdditionalServicesController::class, 'adminList']);
$router->get('/api/admin/additional-services/staff', [AdditionalServicesController::class, 'adminStaffList']);
$router->get('/api/admin/additional-services/services', [AdditionalServicesController::class, 'adminServices']);
$router->put('/api/admin/additional-services/services/:key', [AdditionalServicesController::class, 'adminUpdateService']);
$router->post('/api/admin/additional-services/sync-catalog', [AdditionalServicesController::class, 'adminSyncCatalog']);
$router->get('/api/admin/additional-services/:id', [AdditionalServicesController::class, 'adminDetail']);
$router->post('/api/admin/additional-services/:id/poll', [AdditionalServicesController::class, 'adminPollStatus']);
$router->post('/api/admin/additional-services/:id/retry-result', [AdditionalServicesController::class, 'adminRetryResultFetch']);
$router->post('/api/admin/additional-services/:id/result-document', [AdditionalServicesController::class, 'adminUploadResultDocument']);
$router->post('/api/admin/additional-services/:id/update', [AdditionalServicesController::class, 'adminUpdateRequest']);
$router->post('/api/admin/additional-services/:id/assign', [AdditionalServicesController::class, 'adminAssign']);
$router->post('/api/admin/additional-services/:id/checklist', [AdditionalServicesController::class, 'adminUpdateChecklist']);
$router->post('/api/admin/additional-services/:id/review-info', [AdditionalServicesController::class, 'adminReviewInfo']);

// Store & Academy aliases under /api/admin/services/*
$router->post('/api/admin/services/store', [AdminController::class, 'saveStoreItem']);
$router->put('/api/admin/services/store/:id', [AdminController::class, 'saveStoreItem']);
$router->delete('/api/admin/services/store/:id', [AdminController::class, 'deleteStoreItem']);
$router->post('/api/admin/services/academy', [AcademyController::class, 'saveCourse']);
$router->put('/api/admin/services/academy/:id', [AcademyController::class, 'saveCourse']);
$router->delete('/api/admin/services/academy/:id', [AcademyController::class, 'deleteCourse']);

// Provider Gateways & Logs
$router->get('/api/admin/providers', [AdminController::class, 'providers']);
$router->post('/api/admin/providers', [AdminController::class, 'saveProvider']);
$router->put('/api/admin/providers/:id', [AdminController::class, 'saveProvider']);
$router->post('/api/admin/providers/:id/test', [AdminController::class, 'testProvider']);
$router->get('/api/admin/providers/logs', [AdminController::class, 'providerLogs']);

// Identity Slip Templates
$router->get('/api/admin/slip-templates', [AdminController::class, 'slipTemplates']);
$router->post('/api/admin/slip-templates/upload-specimen', [AdminController::class, 'uploadSlipSpecimen']);
$router->post('/api/admin/slip-templates', [AdminController::class, 'saveSlipTemplate']);
$router->put('/api/admin/slip-templates/:id', [AdminController::class, 'saveSlipTemplate']);
$router->delete('/api/admin/slip-templates/:id', [AdminController::class, 'deleteSlipTemplate']);

// Digital Services (Cable & Discos)
$router->get('/api/admin/digital-services', [AdminController::class, 'digitalServices']);
$router->post('/api/admin/digital-services/sync', [AdminController::class, 'syncDigitalServices']);
$router->post('/api/admin/digital-services/cable-package', [AdminController::class, 'saveCablePackage']);
$router->put('/api/admin/digital-services/cable-package/:id', [AdminController::class, 'saveCablePackage']);
$router->delete('/api/admin/digital-services/cable-package/:id', [AdminController::class, 'deleteCablePackage']);
$router->post('/api/admin/digital-services/disco', [AdminController::class, 'saveElectricityDisco']);
$router->put('/api/admin/digital-services/disco/:id', [AdminController::class, 'saveElectricityDisco']);
$router->delete('/api/admin/digital-services/disco/:id', [AdminController::class, 'deleteElectricityDisco']);

// Admin Telecom Data Plans, Pricing & Orders (Stage 5 Phase 1)
$router->get('/api/admin/telecom/plans', [TelecomController::class, 'adminPlans']);
$router->post('/api/admin/telecom/plans/sync', [TelecomController::class, 'syncPlans']);
$router->post('/api/admin/telecom/plans/bulk-pricing', [TelecomController::class, 'adminBulkPlanPricing']);
$router->put('/api/admin/telecom/plans/:id', [TelecomController::class, 'adminUpdatePlan']);
$router->put('/api/admin/telecom/category-status', [TelecomController::class, 'adminToggleCategory']);
$router->get('/api/admin/telecom/orders', [TelecomController::class, 'adminOrders']);

// Admin Telecom Airtime PINs & Data PINs (Stage 5 Phase 2)
$router->get('/api/admin/telecom/airtime-pins', [TelecomController::class, 'adminAirtimePins']);
$router->post('/api/admin/telecom/airtime-pins/sync', [TelecomController::class, 'adminSyncAirtimePins']);
$router->put('/api/admin/telecom/airtime-pins/:id', [TelecomController::class, 'adminUpdateAirtimePin']);
$router->post('/api/admin/telecom/airtime-pins/bulk-pricing', [TelecomController::class, 'adminBulkAirtimePinPricing']);
$router->get('/api/admin/telecom/data-pins', [TelecomController::class, 'adminDataPins']);
$router->post('/api/admin/telecom/data-pins/sync', [TelecomController::class, 'adminSyncDataPins']);
$router->post('/api/admin/telecom/data-pins', [TelecomController::class, 'adminCreateDataPin']);
$router->put('/api/admin/telecom/data-pins/:id', [TelecomController::class, 'adminUpdateDataPin']);
$router->post('/api/admin/telecom/data-pins/bulk-pricing', [TelecomController::class, 'adminBulkDataPinPricing']);

// Admin Telecom Complete VTU & Utilities Management (Stage 5)
$router->get('/api/admin/telecom/cable-packages', [TelecomController::class, 'adminCablePackages']);
$router->post('/api/admin/telecom/cable-packages/sync', [TelecomController::class, 'adminSyncCablePackages']);
$router->put('/api/admin/telecom/cable-packages/:id', [TelecomController::class, 'adminUpdateCablePackage']);
$router->post('/api/admin/telecom/cable-packages/bulk-pricing', [TelecomController::class, 'adminBulkCablePricing']);
$router->get('/api/admin/telecom/electricity-discos', [TelecomController::class, 'adminElectricityDiscos']);
$router->post('/api/admin/telecom/electricity-discos/sync', [TelecomController::class, 'adminSyncElectricityDiscos']);
$router->put('/api/admin/telecom/electricity-discos/:id', [TelecomController::class, 'adminUpdateElectricityDisco']);
$router->get('/api/admin/telecom/exam-packages', [TelecomController::class, 'adminExamPackages']);
$router->post('/api/admin/telecom/exam-packages/sync', [TelecomController::class, 'adminSyncExamPackages']);
$router->put('/api/admin/telecom/exam-packages/:id', [TelecomController::class, 'adminUpdateExamPackage']);
$router->get('/api/admin/telecom/bulksms/config', [TelecomController::class, 'adminBulkSmsConfig']);
$router->put('/api/admin/telecom/bulksms/config', [TelecomController::class, 'adminUpdateBulkSmsConfig']);
$router->get('/api/admin/telecom/settings', [TelecomController::class, 'adminTelecomSettings']);
$router->put('/api/admin/telecom/settings', [TelecomController::class, 'adminUpdateTelecomSettings']);

// Hardware Store & Settings
$router->get('/api/admin/store', [AdminController::class, 'store']);
$router->get('/api/admin/store/settings', [AdminController::class, 'storeSettings']);
$router->put('/api/admin/store/settings', [AdminController::class, 'updateStoreSettings']);
$router->post('/api/admin/store/item', [AdminController::class, 'saveStoreItem']);
$router->put('/api/admin/store/item/:id', [AdminController::class, 'saveStoreItem']);
$router->delete('/api/admin/store/item/:id', [AdminController::class, 'deleteStoreItem']);

// Agency Academy & Settings (Stage 2 Complete Digital Training Academy)
$router->get('/api/admin/academy', [AcademyController::class, 'adminOverview']);
$router->get('/api/admin/academy/settings', [AcademyController::class, 'getSettings']);
$router->put('/api/admin/academy/settings', [AcademyController::class, 'updateSettings']);
$router->post('/api/admin/academy/course', [AcademyController::class, 'saveCourse']);
$router->put('/api/admin/academy/course/:id', [AcademyController::class, 'saveCourse']);
$router->delete('/api/admin/academy/course/:id', [AcademyController::class, 'deleteCourse']);
$router->get('/api/admin/academy/applications', [AcademyController::class, 'applications']);
$router->get('/api/admin/academy/applications/:id', [AcademyController::class, 'applicationDetail']);
$router->delete('/api/admin/academy/applications/:id', [AcademyController::class, 'deleteApplication']);
$router->post('/api/admin/academy/applications/:id/review', [AcademyController::class, 'reviewApplication']);
$router->get('/api/admin/academy/students', [AcademyController::class, 'students']);
$router->put('/api/admin/academy/students/:id', [AcademyController::class, 'updateStudent']);

// Student Academy LMS Portal (Phase 2)
$router->get('/api/student/academy/workspace', [AcademyLmsController::class, 'studentWorkspace']);
$router->post('/api/student/academy/lessons/:id/progress', [AcademyLmsController::class, 'toggleLessonProgress']);
$router->get('/api/student/academy/lessons/:id/resource', [AcademyLmsController::class, 'downloadLessonResource']);
$router->post('/api/student/academy/practicals/book', [AcademyLmsController::class, 'bookPracticalSlot']);
$router->post('/api/student/academy/practicals/:id/cancel', [AcademyLmsController::class, 'cancelPracticalBooking']);
$router->post('/api/student/academy/assessments/upload', [AcademyLmsController::class, 'uploadSubmissionFile']);
$router->post('/api/student/academy/assessments/:id/submit', [AcademyLmsController::class, 'submitAssessment']);
$router->get('/api/student/academy/submissions/:id/attachment', [AcademyLmsController::class, 'downloadSubmissionAttachment']);
$router->post('/api/student/academy/tuition/pay-wallet', [AcademyLmsController::class, 'payTuitionWithWallet']);
$router->post('/api/student/academy/tuition/pay-paystack/init', [AcademyLmsController::class, 'initiateTuitionPaystack']);
$router->post('/api/student/academy/tuition/pay-paystack/verify', [AcademyLmsController::class, 'verifyTuitionPaystack']);
$router->post('/api/student/academy/tuition/upload-proof', [AcademyLmsController::class, 'uploadTuitionProof']);
$router->post('/api/student/academy/tuition/submit-transfer', [AcademyLmsController::class, 'submitBankTransferTuition']);
$router->get('/api/student/academy/payments/:id/receipt', [AcademyLmsController::class, 'downloadTuitionReceipt']);
$router->get('/api/student/academy/payments/:id/proof', [AcademyLmsController::class, 'downloadPaymentProof']);
$router->get('/api/student/academy/certificates/:id/pdf', [AcademyLmsController::class, 'downloadCertificatePdf']);

// Instructor Academy LMS Portal (Phase 2)
$router->get('/api/instructor/academy/overview', [AcademyLmsController::class, 'instructorOverview']);
$router->put('/api/instructor/academy/profile', [AcademyLmsController::class, 'updateInstructorProfile']);
$router->put('/api/instructor/academy/cohorts/:id', [AcademyLmsController::class, 'updateCohortLink']);
$router->post('/api/instructor/academy/modules', [AcademyLmsController::class, 'saveModule']);
$router->put('/api/instructor/academy/modules/:id', [AcademyLmsController::class, 'saveModule']);
$router->delete('/api/instructor/academy/modules/:id', [AcademyLmsController::class, 'deleteModule']);
$router->post('/api/instructor/academy/lessons/upload', [AcademyLmsController::class, 'uploadLessonMaterial']);
$router->post('/api/instructor/academy/lessons', [AcademyLmsController::class, 'saveLesson']);
$router->put('/api/instructor/academy/lessons/:id', [AcademyLmsController::class, 'saveLesson']);
$router->delete('/api/instructor/academy/lessons/:id', [AcademyLmsController::class, 'deleteLesson']);
$router->post('/api/instructor/academy/timetable', [AcademyLmsController::class, 'saveTimetableSession']);
$router->put('/api/instructor/academy/timetable/:id', [AcademyLmsController::class, 'saveTimetableSession']);
$router->delete('/api/instructor/academy/timetable/:id', [AcademyLmsController::class, 'deleteTimetableSession']);
$router->post('/api/instructor/academy/attendance/mark', [AcademyLmsController::class, 'markAttendanceBatch']);
$router->post('/api/instructor/academy/practicals/:id/verify', [AcademyLmsController::class, 'verifyPracticalBooking']);
$router->post('/api/instructor/academy/assessments', [AcademyLmsController::class, 'saveAssessment']);
$router->put('/api/instructor/academy/assessments/:id', [AcademyLmsController::class, 'saveAssessment']);
$router->delete('/api/instructor/academy/assessments/:id', [AcademyLmsController::class, 'deleteAssessment']);
$router->post('/api/instructor/academy/submissions/:id/grade', [AcademyLmsController::class, 'gradeSubmission']);
$router->post('/api/instructor/academy/announcements', [AcademyLmsController::class, 'postInstructorAnnouncement']);

// Admin Academy LMS Management (Phase 2)
$router->get('/api/admin/academy/lms/overview', [AcademyLmsController::class, 'adminLmsOverview']);
$router->post('/api/admin/academy/lms/instructors', [AcademyLmsController::class, 'adminSaveInstructor']);
$router->put('/api/admin/academy/lms/instructors/:id', [AcademyLmsController::class, 'adminSaveInstructor']);
$router->delete('/api/admin/academy/lms/instructors/:id', [AcademyLmsController::class, 'adminDeleteInstructor']);
$router->post('/api/admin/academy/lms/cohorts', [AcademyLmsController::class, 'adminSaveCohort']);
$router->put('/api/admin/academy/lms/cohorts/:id', [AcademyLmsController::class, 'adminSaveCohort']);
$router->delete('/api/admin/academy/lms/cohorts/:id', [AcademyLmsController::class, 'adminDeleteCohort']);
$router->post('/api/admin/academy/lms/students/:id/assign-cohort', [AcademyLmsController::class, 'adminAssignStudentCohort']);
$router->post('/api/admin/academy/lms/labs', [AcademyLmsController::class, 'adminSaveLab']);
$router->put('/api/admin/academy/lms/labs/:id', [AcademyLmsController::class, 'adminSaveLab']);
$router->delete('/api/admin/academy/lms/labs/:id', [AcademyLmsController::class, 'adminDeleteLab']);
$router->post('/api/admin/academy/lms/workstations', [AcademyLmsController::class, 'adminSaveWorkstation']);
$router->put('/api/admin/academy/lms/workstations/:id', [AcademyLmsController::class, 'adminSaveWorkstation']);
$router->delete('/api/admin/academy/lms/workstations/:id', [AcademyLmsController::class, 'adminDeleteWorkstation']);
$router->post('/api/admin/academy/lms/practicals/:id/verify', [AcademyLmsController::class, 'verifyPracticalBooking']);
$router->put('/api/admin/academy/lms/invoices/:id', [AcademyLmsController::class, 'adminAdjustInvoice']);
$router->post('/api/admin/academy/lms/payments/:id/verify', [AcademyLmsController::class, 'adminVerifyPayment']);
$router->post('/api/admin/academy/lms/payments/manual', [AcademyLmsController::class, 'adminRecordManualPayment']);
$router->get('/api/admin/academy/lms/students/:id/eligibility', [AcademyLmsController::class, 'adminCheckStudentEligibility']);
$router->post('/api/admin/academy/lms/students/:id/issue-certificate', [AcademyLmsController::class, 'adminIssueCertificate']);
$router->post('/api/admin/academy/lms/certificates/:id/status', [AcademyLmsController::class, 'adminToggleCertificateStatus']);
$router->post('/api/admin/academy/lms/announcements', [AcademyLmsController::class, 'adminPostAnnouncement']);
$router->delete('/api/admin/academy/lms/announcements/:id', [AcademyLmsController::class, 'adminDeleteAnnouncement']);
$router->get('/api/admin/academy/lms/reports', [AcademyLmsController::class, 'adminReports']);

// SMTP Server & Email Delivery
$router->get('/api/admin/smtp', [AdminController::class, 'smtpConfig']);
$router->put('/api/admin/smtp', [AdminController::class, 'updateSmtpConfig']);
$router->post('/api/admin/smtp', [AdminController::class, 'updateSmtpConfig']);
$router->post('/api/admin/smtp/test-connection', [AdminController::class, 'testSmtpConnection']);
$router->post('/api/admin/smtp/send-test', [AdminController::class, 'sendTestSmtpEmail']);

// Email Templates
$router->get('/api/admin/email-templates', [AdminController::class, 'emailTemplates']);
$router->put('/api/admin/email-templates/:id', [AdminController::class, 'updateEmailTemplate']);
$router->post('/api/admin/email-templates/:id/test', [AdminController::class, 'testEmailTemplate']);

// SMS Gateway & Templates
$router->get('/api/admin/sms-config', [AdminController::class, 'smsConfig']);
$router->put('/api/admin/sms-config', [AdminController::class, 'updateSmsConfig']);
$router->post('/api/admin/sms-config', [AdminController::class, 'updateSmsConfig']);
$router->put('/api/admin/sms-config/template/:id', [AdminController::class, 'updateSmsTemplate']);
$router->post('/api/admin/sms-config/test', [AdminController::class, 'testSms']);

// Dashboard Modules Configuration
$router->get('/api/admin/dashboard-modules', [AdminController::class, 'dashboardModules']);
$router->put('/api/admin/dashboard-modules/:id', [AdminController::class, 'updateDashboardModule']);
$router->get('/api/admin/dashboard-configs', [AdminController::class, 'dashboardConfigs']);
$router->put('/api/admin/dashboard-configs/:role', [AdminController::class, 'saveDashboardConfigDraft']);
$router->post('/api/admin/dashboard-configs/:role/publish', [AdminController::class, 'publishDashboardConfig']);
$router->post('/api/admin/dashboard-configs/:role/discard-draft', [AdminController::class, 'discardDashboardConfigDraft']);
$router->post('/api/admin/dashboard-configs/:role/reset-default', [AdminController::class, 'resetDashboardConfigDefault']);
$router->get('/api/admin/dashboard-preview', [AdminController::class, 'previewDashboard']);
$router->post('/api/admin/dashboard-preview', [AdminController::class, 'previewDashboard']);

// Staff & Role-Based Access Control
$router->get('/api/admin/roles', [AdminController::class, 'rolesCatalog']);
$router->get('/api/admin/staff', [AdminController::class, 'staff']);
$router->post('/api/admin/staff', [AdminController::class, 'createStaff']);
$router->put('/api/admin/staff/:id', [AdminController::class, 'updateStaff']);
$router->post('/api/admin/staff/:id/reset-password', [AdminController::class, 'superAdminResetUserPassword']);

// Audit Trail & Activity Logs
$router->get('/api/admin/audit-logs', [AdminController::class, 'auditLogs']);
$router->get('/api/admin/audit-logs/export', [AdminController::class, 'exportAuditLogs']);

// Centralized Activity Monitoring (Footprints)
$router->get('/api/admin/footprints', [AdminController::class, 'footprints']);
$router->get('/api/admin/footprints/stats', [AdminController::class, 'footprintStats']);
$router->get('/api/admin/footprints/export', [AdminController::class, 'exportFootprints']);

// Maintenance & Demo Data Cleanup
$router->post('/api/admin/maintenance/clean-demo-data', [AdminController::class, 'cleanDemoData']);

// KYC Compliance & Service Security Rules
$router->get('/api/kyc/admin/submissions', [AdminController::class, 'kycSubmissions']);
$router->get('/api/kyc/admin/submissions/:id', [AdminController::class, 'kycSubmissionDetail']);
$router->post('/api/kyc/admin/submissions/:id/review', [AdminController::class, 'reviewKycSubmission']);
$router->post('/api/kyc/admin/submissions/:id/auto-verify', [AdminController::class, 'autoVerifyKycSubmission']);
$router->get('/api/kyc/admin/provider-config', [AdminController::class, 'getKycProviderConfig']);
$router->put('/api/kyc/admin/provider-config', [AdminController::class, 'updateKycProviderConfig']);
$router->get('/api/kyc/admin/service-rules', [AdminController::class, 'serviceSecurityRules']);
$router->put('/api/kyc/admin/service-rules/:key', [AdminController::class, 'updateServiceSecurityRule']);

// Support & Help Centre Routes
$router->post('/api/support/assistant/message', [SupportController::class, 'assistantMessage']);
$router->post('/api/support/assistant/escalate', [SupportController::class, 'assistantEscalate']);
$router->get('/api/support/tickets', [SupportController::class, 'customerTickets']);
$router->post('/api/support/tickets', [SupportController::class, 'createTicket']);
$router->post('/api/support/upload', [SupportController::class, 'uploadAttachment']);
$router->post('/api/customer/support-ticket', [SupportController::class, 'createTicket']);
$router->get('/api/support/tickets/:id', [SupportController::class, 'getTicketDetails']);
$router->post('/api/support/tickets/:id/reply', [SupportController::class, 'replyTicket']);
$router->get('/api/admin/support/tickets', [SupportController::class, 'adminTickets']);
$router->get('/api/admin/support/tickets/:id', [SupportController::class, 'getTicketDetails']);
$router->post('/api/admin/support/tickets/:id/reply', [SupportController::class, 'replyTicket']);
$router->post('/api/admin/support/tickets/:id/status', [SupportController::class, 'updateStatus']);
$router->put('/api/admin/support/tickets/:id/status', [SupportController::class, 'updateStatus']);
$router->delete('/api/admin/support/tickets/:id', [SupportController::class, 'deleteTicket']);

// Global 22-Category Settings Routes
$router->get('/api/admin/settings', [SettingsController::class, 'getAllSettings']);
$router->post('/api/admin/settings', [SettingsController::class, 'updateSettings']);
$router->put('/api/admin/settings', [SettingsController::class, 'updateSettings']);
$router->get('/api/admin/settings/all', [SettingsController::class, 'getAllSettings']);
$router->post('/api/admin/settings/update', [SettingsController::class, 'updateSettings']);
$router->post('/api/admin/settings/upload-logo', [AdminController::class, 'uploadLogo']);
$router->post('/api/admin/settings/remove-logo', [AdminController::class, 'removeLogo']);

// Notification Administration Routes
$router->get('/api/admin/notifications/overview', [NotificationController::class, 'overview']);
$router->get('/api/admin/notifications/broadcasts', [NotificationController::class, 'listBroadcasts']);
$router->post('/api/admin/notifications/broadcast', [NotificationController::class, 'sendBroadcast']);
$router->get('/api/admin/notifications/push-stats', [NotificationController::class, 'pushStats']);
$router->post('/api/admin/notifications/push-deliveries/:id/retry', [NotificationController::class, 'retryPushDelivery']);
$router->post('/api/admin/announcements/:id/cancel', [NotificationController::class, 'cancelAnnouncement']);
$router->get('/api/admin/announcements', [NotificationController::class, 'listAnnouncements']);
$router->post('/api/admin/announcements', [NotificationController::class, 'saveAnnouncement']);
$router->put('/api/admin/announcements/:id', [NotificationController::class, 'saveAnnouncement']);
$router->post('/api/admin/announcements/:id/retry-emails', [NotificationController::class, 'retryAnnouncementEmails']);
$router->delete('/api/admin/announcements/:id', [NotificationController::class, 'deleteAnnouncement']);

// Referral, Rewards, Cash Withdrawal, PIN Policy, Security & Report #12 Administration
$router->get('/api/admin/referrals/overview', [ReferralController::class, 'adminOverview']);
$router->get('/api/admin/referrals/config', [ReferralController::class, 'adminConfig']);
$router->put('/api/admin/referrals/config', [ReferralController::class, 'adminConfig']);
$router->post('/api/admin/referrals/config', [ReferralController::class, 'adminConfig']);
$router->get('/api/admin/referrals/campaigns', [ReferralController::class, 'adminCampaigns']);
$router->post('/api/admin/referrals/campaigns', [ReferralController::class, 'adminCampaigns']);
$router->put('/api/admin/referrals/campaigns/:id', [ReferralController::class, 'adminCampaigns']);
$router->delete('/api/admin/referrals/campaigns/:id', [ReferralController::class, 'adminCampaigns']);
$router->get('/api/admin/referrals/tiers', [ReferralController::class, 'adminTiers']);
$router->post('/api/admin/referrals/tiers', [ReferralController::class, 'adminTiers']);
$router->put('/api/admin/referrals/tiers/:id', [ReferralController::class, 'adminTiers']);
$router->delete('/api/admin/referrals/tiers/:id', [ReferralController::class, 'adminTiers']);
$router->get('/api/admin/referrals/rewards', [ReferralController::class, 'adminRewards']);
$router->post('/api/admin/referrals/rewards/:id/action', [ReferralController::class, 'adminRewardAction']);
$router->post('/api/admin/referrals/:id/status', [ReferralController::class, 'adminFlagReferral']);
$router->post('/api/admin/referrals/settle', [ReferralController::class, 'adminSettle']);
$router->get('/api/admin/withdrawals', [ReferralController::class, 'adminWithdrawals']);
$router->post('/api/admin/withdrawals/:id/action', [ReferralController::class, 'adminWithdrawalAction']);
$router->get('/api/admin/pin/overview', [ReferralController::class, 'adminPinOverview']);
$router->put('/api/admin/pin/policy', [ReferralController::class, 'adminUpdatePinPolicy']);
$router->post('/api/admin/pin/policy', [ReferralController::class, 'adminUpdatePinPolicy']);
$router->post('/api/admin/pin/users/:id/unlock', [ReferralController::class, 'adminUnlockUserPin']);
$router->post('/api/admin/pin/users/:id/reset', [ReferralController::class, 'adminResetUserPin']);
$router->get('/api/admin/security/overview', [ReferralController::class, 'adminSecurityOverview']);
$router->post('/api/admin/security/sessions/:id/revoke', [ReferralController::class, 'adminRevokeSession']);
$router->put('/api/admin/security/mfa-policy', [ReferralController::class, 'adminUpdateMfaPolicy']);
$router->post('/api/admin/security/mfa-policy', [ReferralController::class, 'adminUpdateMfaPolicy']);
$router->get('/api/admin/reports/referral-growth', [ReferralController::class, 'adminGrowthReport']);

// Integrated Business Management & Accounting (11 Modules)
$router->get('/api/admin/accounting/overview', [AccountingController::class, 'overview']);
$router->post('/api/admin/accounting/sync', [AccountingController::class, 'syncWebsite']);
$router->get('/api/admin/accounting/website-transactions', [AccountingController::class, 'websiteTransactions']);
$router->get('/api/admin/accounting/wallet-liabilities', [AccountingController::class, 'walletLiabilities']);
$router->get('/api/admin/accounting/expenses-income', [AccountingController::class, 'listExpensesIncome']);
$router->post('/api/admin/accounting/expenses-income', [AccountingController::class, 'createExpenseOrIncome']);
$router->post('/api/admin/accounting/expenses-income/:id/void', [AccountingController::class, 'voidExpenseOrIncome']);
$router->get('/api/admin/accounting/physical-sales', [AccountingController::class, 'listPhysicalSales']);
$router->post('/api/admin/accounting/physical-sales', [AccountingController::class, 'createPhysicalSale']);
$router->post('/api/admin/accounting/physical-sales/:id/void', [AccountingController::class, 'voidPhysicalSale']);
$router->get('/api/admin/accounting/inventory', [AccountingController::class, 'inventoryOverview']);
$router->post('/api/admin/accounting/inventory/items', [AccountingController::class, 'saveInventoryItem']);
$router->put('/api/admin/accounting/inventory/items/:id', [AccountingController::class, 'saveInventoryItem']);
$router->post('/api/admin/accounting/inventory/movements', [AccountingController::class, 'recordInventoryMovement']);
$router->get('/api/admin/accounting/reconciliations', [AccountingController::class, 'listReconciliations']);
$router->get('/api/admin/accounting/reconciliations/preview', [AccountingController::class, 'previewReconciliation']);
$router->get('/api/admin/accounting/reconciliation-diagnostics', [AccountingController::class, 'reconciliationDiagnostics']);
$router->get('/api/admin/accounting/reconciliation/full', [AccountingController::class, 'fullReconciliation']);
$router->get('/api/admin/accounting/reconciliation/validate', [AccountingController::class, 'validateIntegrity']);
$router->get('/api/admin/accounting/adjustments', [AccountingController::class, 'listAdjustments']);
$router->get('/api/admin/accounting/adjustments/:id/logs', [AccountingController::class, 'adjustmentAuditLogs']);
$router->post('/api/admin/accounting/adjustments', [AccountingController::class, 'createAdjustment']);
$router->post('/api/admin/accounting/adjustments/:id/approve', [AccountingController::class, 'approveAdjustment']);
$router->post('/api/admin/accounting/adjustments/:id/reject', [AccountingController::class, 'rejectAdjustment']);
$router->post('/api/admin/accounting/adjustments/:id/void', [AccountingController::class, 'voidAdjustment']);
$router->post('/api/admin/accounting/reconciliations', [AccountingController::class, 'submitReconciliation']);
$router->post('/api/admin/accounting/reconciliations/:id/approve', [AccountingController::class, 'approveReconciliation']);
$router->get('/api/admin/accounting/ledger', [AccountingController::class, 'ledger']);
$router->get('/api/admin/accounting/ledger/export', [AccountingController::class, 'exportLedgerCsv']);
$router->post('/api/admin/accounting/ledger/:id/reverse', [AccountingController::class, 'reverseLedgerEntry']);
$router->get('/api/admin/accounting/analytics', [AccountingController::class, 'analytics']);
$router->get('/api/admin/accounting/daily-report/preview', [AccountingController::class, 'previewDailyReport']);
$router->post('/api/admin/accounting/daily-report/send', [AccountingController::class, 'sendDailyReportNow']);
$router->get('/api/admin/accounting/daily-report/logs', [AccountingController::class, 'reportLogs']);
$router->get('/api/admin/accounting/config', [AccountingController::class, 'getConfig']);
$router->put('/api/admin/accounting/config', [AccountingController::class, 'updateConfig']);
$router->post('/api/admin/accounting/config', [AccountingController::class, 'updateConfig']);
$router->put('/api/admin/accounting/accounts/:code', [AccountingController::class, 'updateAccount']);
$router->get('/api/admin/accounting/bi/executive', [AccountingController::class, 'biExecutive']);
$router->get('/api/admin/accounting/bi/services', [AccountingController::class, 'biServices']);
$router->get('/api/admin/accounting/bi/services/:domain/transactions', [AccountingController::class, 'biServiceTransactions']);
$router->get('/api/admin/accounting/bi/providers', [AccountingController::class, 'biProviders']);
$router->get('/api/admin/accounting/bi/alerts', [AccountingController::class, 'biListAlerts']);
$router->post('/api/admin/accounting/bi/alerts/scan', [AccountingController::class, 'biRunAlertScan']);
$router->post('/api/admin/accounting/bi/alerts/:id/update', [AccountingController::class, 'biUpdateAlert']);
$router->get('/api/admin/accounting/bi/reports/:period', [AccountingController::class, 'biPeriodicReport']);
$router->post('/api/admin/accounting/bi/reports/:period/send', [AccountingController::class, 'biSendPeriodicReport']);
$router->get('/api/admin/accounting/bi/export', [AccountingController::class, 'biExport']);


// -----------------------------------------------------------------------------
// 9. PRINTING & DOCUMENT SERVICES MODULE (PHASE 2)
// -----------------------------------------------------------------------------
// Customer Printing Routes
$router->get('/api/printing/catalog', [PrintingController::class, 'catalog']);
$router->post('/api/printing/estimate', [PrintingController::class, 'estimate']);
$router->post('/api/printing/upload', [PrintingController::class, 'uploadFile']);
$router->get('/api/printing/files/:id', [PrintingController::class, 'getFile']);
$router->get('/api/printing/orders', [PrintingController::class, 'orders']);
$router->post('/api/printing/orders', [PrintingController::class, 'createOrder']);
$router->get('/api/printing/orders/:id', [PrintingController::class, 'orderDetail']);
$router->post('/api/printing/orders/:id/quote-response', [PrintingController::class, 'respondQuote']);
$router->post('/api/printing/orders/:id/pay', [PrintingController::class, 'payOrder']);
$router->post('/api/printing/orders/:id/pay/verify', [PrintingController::class, 'verifyPayment']);
$router->post('/api/printing/orders/:id/cancel', [PrintingController::class, 'cancelOrder']);
$router->post('/api/printing/orders/:id/messages', [PrintingController::class, 'sendMessage']);

// Admin & Staff Printing Management Routes
$router->get('/api/admin/printing/metrics', [PrintingController::class, 'adminMetrics']);
$router->get('/api/admin/printing/orders', [PrintingController::class, 'adminOrders']);
$router->get('/api/admin/printing/orders/:id', [PrintingController::class, 'adminOrderDetail']);
$router->post('/api/admin/printing/orders/:id/quote', [PrintingController::class, 'adminSendQuote']);
$router->post('/api/admin/printing/orders/:id/status', [PrintingController::class, 'adminUpdateStatus']);
$router->post('/api/admin/printing/orders/:id/assign', [PrintingController::class, 'adminAssignStaff']);
$router->post('/api/admin/printing/orders/:id/confirm-dispatch', [PrintingController::class, 'adminConfirmDispatch']);
$router->post('/api/admin/printing/orders/:id/payments', [PrintingController::class, 'adminRecordPayment']);
$router->post('/api/admin/printing/orders/:id/messages', [PrintingController::class, 'adminSendMessage']);
$router->get('/api/admin/printing/payments', [PrintingController::class, 'adminListPayments']);
$router->post('/api/admin/printing/payments/:pid/review', [PrintingController::class, 'adminReviewPayment']);
$router->get('/api/admin/printing/reports', [PrintingController::class, 'adminReports']);
$router->get('/api/admin/printing/staff-list', [PrintingController::class, 'adminStaffList']);
$router->get('/api/admin/printing/categories', [PrintingController::class, 'adminCategories']);
$router->post('/api/admin/printing/categories', [PrintingController::class, 'adminSaveCategory']);
$router->put('/api/admin/printing/categories/:id', [PrintingController::class, 'adminSaveCategory']);
$router->get('/api/admin/printing/delivery-zones', [PrintingController::class, 'adminDeliveryZones']);
$router->post('/api/admin/printing/delivery-zones', [PrintingController::class, 'adminSaveDeliveryZone']);
$router->put('/api/admin/printing/delivery-zones/:id', [PrintingController::class, 'adminSaveDeliveryZone']);
$router->get('/api/admin/printing/settings', [PrintingController::class, 'adminSettings']);
$router->put('/api/admin/printing/settings', [PrintingController::class, 'adminSettings']);

// -----------------------------------------------------------------------------
// 10. NECO NCEE REGISTRATION MODULE (PHASE 1, 2 & 3 — INDIVIDUAL & SCHOOL BULK)
// -----------------------------------------------------------------------------
// Customer / School Configuration, Individual Applications, Passports & Bulk Batches
$router->get('/api/neco/config', [NecoNceeController::class, 'config']);
$router->get('/api/neco/sessions', [NecoNceeController::class, 'sessions']);
$router->get('/api/neco/template', [NecoNceeController::class, 'downloadTemplate']);
$router->post('/api/neco/passport/upload', [NecoNceeController::class, 'uploadPassport']);
$router->post('/api/neco/upload-passport', [NecoNceeController::class, 'uploadPassport']);
$router->get('/api/neco/passport/:id', [NecoNceeController::class, 'streamPassport']);
$router->post('/api/neco/applications/individual', [NecoNceeController::class, 'createIndividualApplication']);
$router->get('/api/neco/applications', [NecoNceeController::class, 'listIndividualApplications']);
$router->get('/api/neco/applications/:id/document', [NecoNceeController::class, 'streamCandidateDocument']);
$router->get('/api/neco/applications/:id/quote', [NecoNceeController::class, 'quoteIndividualApplication']);
$router->post('/api/neco/applications/:id/pay', [NecoNceeController::class, 'payIndividualApplication']);
$router->post('/api/neco/applications/:id/cancel', [NecoNceeController::class, 'cancelIndividualApplication']);
$router->get('/api/neco/applications/:id', [NecoNceeController::class, 'getApplication']);
$router->put('/api/neco/applications/:id', [NecoNceeController::class, 'updateIndividualApplication']);
$router->post('/api/neco/applications/:id/submit', [NecoNceeController::class, 'submitIndividualApplication']);
$router->get('/api/neco/candidates/:id/document', [NecoNceeController::class, 'streamCandidateDocument']);
$router->get('/api/neco/payments', [NecoNceeController::class, 'listPayments']);
$router->get('/api/neco/payments/:reference', [NecoNceeController::class, 'getPaymentReceipt']);
$router->get('/api/neco/school-profile', [NecoNceeController::class, 'getSchoolProfile']);
$router->post('/api/neco/school-profile', [NecoNceeController::class, 'saveSchoolProfile']);
$router->put('/api/neco/school-profile', [NecoNceeController::class, 'saveSchoolProfile']);
$router->post('/api/neco/batches', [NecoNceeController::class, 'createBatch']);
$router->get('/api/neco/batches', [NecoNceeController::class, 'listBatches']);
$router->post('/api/neco/batches/:id/checkout-quote', [NecoNceeController::class, 'quoteBatchCheckout']);
$router->post('/api/neco/batches/:id/pay', [NecoNceeController::class, 'payBatchCheckout']);
$router->post('/api/neco/batches/:id/cancel', [NecoNceeController::class, 'cancelBatchCheckout']);
$router->get('/api/neco/batches/:id', [NecoNceeController::class, 'getBatch']);
$router->put('/api/neco/batches/:id', [NecoNceeController::class, 'updateBatch']);
$router->delete('/api/neco/batches/:id', [NecoNceeController::class, 'deleteBatch']);
$router->post('/api/neco/batches/:id/candidates', [NecoNceeController::class, 'addBatchCandidates']);
$router->get('/api/neco/batches/:id/candidates', [NecoNceeController::class, 'listBatchCandidates']);
$router->put('/api/neco/batches/:id/candidates/:candidateId', [NecoNceeController::class, 'updateBatchCandidate']);
$router->delete('/api/neco/batches/:id/candidates/:candidateId', [NecoNceeController::class, 'deleteBatchCandidate']);
$router->post('/api/neco/batches/:id/import-excel', [NecoNceeController::class, 'importBatchExcel']);
$router->post('/api/neco/batches/:id/passports/upload', [NecoNceeController::class, 'uploadBatchPassports']);
$router->get('/api/neco/batches/:id/passports/unmatched', [NecoNceeController::class, 'listBatchUnmatchedPassports']);
$router->post('/api/neco/batches/:id/passports/assign', [NecoNceeController::class, 'assignBatchPassport']);
$router->get('/api/neco/batches/:id/report', [NecoNceeController::class, 'getBatchReport']);
$router->get('/api/neco/batches/:id/photocards-zip', [NecoNceeController::class, 'downloadBatchPhotocardsZip']);
$router->get('/api/neco/candidates/:id/photocard', [NecoNceeController::class, 'streamCandidateDocument']);
$router->post('/api/neco/photocards/download-zip', [NecoNceeController::class, 'downloadMultiPhotocardsZip']);
$router->get('/api/neco/tracking/overview', [NecoNceeController::class, 'getTrackingOverview']);
$router->get('/api/neco/notifications', [NecoNceeController::class, 'listNecoNotifications']);

// Admin NECO NCEE Session, Unity College & Exam Centre Configuration
$router->get('/api/admin/neco/sessions', [NecoNceeController::class, 'adminListSessions']);
$router->post('/api/admin/neco/sessions', [NecoNceeController::class, 'adminSaveSession']);
$router->put('/api/admin/neco/sessions/:id', [NecoNceeController::class, 'adminSaveSession']);
$router->get('/api/admin/neco/unity-colleges', [NecoNceeController::class, 'adminListUnityColleges']);
$router->post('/api/admin/neco/unity-colleges', [NecoNceeController::class, 'adminSaveUnityCollege']);
$router->get('/api/admin/neco/exam-centres', [NecoNceeController::class, 'adminListExamCentres']);
$router->post('/api/admin/neco/exam-centres', [NecoNceeController::class, 'adminSaveExamCentre']);

// Admin NECO NCEE Manual Processing & Fulfilment (Phase 5)
$router->get('/api/admin/neco/queue', [NecoNceeController::class, 'adminListQueue']);
$router->get('/api/admin/neco/batches/:id/export-sheet', [NecoNceeController::class, 'adminExportBatchSheet']);
$router->get('/api/admin/neco/batches/:id/passports-zip', [NecoNceeController::class, 'adminDownloadPassportsZip']);
$router->post('/api/admin/neco/batches/:id/quota-reference', [NecoNceeController::class, 'adminSaveQuotaReference']);
$router->post('/api/admin/neco/batches/:id/approve-completion', [NecoNceeController::class, 'adminApproveCompletion']);
$router->post('/api/admin/neco/batches/:id/reject', [NecoNceeController::class, 'adminRejectBatch']);
$router->get('/api/admin/neco/batches/:id', [NecoNceeController::class, 'adminGetBatchDetail']);
$router->post('/api/admin/neco/candidates/:id/status', [NecoNceeController::class, 'adminUpdateCandidateStatus']);
$router->post('/api/admin/neco/candidates/:id/upload-photocard', [NecoNceeController::class, 'adminUploadCandidatePhotocard']);
$router->get('/api/admin/neco/candidates/:id/photocard', [NecoNceeController::class, 'adminStreamCandidatePhotocard']);
$router->post('/api/admin/neco/candidates/:id/verify-photocard', [NecoNceeController::class, 'adminVerifyCandidatePhotocard']);

// -----------------------------------------------------------------------------
// 11. HACOS EXECUTIVE OPERATING SYSTEM — PHASE C FOUNDATION ROUTES
// -----------------------------------------------------------------------------
$router->get('/api/v1/hacos/access-context', [HacosController::class, 'accessContext']);
$router->get('/api/v1/hacos/overview', [HacosController::class, 'overview']);
$router->get('/api/v1/hacos/organization', [HacosController::class, 'organization']);
$router->get('/api/v1/hacos/departments/:code', [HacosController::class, 'departmentDetail']);
$router->put('/api/v1/hacos/departments/:code', [HacosController::class, 'updateDepartment']);
$router->post('/api/v1/hacos/organization/scopes', [HacosController::class, 'assignScope']);
$router->delete('/api/v1/hacos/organization/scopes/:id', [HacosController::class, 'revokeScope']);
$router->get('/api/v1/hacos/settings', [HacosController::class, 'settings']);
$router->put('/api/v1/hacos/settings/flags', [HacosController::class, 'updateFlags']);
$router->get('/api/v1/hacos/audit', [HacosController::class, 'audit']);

// HACOS Phase D — Identity, CEO Governance, Role & Permission Control, Session Security
$router->get('/api/v1/hacos/identity/directory', [HacosIdentityController::class, 'directory']);
$router->get('/api/v1/hacos/identity/users/:id', [HacosIdentityController::class, 'inspectUser']);
$router->post('/api/v1/hacos/identity/ceo/appoint', [HacosIdentityController::class, 'appointCeo']);
$router->delete('/api/v1/hacos/identity/ceo/:id', [HacosIdentityController::class, 'revokeCeo']);
$router->post('/api/v1/hacos/identity/roles', [HacosIdentityController::class, 'assignRole']);
$router->delete('/api/v1/hacos/identity/roles/:id', [HacosIdentityController::class, 'revokeRole']);
$router->post('/api/v1/hacos/identity/permissions', [HacosIdentityController::class, 'setPermissionOverride']);
$router->delete('/api/v1/hacos/identity/permissions/:id', [HacosIdentityController::class, 'revokePermissionOverride']);
$router->post('/api/v1/hacos/identity/ai-identities', [HacosIdentityController::class, 'registerAiIdentity']);
$router->get('/api/v1/hacos/identity/sessions', [HacosIdentityController::class, 'sessions']);
$router->delete('/api/v1/hacos/identity/sessions/:id', [HacosIdentityController::class, 'revokeSession']);
$router->post('/api/v1/hacos/identity/users/:id/revoke-sessions', [HacosIdentityController::class, 'revokeUserSessions']);
$router->put('/api/v1/hacos/identity/session-policy', [HacosIdentityController::class, 'updateSessionPolicy']);
$router->get('/api/v1/hacos/identity/history', [HacosIdentityController::class, 'history']);

// HACOS Phase AC-3 — CEO-Controlled Credential Access, Temporary Grants & MR CRIS Authority
$router->get('/api/v1/hacos/identity/credentials/overview', [HacosCredentialAccessController::class, 'overview']);
$router->get('/api/v1/hacos/identity/credentials/references', [HacosCredentialAccessController::class, 'references']);
$router->post('/api/v1/hacos/identity/credentials/requests', [HacosCredentialAccessController::class, 'createRequest']);
$router->post('/api/v1/hacos/identity/credentials/requests/:id/decide', [HacosCredentialAccessController::class, 'decideRequest']);
$router->post('/api/v1/hacos/identity/credentials/grants', [HacosCredentialAccessController::class, 'assignGrant']);
$router->post('/api/v1/hacos/identity/credentials/grants/:id/revoke', [HacosCredentialAccessController::class, 'revokeGrant']);
$router->post('/api/v1/hacos/identity/credentials/execute', [HacosCredentialAccessController::class, 'execute']);
$router->get('/api/v1/hacos/identity/credentials/history', [HacosCredentialAccessController::class, 'history']);

// HACOS Phase E — Organisation, Positions, Human Employees, Transfers & Org Chart
$router->post('/api/v1/hacos/org/departments', [HacosOrgController::class, 'createDepartment']);
$router->put('/api/v1/hacos/org/departments/:code', [HacosOrgController::class, 'updateDepartmentFull']);
$router->get('/api/v1/hacos/org/positions', [HacosOrgController::class, 'listPositions']);
$router->post('/api/v1/hacos/org/positions', [HacosOrgController::class, 'savePosition']);
$router->put('/api/v1/hacos/org/positions/:id', [HacosOrgController::class, 'savePosition']);
$router->get('/api/v1/hacos/org/human-employees', [HacosOrgController::class, 'listHumanEmployees']);
$router->post('/api/v1/hacos/org/human-employees', [HacosOrgController::class, 'saveHumanEmployee']);
$router->put('/api/v1/hacos/org/human-employees/:id', [HacosOrgController::class, 'saveHumanEmployee']);
$router->patch('/api/v1/hacos/org/human-employees/:id/status', [HacosOrgController::class, 'updateHumanEmployeeStatus']);
$router->post('/api/v1/hacos/org/human-employees/:id/status', [HacosOrgController::class, 'updateHumanEmployeeStatus']);
$router->post('/api/v1/hacos/org/transfers', [HacosOrgController::class, 'transferEmployee']);
$router->get('/api/v1/hacos/org/chart', [HacosOrgController::class, 'orgChart']);
$router->get('/api/v1/hacos/workforce/status', [HacosOrgController::class, 'workforceStatus']);
$router->post('/api/v1/hacos/workforce/provision', [HacosOrgController::class, 'provisionWorkforce']);

// HACOS Phase E — AI Employees, Providers, Models, Model Policies & Tool Registry
$router->get('/api/v1/hacos/ai-employees', [HacosAiController::class, 'listAiEmployees']);
$router->post('/api/v1/hacos/ai-employees', [HacosAiController::class, 'saveAiEmployee']);
$router->get('/api/v1/hacos/ai-employees/:id', [HacosAiController::class, 'getAiEmployeeDetail']);
$router->put('/api/v1/hacos/ai-employees/:id', [HacosAiController::class, 'saveAiEmployee']);
$router->patch('/api/v1/hacos/ai-employees/:id/status', [HacosAiController::class, 'transitionAiEmployeeStatus']);
$router->post('/api/v1/hacos/ai-employees/:id/status', [HacosAiController::class, 'transitionAiEmployeeStatus']);
$router->post('/api/v1/hacos/ai-employees/:id/permissions', [HacosAiController::class, 'setAiPermission']);
$router->post('/api/v1/hacos/ai-employees/:id/run', [HacosAiController::class, 'runControlledTask']);
$router->get('/api/v1/hacos/ai-employees/:id/tools', [HacosAiController::class, 'listEmployeeTools']);
$router->post('/api/v1/hacos/ai-employees/:id/tools', [HacosAiController::class, 'assignEmployeeTool']);
$router->get('/api/v1/hacos/ai-task-runs', [HacosAiController::class, 'listTaskRuns']);

$router->get('/api/v1/hacos/providers', [HacosAiController::class, 'listProviders']);
$router->post('/api/v1/hacos/providers', [HacosAiController::class, 'saveProvider']);
$router->put('/api/v1/hacos/providers/:id', [HacosAiController::class, 'saveProvider']);
$router->post('/api/v1/hacos/providers/:id/health-test', [HacosAiController::class, 'testProviderHealth']);
$router->post('/api/v1/hacos/providers/:id/sync-models', [HacosAiController::class, 'syncProviderModels']);
$router->get('/api/v1/hacos/models', [HacosAiController::class, 'listModels']);
$router->get('/api/v1/hacos/models/:id', [HacosAiController::class, 'getModelDetail']);
$router->post('/api/v1/hacos/models', [HacosAiController::class, 'saveModel']);
$router->put('/api/v1/hacos/models/:id', [HacosAiController::class, 'saveModel']);
$router->post('/api/v1/hacos/models/:id/health-test', [HacosAiController::class, 'testModelHealth']);
$router->post('/api/v1/hacos/models/:id/verify-capabilities', [HacosAiController::class, 'verifyModelCapabilities']);
$router->get('/api/v1/hacos/routing-rules', [HacosAiController::class, 'listRoutingRules']);
$router->post('/api/v1/hacos/routing-rules', [HacosAiController::class, 'saveRoutingRule']);
$router->put('/api/v1/hacos/routing-rules/:id', [HacosAiController::class, 'saveRoutingRule']);
$router->delete('/api/v1/hacos/routing-rules/:id', [HacosAiController::class, 'deleteRoutingRule']);
$router->post('/api/v1/hacos/routing/simulate', [HacosAiController::class, 'simulateRouting']);
$router->get('/api/v1/hacos/model-policies', [HacosAiController::class, 'listModelPolicies']);
$router->post('/api/v1/hacos/model-policies', [HacosAiController::class, 'saveModelPolicy']);
$router->get('/api/v1/hacos/gateway/adapters', [HacosAiController::class, 'listGatewayAdapters']);
$router->get('/api/v1/hacos/gateway/jobs', [HacosAiController::class, 'listGatewayJobs']);
$router->post('/api/v1/hacos/gateway/execute', [HacosAiController::class, 'executeGateway']);
$router->post('/api/v1/hacos/gateway/poll', [HacosAiController::class, 'pollGatewayTask']);

$router->get('/api/v1/hacos/tools', [HacosAiController::class, 'listTools']);
$router->post('/api/v1/hacos/tools', [HacosAiController::class, 'saveTool']);
$router->put('/api/v1/hacos/tools/:id', [HacosAiController::class, 'saveTool']);
$router->get('/api/v1/hacos/tool-logs', [HacosAiController::class, 'listToolLogs']);

// HACOS Phase E — Human/CEO Approvals, AI Budgets, Usage Logs & Performance Analytics
$router->get('/api/v1/hacos/approvals', [HacosGovernanceController::class, 'listApprovals']);
$router->post('/api/v1/hacos/approvals', [HacosGovernanceController::class, 'createApproval']);
$router->post('/api/v1/hacos/approvals/interpret-decision', [HacosGovernanceController::class, 'interpretApprovalDecision']);
$router->post('/api/v1/hacos/approvals/:id/decide', [HacosGovernanceController::class, 'decideApproval']);
$router->post('/api/v1/hacos/approvals/:id/clarify', [HacosGovernanceController::class, 'clarifyApproval']);
$router->post('/api/v1/hacos/approvals/:id/respond-clarification', [HacosGovernanceController::class, 'respondApprovalClarification']);
$router->post('/api/v1/hacos/approvals/:id/cancel', [HacosGovernanceController::class, 'cancelApproval']);
$router->post('/api/v1/hacos/approvals/:id/execute', [HacosGovernanceController::class, 'executeApproval']);
$router->get('/api/v1/hacos/approvals/:id/history', [HacosGovernanceController::class, 'approvalHistory']);

$router->get('/api/v1/hacos/budgets', [HacosGovernanceController::class, 'listBudgets']);
$router->post('/api/v1/hacos/budgets', [HacosGovernanceController::class, 'saveBudget']);
$router->put('/api/v1/hacos/budgets/:id', [HacosGovernanceController::class, 'saveBudget']);
$router->post('/api/v1/hacos/budgets/:id/request-increase', [HacosGovernanceController::class, 'requestBudgetIncrease']);
$router->get('/api/v1/hacos/budgets/alerts', [HacosGovernanceController::class, 'listBudgetAlerts']);
$router->post('/api/v1/hacos/budgets/alerts/:id/ack', [HacosGovernanceController::class, 'acknowledgeBudgetAlert']);
$router->get('/api/v1/hacos/usage-logs', [HacosGovernanceController::class, 'listUsageLogs']);
$router->post('/api/v1/hacos/usage-logs/:id/reconcile', [HacosGovernanceController::class, 'reconcileUsageCost']);
$router->get('/api/v1/hacos/performance', [HacosGovernanceController::class, 'performanceMetrics']);

// HACOS Phase O Developer Workforce — Software Development Department, Codebase Intelligence, PRs, Reviews, Test Runs & Release Gates
$router->get('/api/v1/hacos/developer/overview', [HacosDeveloperController::class, 'overview']);
$router->get('/api/v1/hacos/developer/source-search', [HacosDeveloperController::class, 'sourceSearch']);
$router->get('/api/v1/hacos/developer/intelligence', [HacosDeveloperController::class, 'intelligence']);
$router->post('/api/v1/hacos/developer/intelligence/query', [HacosDeveloperController::class, 'queryIntelligence']);
$router->get('/api/v1/hacos/developer/roles', [HacosDeveloperController::class, 'listRoles']);
$router->put('/api/v1/hacos/developer/roles/:code', [HacosDeveloperController::class, 'updateRole']);
$router->patch('/api/v1/hacos/developer/roles/:code', [HacosDeveloperController::class, 'updateRole']);
$router->get('/api/v1/hacos/developer/repositories', [HacosDeveloperController::class, 'listRepositories']);
$router->post('/api/v1/hacos/developer/repositories', [HacosDeveloperController::class, 'saveRepository']);
$router->post('/api/v1/hacos/developer/tasks', [HacosDeveloperController::class, 'createTask']);
$router->post('/api/v1/hacos/developer/tasks/:id/step', [HacosDeveloperController::class, 'advanceTaskStep']);
$router->get('/api/v1/hacos/developer/change-requests', [HacosDeveloperController::class, 'listChangeRequests']);
$router->post('/api/v1/hacos/developer/change-requests', [HacosDeveloperController::class, 'createChangeRequest']);
$router->post('/api/v1/hacos/developer/change-requests/:id/transition', [HacosDeveloperController::class, 'transitionChangeRequest']);
$router->post('/api/v1/hacos/developer/change-requests/:id/review', [HacosDeveloperController::class, 'submitChangeReview']);
$router->post('/api/v1/hacos/developer/change-requests/:id/request-release', [HacosDeveloperController::class, 'requestReleaseApproval']);
$router->get('/api/v1/hacos/developer/test-runs', [HacosDeveloperController::class, 'listTestRuns']);
$router->post('/api/v1/hacos/developer/test-runs', [HacosDeveloperController::class, 'recordTestRun']);
$router->post('/api/v1/hacos/developer/escalations', [HacosDeveloperController::class, 'createEscalation']);
$router->put('/api/v1/hacos/developer/escalations/:id', [HacosDeveloperController::class, 'updateEscalation']);
$router->post('/api/v1/hacos/developer/audit/run', [HacosDeveloperController::class, 'runAudit']);

// HACOS Phase F/G — Commercial AI Administration, Provider Cost Snapshots, Staff Assignments & Customer API Governance
$router->get('/api/v1/hacos/commercial/overview', [HacosCommercialController::class, 'overview']);
$router->put('/api/v1/hacos/commercial/authorizations', [HacosCommercialController::class, 'updateAuthorizations']);
$router->post('/api/v1/hacos/commercial/providers/:id/sync-catalogue', [HacosCommercialController::class, 'syncProviderCatalogue']);
$router->post('/api/v1/hacos/commercial/providers/:id/discover-models', [HacosCommercialController::class, 'discoverProviderModels']);
$router->get('/api/v1/hacos/commercial/models/:id/cost-snapshots', [HacosCommercialController::class, 'listModelCostSnapshots']);
$router->post('/api/v1/hacos/commercial/models/:id/cost-snapshots', [HacosCommercialController::class, 'recordCostSnapshot']);
$router->post('/api/v1/hacos/commercial/staff-assignments', [HacosCommercialController::class, 'saveStaffAssignment']);
$router->put('/api/v1/hacos/commercial/staff-assignments/:id', [HacosCommercialController::class, 'saveStaffAssignment']);
$router->post('/api/v1/hacos/commercial/services', [HacosCommercialController::class, 'saveService']);
$router->put('/api/v1/hacos/commercial/services/:id', [HacosCommercialController::class, 'saveService']);
$router->post('/api/v1/hacos/commercial/customer-overrides', [HacosCommercialController::class, 'saveCustomerOverride']);
$router->post('/api/v1/hacos/commercial/api-accounts', [HacosCommercialController::class, 'saveApiAccount']);
$router->put('/api/v1/hacos/commercial/api-accounts/:id', [HacosCommercialController::class, 'saveApiAccount']);
$router->post('/api/v1/hacos/commercial/api-accounts/:id/keys', [HacosCommercialController::class, 'issueApiKey']);
$router->delete('/api/v1/hacos/commercial/api-keys/:id', [HacosCommercialController::class, 'revokeApiKey']);
$router->post('/api/v1/hacos/commercial/usage/execute', [HacosCommercialController::class, 'executeUsage']);

// HACOS Phase H — Corporate Knowledge Repository & Read-Only Customer Approved Portal
$router->get('/api/v1/hacos/knowledge/overview', [HacosKnowledgeController::class, 'overview']);
$router->get('/api/v1/hacos/knowledge/documents', [HacosKnowledgeController::class, 'listDocuments']);
$router->post('/api/v1/hacos/knowledge/documents', [HacosKnowledgeController::class, 'createDocument']);
$router->get('/api/v1/hacos/knowledge/documents/:id', [HacosKnowledgeController::class, 'getDocumentDetail']);
$router->post('/api/v1/hacos/knowledge/documents/:id/versions', [HacosKnowledgeController::class, 'createVersion']);
$router->post('/api/v1/hacos/knowledge/documents/:id/submit', [HacosKnowledgeController::class, 'submitDocument']);
$router->post('/api/v1/hacos/knowledge/documents/:id/publish', [HacosKnowledgeController::class, 'publishDocument']);
$router->post('/api/v1/hacos/knowledge/documents/:id/archive', [HacosKnowledgeController::class, 'archiveDocument']);
$router->post('/api/v1/hacos/knowledge/retrieve', [HacosKnowledgeController::class, 'retrieve']);
$router->post('/api/v1/hacos/knowledge/scan-freshness', [HacosKnowledgeController::class, 'scanFreshness']);
$router->post('/api/v1/hacos/knowledge/conflicts/:id/resolve', [HacosKnowledgeController::class, 'resolveConflict']);
$router->get('/api/v1/hacos/knowledge/learning', [HacosKnowledgeController::class, 'listLearning']);
$router->post('/api/v1/hacos/knowledge/learning', [HacosKnowledgeController::class, 'captureLearning']);
$router->post('/api/v1/hacos/knowledge/learning/distill', [HacosKnowledgeController::class, 'distillLearning']);
$router->post('/api/v1/hacos/knowledge/learning/:id/review', [HacosKnowledgeController::class, 'reviewLearning']);
$router->post('/api/v1/hacos/knowledge/learning/:id/withdraw', [HacosKnowledgeController::class, 'withdrawLearning']);
$router->post('/api/v1/hacos/knowledge/learning/:id/feedback', [HacosKnowledgeController::class, 'learningFeedback']);
$router->get('/api/v1/hacos/knowledge/customer-portal', [HacosKnowledgeController::class, 'publicPortal']);
$router->get('/api/v1/knowledge/public', [HacosKnowledgeController::class, 'publicPortal']);

// HOCOS Operational Memory, Runbooks & AI-Independent Workflows (Dual-Mode A/B)
$router->get('/api/v1/hacos/knowledge/ops-memory/overview', [HacosKnowledgeController::class, 'opsMemoryOverview']);
$router->post('/api/v1/hacos/knowledge/ops-memory/search', [HacosKnowledgeController::class, 'opsMemorySearch']);
$router->post('/api/v1/hacos/knowledge/ops-memory/staleness-scan', [HacosKnowledgeController::class, 'opsMemoryStalenessScan']);
$router->post('/api/v1/hacos/knowledge/ops-memory/sync', [HacosKnowledgeController::class, 'opsMemorySync']);
$router->get('/api/v1/hacos/knowledge/runbooks', [HacosKnowledgeController::class, 'listRunbooks']);
$router->get('/api/v1/hacos/knowledge/runbooks/:code', [HacosKnowledgeController::class, 'getRunbook']);
$router->get('/api/v1/hacos/knowledge/workflows', [HacosKnowledgeController::class, 'listWorkflows']);
$router->get('/api/v1/hacos/knowledge/workflows/executions', [HacosKnowledgeController::class, 'workflowExecutions']);
$router->post('/api/v1/hacos/knowledge/workflows/:code/execute', [HacosKnowledgeController::class, 'executeWorkflow']);

// HACOS — AI-Independent Provider & API Documentation Intake (Assessment, Plan, DEV Task, KB Draft, CEO Gate)
$router->get('/api/v1/hacos/provider-intake/overview', [HacosProviderDocIntakeController::class, 'overview']);
$router->get('/api/v1/hacos/provider-intake/intakes', [HacosProviderDocIntakeController::class, 'listIntakes']);
$router->post('/api/v1/hacos/provider-intake/intakes', [HacosProviderDocIntakeController::class, 'createIntake']);
$router->get('/api/v1/hacos/provider-intake/intakes/:id', [HacosProviderDocIntakeController::class, 'getDetail']);
$router->post('/api/v1/hacos/provider-intake/intakes/:id/dev-task', [HacosProviderDocIntakeController::class, 'createDevTask']);
$router->post('/api/v1/hacos/provider-intake/intakes/:id/approve', [HacosProviderDocIntakeController::class, 'approve']);
$router->post('/api/v1/hacos/provider-intake/intakes/:id/publish-kb', [HacosProviderDocIntakeController::class, 'publishKb']);

// HACOS Phase I — Chief of Staff & CEO Command Centre
$router->get('/api/v1/hacos/command-centre/overview', [HacosCommandCentreController::class, 'overview']);
$router->get('/api/v1/hacos/command-centre/threads', [HacosCommandCentreController::class, 'listThreads']);
$router->post('/api/v1/hacos/command-centre/threads', [HacosCommandCentreController::class, 'createThread']);
$router->get('/api/v1/hacos/command-centre/threads/:id/messages', [HacosCommandCentreController::class, 'getThreadMessages']);
$router->post('/api/v1/hacos/command-centre/threads/:id/messages', [HacosCommandCentreController::class, 'sendMessage']);
$router->post('/api/v1/hacos/command-centre/threads/:id/messages/stream', [HacosCommandCentreController::class, 'sendMessageStream']);
$router->post('/api/v1/hacos/command-centre/threads/:id/attachments', [HacosCommandCentreController::class, 'uploadAttachments']);
$router->get('/api/v1/hacos/command-centre/attachments/:id/download', [HacosCommandCentreController::class, 'downloadAttachment']);
$router->delete('/api/v1/hacos/command-centre/attachments/:id', [HacosCommandCentreController::class, 'deleteAttachment']);
$router->post('/api/v1/hacos/command-centre/threads/:id/link-preview', [HacosCommandCentreController::class, 'previewLink']);
$router->post('/api/v1/hacos/command-centre/threads/:id/transcribe', [HacosCommandCentreController::class, 'transcribeAudio']);
$router->get('/api/v1/hacos/command-centre/briefs', [HacosCommandCentreController::class, 'listBriefs']);
$router->post('/api/v1/hacos/command-centre/briefs/generate', [HacosCommandCentreController::class, 'generateBrief']);
$router->get('/api/v1/hacos/command-centre/reports', [HacosCommandCentreController::class, 'listReports']);
$router->post('/api/v1/hacos/command-centre/reports', [HacosCommandCentreController::class, 'submitReport']);
$router->get('/api/v1/hacos/command-centre/tasks', [HacosCommandCentreController::class, 'listTasks']);
$router->post('/api/v1/hacos/command-centre/tasks', [HacosCommandCentreController::class, 'createTask']);
$router->patch('/api/v1/hacos/command-centre/tasks/:id/status', [HacosCommandCentreController::class, 'updateTaskStatus']);
$router->post('/api/v1/hacos/command-centre/tasks/:id/status', [HacosCommandCentreController::class, 'updateTaskStatus']);
$router->post('/api/v1/hacos/command-centre/tasks/:id/escalate', [HacosCommandCentreController::class, 'escalateTask']);
$router->get('/api/v1/hacos/command-centre/decisions', [HacosCommandCentreController::class, 'listDecisions']);
$router->post('/api/v1/hacos/command-centre/decisions', [HacosCommandCentreController::class, 'recordDecision']);
$router->get('/api/v1/hacos/command-centre/alerts', [HacosCommandCentreController::class, 'listAlerts']);
$router->post('/api/v1/hacos/command-centre/alerts/:id/ack', [HacosCommandCentreController::class, 'acknowledgeAlert']);

// HACOS Directive Governance — Structured Audit Issues, Mandatory 13-Field Handovers & Proactive Recommendations
$router->get('/api/v1/hacos/governance/audit-issues', [HacosGovernanceOpsController::class, 'listAuditIssues']);
$router->patch('/api/v1/hacos/governance/audit-issues/:id', [HacosGovernanceOpsController::class, 'updateAuditIssueStatus']);
$router->post('/api/v1/hacos/governance/audit-issues/:id/status', [HacosGovernanceOpsController::class, 'updateAuditIssueStatus']);
$router->get('/api/v1/hacos/governance/handovers', [HacosGovernanceOpsController::class, 'listHandovers']);
$router->post('/api/v1/hacos/governance/handovers', [HacosGovernanceOpsController::class, 'submitHandover']);
$router->get('/api/v1/hacos/governance/recommendations', [HacosGovernanceOpsController::class, 'listRecommendations']);
$router->patch('/api/v1/hacos/governance/recommendations/:id', [HacosGovernanceOpsController::class, 'decideRecommendation']);
$router->post('/api/v1/hacos/governance/recommendations/:id/decide', [HacosGovernanceOpsController::class, 'decideRecommendation']);

// HACOS Phase J — Central Task & Project Execution Engine
$router->get('/api/v1/hacos/projects/overview', [HacosTaskProjectController::class, 'overview']);
$router->get('/api/v1/hacos/projects', [HacosTaskProjectController::class, 'listProjects']);
$router->post('/api/v1/hacos/projects', [HacosTaskProjectController::class, 'createProject']);
$router->get('/api/v1/hacos/projects/:id', [HacosTaskProjectController::class, 'getProject']);
$router->patch('/api/v1/hacos/projects/:id', [HacosTaskProjectController::class, 'updateProject']);
$router->post('/api/v1/hacos/projects/:id', [HacosTaskProjectController::class, 'updateProject']);
$router->post('/api/v1/hacos/projects/:id/archive', [HacosTaskProjectController::class, 'archiveProject']);
$router->post('/api/v1/hacos/projects/:id/close', [HacosTaskProjectController::class, 'closeProject']);
$router->post('/api/v1/hacos/projects/:id/milestones', [HacosTaskProjectController::class, 'addProjectMilestone']);
$router->patch('/api/v1/hacos/project-milestones/:id', [HacosTaskProjectController::class, 'updateProjectMilestone']);
$router->post('/api/v1/hacos/project-milestones/:id', [HacosTaskProjectController::class, 'updateProjectMilestone']);
$router->delete('/api/v1/hacos/project-milestones/:id', [HacosTaskProjectController::class, 'deleteProjectMilestone']);
$router->post('/api/v1/hacos/projects/:id/dependencies', [HacosTaskProjectController::class, 'addProjectDependency']);
$router->delete('/api/v1/hacos/project-dependencies/:id', [HacosTaskProjectController::class, 'removeProjectDependency']);
$router->get('/api/v1/hacos/project-tasks', [HacosTaskProjectController::class, 'listTasks']);
$router->post('/api/v1/hacos/project-tasks', [HacosTaskProjectController::class, 'createTask']);
$router->post('/api/v1/hacos/project-tasks/orchestrate', [HacosTaskProjectController::class, 'orchestrate']);
$router->get('/api/v1/hacos/project-tasks/:id', [HacosTaskProjectController::class, 'getTask']);
$router->patch('/api/v1/hacos/project-tasks/:id', [HacosTaskProjectController::class, 'updateTask']);
$router->post('/api/v1/hacos/project-tasks/:id', [HacosTaskProjectController::class, 'updateTask']);
$router->post('/api/v1/hacos/project-tasks/:id/archive', [HacosTaskProjectController::class, 'archiveTask']);
$router->post('/api/v1/hacos/project-tasks/:id/assign', [HacosTaskProjectController::class, 'assignTask']);
$router->post('/api/v1/hacos/project-tasks/:id/dependencies', [HacosTaskProjectController::class, 'addDependency']);
$router->delete('/api/v1/hacos/project-tasks/:id/dependencies/:depId', [HacosTaskProjectController::class, 'removeDependency']);
$router->patch('/api/v1/hacos/project-tasks/:id/status', [HacosTaskProjectController::class, 'transitionTask']);
$router->post('/api/v1/hacos/project-tasks/:id/status', [HacosTaskProjectController::class, 'transitionTask']);
$router->post('/api/v1/hacos/project-tasks/:id/execute', [HacosTaskProjectController::class, 'executeAiRun']);
$router->get('/api/v1/hacos/project-tasks/:id/comments', [HacosTaskProjectController::class, 'listComments']);
$router->post('/api/v1/hacos/project-tasks/:id/comments', [HacosTaskProjectController::class, 'addComment']);
$router->get('/api/v1/hacos/project-tasks/:id/attachments', [HacosTaskProjectController::class, 'listAttachments']);
$router->post('/api/v1/hacos/project-tasks/:id/attachments', [HacosTaskProjectController::class, 'addAttachment']);
$router->delete('/api/v1/hacos/project-tasks/:id/attachments/:attId', [HacosTaskProjectController::class, 'deleteAttachment']);

// HACOS Phase K — Department Workflows & 40 Canonical Position Templates
$router->get('/api/v1/hacos/workflows/overview', [HacosDepartmentWorkflowController::class, 'overview']);
$router->get('/api/v1/hacos/position-templates', [HacosDepartmentWorkflowController::class, 'listTemplates']);
$router->patch('/api/v1/hacos/position-templates/:code/status', [HacosDepartmentWorkflowController::class, 'toggleTemplate']);
$router->post('/api/v1/hacos/position-templates/:code/instantiate', [HacosDepartmentWorkflowController::class, 'instantiateTemplate']);
$router->post('/api/v1/hacos/workflows', [HacosDepartmentWorkflowController::class, 'createWorkflow']);
$router->get('/api/v1/hacos/workflows/:id', [HacosDepartmentWorkflowController::class, 'getWorkflow']);
$router->patch('/api/v1/hacos/workflows/:id', [HacosDepartmentWorkflowController::class, 'updateWorkflow']);
$router->post('/api/v1/hacos/workflows/:id/status', [HacosDepartmentWorkflowController::class, 'setWorkflowStatus']);
$router->post('/api/v1/hacos/workflows/:id/version', [HacosDepartmentWorkflowController::class, 'versionWorkflow']);
$router->post('/api/v1/hacos/workflows/:id/runs', [HacosDepartmentWorkflowController::class, 'startRun']);
$router->get('/api/v1/hacos/workflow-runs/:id', [HacosDepartmentWorkflowController::class, 'getRun']);
$router->post('/api/v1/hacos/workflow-runs/:id/advance', [HacosDepartmentWorkflowController::class, 'advanceRun']);
$router->post('/api/v1/hacos/workflow-runs/:id/fail', [HacosDepartmentWorkflowController::class, 'failRun']);
$router->post('/api/v1/hacos/workflow-runs/:id/retry', [HacosDepartmentWorkflowController::class, 'retryRun']);
$router->post('/api/v1/hacos/workflow-runs/:id/cancel', [HacosDepartmentWorkflowController::class, 'cancelRun']);

// HACOS Phase L — Read-Only Business Integration Adapters
$router->get('/api/v1/hacos/integrations/overview', [HacosIntegrationsController::class, 'overview']);
$router->patch('/api/v1/hacos/integrations/adapters/:key', [HacosIntegrationsController::class, 'toggleAdapter']);
$router->post('/api/v1/hacos/integrations/adapters/:key/snapshot', [HacosIntegrationsController::class, 'captureSnapshot']);
$router->post('/api/v1/hacos/integrations/proposals', [HacosIntegrationsController::class, 'proposeAction']);

// HACOS Phase M — Customer Service Intelligence
$router->get('/api/v1/hacos/customer-service/overview', [HacosCustomerServiceController::class, 'overview']);
$router->get('/api/v1/hacos/customer-service/tickets/:id/context', [HacosCustomerServiceController::class, 'ticketContext']);
$router->post('/api/v1/hacos/customer-service/triage', [HacosCustomerServiceController::class, 'triage']);
$router->post('/api/v1/hacos/customer-service/drafts', [HacosCustomerServiceController::class, 'createDraft']);
$router->patch('/api/v1/hacos/customer-service/drafts/:id', [HacosCustomerServiceController::class, 'editDraft']);
$router->post('/api/v1/hacos/customer-service/drafts/:id/approve', [HacosCustomerServiceController::class, 'approveDraft']);
$router->post('/api/v1/hacos/customer-service/escalations', [HacosCustomerServiceController::class, 'escalate']);
$router->patch('/api/v1/hacos/customer-service/escalations/:id', [HacosCustomerServiceController::class, 'updateEscalation']);

// HACOS Phase N — Finance & Reconciliation Governance
$router->get('/api/v1/hacos/finance/overview', [HacosFinanceController::class, 'overview']);
$router->post('/api/v1/hacos/finance/reconcile', [HacosFinanceController::class, 'runReconciliation']);
$router->post('/api/v1/hacos/finance/discrepancies/:id/link-task', [HacosFinanceController::class, 'linkTask']);
$router->post('/api/v1/hacos/finance/proposals', [HacosFinanceController::class, 'proposeCorrection']);
$router->post('/api/v1/hacos/finance/briefs/generate', [HacosFinanceController::class, 'generateBrief']);

// HACOS Phase P — Outbound Provider Integrations
$router->get('/api/v1/hacos/integrations/outbound/overview', [HacosIntegrationsController::class, 'outboundOverview']);
$router->post('/api/v1/hacos/integrations/outbound/providers', [HacosIntegrationsController::class, 'saveOutboundProvider']);
$router->put('/api/v1/hacos/integrations/outbound/providers/:key', [HacosIntegrationsController::class, 'saveOutboundProvider']);
$router->post('/api/v1/hacos/integrations/outbound/providers/:key/credentials/rotate', [HacosIntegrationsController::class, 'rotateOutboundCredentials']);
$router->post('/api/v1/hacos/integrations/outbound/providers/:key/credentials/revoke', [HacosIntegrationsController::class, 'revokeOutboundCredentials']);
$router->post('/api/v1/hacos/integrations/outbound/providers/:key/health-test', [HacosIntegrationsController::class, 'testOutboundProviderHealth']);
$router->post('/api/v1/hacos/integrations/outbound/providers/:key/circuit-reset', [HacosIntegrationsController::class, 'resetOutboundCircuit']);
$router->post('/api/v1/hacos/integrations/outbound/routes', [HacosIntegrationsController::class, 'saveOutboundRoute']);
$router->post('/api/v1/hacos/integrations/outbound/execute', [HacosIntegrationsController::class, 'executeOutbound']);

// HACOS Phase Q — Inbound Public API Gateway (Consumer /api/v1/public/* & Admin Governance)
$router->get('/api/v1/public/health', [PublicApiGatewayController::class, 'publicHealth']);
$router->get('/api/v1/public/openapi.json', [HacosDevPortalController::class, 'openApiSpec']);
$router->get('/api/v1/public/services', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->get('/api/v1/public/pricing', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->get('/api/v1/public/account', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->get('/api/v1/public/transactions/:reference/receipt', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->get('/api/v1/public/transactions/:reference', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->get('/api/v1/public/telecom/plans', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->post('/api/v1/public/telecom/airtime', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->post('/api/v1/public/telecom/data', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->get('/api/v1/public/cable/packages', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->post('/api/v1/public/bills/cable', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->post('/api/v1/public/bills/electricity', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->post('/api/v1/public/education/exam-pin', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->post('/api/v1/public/identity/nin-verify', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->post('/api/v1/public/identity/bvn-verify', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->get('/api/v1/public/printing/catalog', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->addRoute('ANY', '/api/v1/public/:segment', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->addRoute('ANY', '/api/v1/public/:segment/:sub', [PublicApiGatewayController::class, 'handlePublicDispatch']);
$router->addRoute('ANY', '/api/v1/public/:segment/:sub/:leaf', [PublicApiGatewayController::class, 'handlePublicDispatch']);

$router->get('/api/v1/hacos/public-gateway/overview', [PublicApiGatewayController::class, 'adminOverview']);
$router->post('/api/v1/hacos/public-gateway/apps', [PublicApiGatewayController::class, 'savePublicApp']);
$router->put('/api/v1/hacos/public-gateway/apps/:id', [PublicApiGatewayController::class, 'savePublicApp']);
$router->put('/api/v1/hacos/public-gateway/endpoints/:key', [PublicApiGatewayController::class, 'updateEndpoint']);
$router->post('/api/v1/hacos/public-gateway/api-accounts/:id/keys', [PublicApiGatewayController::class, 'issueOrRotateKey']);
$router->get('/api/v1/hacos/public-gateway/requests', [PublicApiGatewayController::class, 'listRequests']);
$router->get('/api/v1/hacos/public-gateway/requests/:id', [PublicApiGatewayController::class, 'getRequestDetail']);
$router->get('/api/v1/hacos/public-gateway/webhooks', [PublicApiGatewayController::class, 'listWebhooks']);
$router->post('/api/v1/hacos/public-gateway/webhook-deliveries/process-retries', [PublicApiGatewayController::class, 'processDueWebhookRetries']);
$router->post('/api/v1/hacos/public-gateway/webhook-deliveries/:id/retry', [PublicApiGatewayController::class, 'retryWebhookDelivery']);
$router->delete('/api/v1/hacos/public-gateway/abuse-counters/:id', [PublicApiGatewayController::class, 'clearAbuseCounter']);

// HACOS Phase 5A — AI-Operated API Operations, Incidents & Separate Developer Pricing
$router->get('/api/v1/hacos/api-ops/overview', [HacosApiOpsController::class, 'dashboardOverview']);
$router->post('/api/v1/hacos/api-ops/scan', [HacosApiOpsController::class, 'runScan']);
$router->get('/api/v1/hacos/api-ops/incidents/:id', [HacosApiOpsController::class, 'getIncident']);
$router->post('/api/v1/hacos/api-ops/incidents/:id/repair', [HacosApiOpsController::class, 'executeRepair']);
$router->get('/api/v1/hacos/developer-pricing', [HacosApiOpsController::class, 'listDeveloperPricing']);
$router->put('/api/v1/hacos/developer-pricing/:id', [HacosApiOpsController::class, 'updateDeveloperPricing']);

// HACOS Phase R — Customer Developer Portal (+ Phase 5A Webhooks & Tenant-Isolated Support Incidents)
$router->get('/api/developer-portal/overview', [HacosDevPortalController::class, 'overview']);
$router->put('/api/developer-portal/profile', [HacosDevPortalController::class, 'saveProfile']);
$router->post('/api/developer-portal/apps', [HacosDevPortalController::class, 'createApp']);
$router->post('/api/developer-portal/keys', [HacosDevPortalController::class, 'issueOrRotateKey']);
$router->delete('/api/developer-portal/keys/:id', [HacosDevPortalController::class, 'revokeKey']);
$router->post('/api/developer-portal/feedback', [HacosDevPortalController::class, 'submitFeedback']);
$router->get('/api/developer-portal/webhooks', [HacosApiOpsController::class, 'listMyWebhooks']);
$router->post('/api/developer-portal/webhooks', [HacosApiOpsController::class, 'createMyWebhook']);
$router->put('/api/developer-portal/webhooks/:id', [HacosApiOpsController::class, 'updateMyWebhook']);
$router->post('/api/developer-portal/webhook-deliveries/:id/retry', [HacosApiOpsController::class, 'retryMyWebhookDelivery']);
$router->get('/api/developer-portal/incidents', [HacosApiOpsController::class, 'listMyIncidents']);
$router->post('/api/developer-portal/incidents', [HacosApiOpsController::class, 'submitMyIncident']);

// HACOS Phase S — Billing, Usage & Commercial Management
$router->get('/api/v1/hacos/commercial-billing/overview', [HacosBillingCommercialController::class, 'adminOverview']);
$router->post('/api/v1/hacos/commercial-billing/plans', [HacosBillingCommercialController::class, 'savePlan']);
$router->put('/api/v1/hacos/commercial-billing/plans/:id', [HacosBillingCommercialController::class, 'savePlan']);
$router->post('/api/v1/hacos/commercial-billing/subscriptions', [HacosBillingCommercialController::class, 'assignSubscription']);
$router->post('/api/v1/hacos/commercial-billing/usage', [HacosBillingCommercialController::class, 'recordUsage']);
$router->post('/api/v1/hacos/commercial-billing/invoices', [HacosBillingCommercialController::class, 'generateInvoice']);
$router->get('/api/developer-portal/billing', [HacosBillingCommercialController::class, 'customerBillingSummary']);

// HACOS Phase T — Reporting, Schedules & Automation
$router->get('/api/v1/hacos/reporting/overview', [HacosReportingAutomationController::class, 'overview']);
$router->post('/api/v1/hacos/reporting/definitions', [HacosReportingAutomationController::class, 'saveDefinition']);
$router->put('/api/v1/hacos/reporting/definitions/:id', [HacosReportingAutomationController::class, 'saveDefinition']);
$router->post('/api/v1/hacos/reporting/reports/generate', [HacosReportingAutomationController::class, 'generateReport']);
$router->get('/api/v1/hacos/reporting/reports/:id/export', [HacosReportingAutomationController::class, 'exportReport']);
$router->post('/api/v1/hacos/reporting/reports/:id/confirm-export', [HacosReportingAutomationController::class, 'confirmExport']);
$router->post('/api/v1/hacos/reporting/reports/:id/deliver-email', [HacosReportingAutomationController::class, 'deliverEmail']);
$router->post('/api/v1/hacos/reporting/schedules', [HacosReportingAutomationController::class, 'saveSchedule']);
$router->put('/api/v1/hacos/reporting/schedules/:id', [HacosReportingAutomationController::class, 'saveSchedule']);
$router->post('/api/v1/hacos/reporting/schedules/:id/run', [HacosReportingAutomationController::class, 'runSchedule']);
$router->post('/api/v1/hacos/reporting/workflows', [HacosReportingAutomationController::class, 'saveWorkflow']);
$router->put('/api/v1/hacos/reporting/workflows/:id', [HacosReportingAutomationController::class, 'saveWorkflow']);
$router->post('/api/v1/hacos/reporting/workflows/:id/execute', [HacosReportingAutomationController::class, 'executeWorkflow']);
$router->post('/api/v1/hacos/reporting/dead-letters/:id/replay', [HacosReportingAutomationController::class, 'replayDeadLetter']);

// HACOS Phase U — Security, Privacy & Compliance Hardening
$router->get('/api/v1/hacos/security/overview', [HacosSecurityComplianceController::class, 'overview']);
$router->post('/api/v1/hacos/security/scan-sanitize', [HacosSecurityComplianceController::class, 'sanitizeScan']);
$router->post('/api/v1/hacos/security/privacy-flows', [HacosSecurityComplianceController::class, 'savePrivacyFlow']);
$router->put('/api/v1/hacos/security/privacy-flows/:id', [HacosSecurityComplianceController::class, 'savePrivacyFlow']);
$router->post('/api/v1/hacos/security/compliance-evidence', [HacosSecurityComplianceController::class, 'saveComplianceEvidence']);
$router->put('/api/v1/hacos/security/compliance-evidence/:id', [HacosSecurityComplianceController::class, 'saveComplianceEvidence']);
$router->post('/api/v1/hacos/security/access-reviews', [HacosSecurityComplianceController::class, 'createAccessReview']);
$router->post('/api/v1/hacos/security/dsar-export', [HacosSecurityComplianceController::class, 'dsarExport']);
$router->post('/api/v1/hacos/security/retention-requests', [HacosSecurityComplianceController::class, 'createRetentionRequest']);
$router->post('/api/v1/hacos/security/events/:id/resolve', [HacosSecurityComplianceController::class, 'resolveSecurityEvent']);
$router->get('/api/v1/hacos/security/audit-ledger/verify', [HacosSecurityComplianceController::class, 'verifyAuditLedger']);
$router->post('/api/v1/hacos/security/audit-ledger/self-test', [HacosSecurityComplianceController::class, 'runAuditSelfTest']);
$router->post('/api/v1/hacos/security/controls/verify', [HacosSecurityComplianceController::class, 'verifyControls']);

// HACOS Phase V — Performance, Reliability & Resilience
$router->get('/api/v1/hacos/resilience/overview', [HacosResilienceController::class, 'overview']);
$router->put('/api/v1/hacos/resilience/policies', [HacosResilienceController::class, 'updatePolicies']);
$router->post('/api/v1/hacos/resilience/circuit-breakers/:providerId/transition', [HacosResilienceController::class, 'transitionCircuitBreaker']);
$router->post('/api/v1/hacos/resilience/drills', [HacosResilienceController::class, 'runDrill']);
$router->post('/api/v1/hacos/resilience/benchmarks', [HacosResilienceController::class, 'recordBenchmark']);

// HACOS Phase X — Production Operations & Continuous Improvement
$router->get('/api/v1/hacos/operations/overview', [HacosOperationsController::class, 'overview']);
$router->post('/api/v1/hacos/operations/incidents', [HacosOperationsController::class, 'saveIncident']);
$router->put('/api/v1/hacos/operations/incidents/:id', [HacosOperationsController::class, 'saveIncident']);
$router->post('/api/v1/hacos/operations/postmortems', [HacosOperationsController::class, 'createPostmortem']);
$router->post('/api/v1/hacos/operations/changes', [HacosOperationsController::class, 'createChange']);
$router->post('/api/v1/hacos/operations/changes/:id/transition', [HacosOperationsController::class, 'transitionChange']);
$router->post('/api/v1/hacos/operations/releases', [HacosOperationsController::class, 'saveRelease']);
$router->post('/api/v1/hacos/operations/reviews', [HacosOperationsController::class, 'saveReview']);
$router->post('/api/v1/hacos/operations/reviews/:id/complete', [HacosOperationsController::class, 'completeReview']);

// HACOS Phase Y — Scale, Multi-Tenant, Multi-Country, Multi-Currency & Mobile Readiness
$router->get('/api/v1/hacos/platform/overview', [HacosScaleMultiTenantController::class, 'overview']);
$router->post('/api/v1/hacos/platform/tenants', [HacosScaleMultiTenantController::class, 'saveTenant']);
$router->put('/api/v1/hacos/platform/tenants/:id', [HacosScaleMultiTenantController::class, 'saveTenant']);
$router->post('/api/v1/hacos/platform/memberships', [HacosScaleMultiTenantController::class, 'assignMembership']);
$router->post('/api/v1/hacos/platform/countries', [HacosScaleMultiTenantController::class, 'saveCountry']);
$router->put('/api/v1/hacos/platform/countries/:code', [HacosScaleMultiTenantController::class, 'saveCountry']);
$router->post('/api/v1/hacos/platform/pricing', [HacosScaleMultiTenantController::class, 'savePricing']);
$router->post('/api/v1/hacos/platform/contracts', [HacosScaleMultiTenantController::class, 'saveContract']);
$router->put('/api/v1/hacos/platform/contracts/:id', [HacosScaleMultiTenantController::class, 'saveContract']);
$router->post('/api/v1/hacos/platform/mobile-devices/:id/revoke', [HacosScaleMultiTenantController::class, 'revokeMobileDevice']);

$router->get('/api/v1/mobile/v1/bootstrap', [HacosScaleMultiTenantController::class, 'mobileBootstrap']);
$router->post('/api/v1/mobile/v1/devices/register', [HacosScaleMultiTenantController::class, 'registerMobileDevice']);
$router->post('/api/v1/mobile/v1/devices/:id/revoke', [HacosScaleMultiTenantController::class, 'revokeMobileDevice']);

// HAMBAK Private AI & LLM Development Studio (Strictly Super Admin Only)
$router->get('/api/admin/ai/overview', [PrivateAiStudioController::class, 'overview']);
$router->post('/api/admin/ai/uploads/init', [PrivateAiStudioController::class, 'initUpload']);
$router->put('/api/admin/ai/uploads/:upload_id/chunks/:chunk_no', [PrivateAiStudioController::class, 'uploadChunk']);
$router->post('/api/admin/ai/uploads/:upload_id/complete', [PrivateAiStudioController::class, 'completeUpload']);
$router->get('/api/admin/ai/models/hub/search', [PrivateAiStudioController::class, 'searchHubModels']);
$router->get('/api/admin/ai/models/hub/files', [PrivateAiStudioController::class, 'listHubFiles']);
$router->get('/api/admin/ai/models/downloads', [PrivateAiStudioController::class, 'listDownloadJobs']);
$router->post('/api/admin/ai/models/download', [PrivateAiStudioController::class, 'startModelDownload']);
$router->post('/api/admin/ai/models/downloads/:job_id/cancel', [PrivateAiStudioController::class, 'cancelModelDownload']);
$router->get('/api/admin/ai/models/storage', [PrivateAiStudioController::class, 'storageAudit']);
$router->get('/api/admin/ai/models', [PrivateAiStudioController::class, 'listModels']);
$router->get('/api/admin/ai/uploads', [PrivateAiStudioController::class, 'listUploads']);
$router->delete('/api/admin/ai/uploads/:upload_id', [PrivateAiStudioController::class, 'cancelUpload']);
$router->get('/api/admin/ai/models/:id/download', [PrivateAiStudioController::class, 'downloadModelFile']);
$router->post('/api/admin/ai/models/:id/download-link', [PrivateAiStudioController::class, 'createModelDownloadLink']);
$router->get('/api/public-ai/models/:id/download', [PrivateAiStudioController::class, 'downloadModelSigned']);
$router->addRoute('HEAD', '/api/public-ai/models/:id/download', [PrivateAiStudioController::class, 'downloadModelSigned']);
$router->post('/api/admin/ai/models/:id/verify-integrity', [PrivateAiStudioController::class, 'verifyModelIntegrity']);
$router->get('/api/admin/ai/models/:id', [PrivateAiStudioController::class, 'getModel']);
$router->post('/api/admin/ai/models/:id/validate', [PrivateAiStudioController::class, 'validateModel']);
$router->delete('/api/admin/ai/models/:id', [PrivateAiStudioController::class, 'deleteModel']);
$router->post('/api/admin/ai/import/github', [PrivateAiStudioController::class, 'importGithub']);
$router->get('/api/admin/ai/devices', [PrivateAiStudioController::class, 'listDevices']);
$router->post('/api/admin/ai/runtime/select', [PrivateAiStudioController::class, 'routePreview']);
$router->get('/api/admin/ai/runtime/nodes', [PrivateAiStudioController::class, 'listNodes']);
$router->post('/api/admin/ai/runtime/nodes/register', [PrivateAiStudioController::class, 'registerNode']);
$router->get('/api/admin/ai/runtime/health', [PrivateAiStudioController::class, 'runtimeHealth']);
$router->get('/api/admin/ai/runtime/hardware-check', [PrivateAiStudioController::class, 'hardwareCheck']);
$router->post('/api/admin/ai/runtime/nodes/:id/token', [PrivateAiStudioController::class, 'updateNodeBearer']);
$router->post('/api/admin/ai/runtime/nodes/:id/rotate-key', [PrivateAiStudioController::class, 'rotateNodeCredential']);
$router->post('/api/admin/ai/runtime/nodes/:id/command', [PrivateAiStudioController::class, 'sendNodeCommand']);
$router->post('/api/admin/ai/runtime/nodes/:id/revoke', [PrivateAiStudioController::class, 'revokeNode']);
$router->get('/api/admin/ceo-action-register', [CeoActionRegisterController::class, 'index']);
$router->post('/api/admin/ai/chat', [PrivateAiStudioController::class, 'chat']);
$router->get('/api/admin/ai/conversations', [PrivateAiStudioController::class, 'listConversations']);
$router->get('/api/admin/ai/conversations/:id', [PrivateAiStudioController::class, 'getConversation']);
$router->delete('/api/admin/ai/conversations/:id', [PrivateAiStudioController::class, 'deleteConversation']);
$router->get('/api/admin/ai/tools/files', [PrivateAiStudioController::class, 'listFiles']);
$router->post('/api/admin/ai/tools/:tool/propose', [PrivateAiStudioController::class, 'proposeTool']);
$router->get('/api/admin/ai/tool-runs', [PrivateAiStudioController::class, 'listToolRuns']);
$router->post('/api/admin/ai/tool-runs/:id/approve', [PrivateAiStudioController::class, 'approveToolRun']);
$router->get('/api/admin/ai/knowledge/sources', [PrivateAiStudioController::class, 'listKnowledgeSources']);
$router->post('/api/admin/ai/knowledge/sources/:id/decision', [PrivateAiStudioController::class, 'decideKnowledgeSource']);
$router->post('/api/admin/ai/knowledge/reindex', [PrivateAiStudioController::class, 'reindexKnowledge']);
$router->get('/api/admin/ai/audit-logs', [PrivateAiStudioController::class, 'listAuditLogs']);
$router->put('/api/admin/ai/settings', [PrivateAiStudioController::class, 'updateSettings']);
$router->get('/api/admin/ai/env-inventory', [PrivateAiStudioController::class, 'envInventory']);
$router->get('/api/admin/ai/deploy/status', [PrivateAiStudioController::class, 'deployStatus']);
$router->post('/api/admin/ai/deploy/request', [PrivateAiStudioController::class, 'requestDeploy']);
$router->get('/api/admin/ai/workspace/files', [PrivateAiStudioController::class, 'listWorkspaceFiles']);
$router->post('/api/admin/ai/workspace/stage', [PrivateAiStudioController::class, 'stageWorkspace']);
$router->get('/api/admin/ai/hacos-bridge', [PrivateAiStudioController::class, 'hacosBridgeStatus']);
$router->post('/api/admin/ai/models/:id/prepare-browser', [PrivateAiStudioController::class, 'prepareModelForBrowser']);
$router->get('/api/admin/ai/browser-runtime/catalog', [PrivateAiStudioController::class, 'browserRuntimeCatalog']);
$router->post('/api/admin/ai/browser-runtime/messages', [PrivateAiStudioController::class, 'persistBrowserChatTurn']);
$router->get('/api/admin/ai/hacos-bridge/local-tasks', [PrivateAiStudioController::class, 'listHacosLocalTasks']);
$router->post('/api/admin/ai/hacos-bridge/local-tasks/:id/complete', [PrivateAiStudioController::class, 'completeHacosLocalTask']);
$router->post('/api/admin/ai/hacos-bridge/requests', [PrivateAiStudioController::class, 'submitHacosBridgeRequest']);
$router->post('/api/admin/ai/models/:id/inspect-gguf', [PrivateAiStudioController::class, 'inspectGgufModel']);
$router->get('/api/admin/ai/jobs/:id', [PrivateAiStudioController::class, 'getInferenceJob']);
$router->post('/api/admin/ai/jobs/:id/cancel', [PrivateAiStudioController::class, 'cancelInferenceJob']);
$router->get('/api/admin/ai/usage/logs', [PrivateAiStudioController::class, 'listUsageLogs']);
$router->post('/api/admin/ai/knowledge/sync-hacos', [PrivateAiStudioController::class, 'syncHacosKnowledge']);
$router->post('/api/admin/ai/knowledge/search', [PrivateAiStudioController::class, 'searchKnowledge']);
$router->post('/api/admin/ai/knowledge/add', [PrivateAiStudioController::class, 'addKnowledgeSource']);
$router->post('/api/admin/ai/file-analysis/extract', [PrivateAiStudioController::class, 'extractFileForAnalysis']);
$router->post('/api/admin/ai/workspace/ask', [PrivateAiStudioController::class, 'askWorkspace']);
$router->get('/api/admin/ai/node-kit/download', [PrivateAiStudioController::class, 'downloadNodeKit']);
$router->get('/api/admin/ai/android-kit/download', [PrivateAiStudioController::class, 'downloadAndroidKit']);
$router->get('/api/admin/ai/runtime/binaries', [PrivateAiStudioController::class, 'listRuntimeBinaries']);

// HAMBAK Private AI Node — Outbound Pull-Based Queue (Node Bearer Auth)
$router->post('/api/node/v1/heartbeat', [NodeQueueController::class, 'heartbeat']);
$router->post('/api/node/v1/jobs/claim', [NodeQueueController::class, 'claimJob']);
$router->post('/api/node/v1/jobs/:id/chunk', [NodeQueueController::class, 'pushChunk']);
$router->post('/api/node/v1/jobs/:id/complete', [NodeQueueController::class, 'completeJob']);
$router->post('/api/node/v1/jobs/:id/fail', [NodeQueueController::class, 'failJob']);
$router->get('/api/node/v1/models', [NodeQueueController::class, 'listRegisteredModels']);
$router->get('/api/node/v1/models/:id/download', [NodeQueueController::class, 'downloadModel']);
$router->get('/api/node/v1/runtime/manifest', [NodeQueueController::class, 'runtimeManifest']);
$router->get('/api/node/v1/runtime/download/:id', [NodeQueueController::class, 'downloadRuntimeArtifact']);

// -----------------------------------------------------------------------------
// SUPER ADMIN GLOBAL SERVICE ACTIVITY & MONTHLY REPORTING (SUPERADMIN ONLY)
// -----------------------------------------------------------------------------
$router->get('/api/superadmin/global-service-activity/dashboard', [GlobalServiceActivityController::class, 'dashboard']);
$router->post('/api/superadmin/global-service-activity/sync', [GlobalServiceActivityController::class, 'sync']);
$router->get('/api/superadmin/global-service-activity/logs', [GlobalServiceActivityController::class, 'logs']);
$router->get('/api/superadmin/global-service-activity/logs/:id', [GlobalServiceActivityController::class, 'logDetail']);
$router->get('/api/superadmin/global-service-activity/archives', [GlobalServiceActivityController::class, 'archives']);
$router->post('/api/superadmin/global-service-activity/archives/generate', [GlobalServiceActivityController::class, 'generateArchive']);
$router->get('/api/superadmin/global-service-activity/archives/:id/download/:format', [GlobalServiceActivityController::class, 'downloadArchive']);
$router->put('/api/superadmin/global-service-activity/settings', [GlobalServiceActivityController::class, 'updateSettings']);

// -----------------------------------------------------------------------------
// SUPER ADMIN SERVICE VISIBILITY CONTROL & REVENUE ALLOCATIONS (SUPERADMIN ONLY)
// -----------------------------------------------------------------------------
$router->get('/api/me/service-visibility', [ServiceVisibilityController::class, 'myRestrictions']);
$router->get('/api/superadmin/service-visibility/rules', [ServiceVisibilityController::class, 'listRules']);
$router->get('/api/superadmin/service-visibility/options', [ServiceVisibilityController::class, 'options']);
$router->post('/api/superadmin/service-visibility/rules', [ServiceVisibilityController::class, 'upsertRule']);
$router->delete('/api/superadmin/service-visibility/rules/:id', [ServiceVisibilityController::class, 'deleteRule']);
$router->get('/api/superadmin/revenue-allocations', [ServiceVisibilityController::class, 'revenueAllocations']);

// Dispatch Request
$router->dispatch($request);
