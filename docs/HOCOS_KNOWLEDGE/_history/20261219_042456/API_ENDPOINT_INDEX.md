# API Endpoint Index (1,099 Routes)

> **Last Audited:** `2026-12-19T02:52:46Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.


## `AcademyController` (33 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/customer/academy` | `customerAcademy()` |
| `POST` | `/api/customer/academy/apply` | `customerApply()` |
| `POST` | `/api/customer/academy/applications/:id/respond` | `customerRespondApplication()` |
| `POST` | `/api/customer/academy/applications/:id/enroll` | `customerCompleteEnrollment()` |
| `POST` | `/api/customer/academy/applications/:id/withdraw` | `customerWithdrawApplication()` |
| `POST` | `/api/customer/academy/upload-passport` | `customerUploadPassport()` |
| `GET` | `/api/academy/public` | `publicOverview()` |
| `POST` | `/api/academy/apply` | `apply()` |
| `GET` | `/api/academy/application-status` | `applicationStatus()` |
| `GET` | `/api/academy/invitations/validate` | `validateInvitation()` |
| `POST` | `/api/academy/activate-account` | `activateAccount()` |
| `POST` | `/api/academy/applications/:id/resubmit` | `resubmitApplication()` |
| `POST` | `/api/academy/upload-passport` | `uploadPassport()` |
| `GET` | `/api/academy/passport/:filename` | `servePassport()` |
| `GET` | `/api/academy/verify` | `verifyStudent()` |
| `GET` | `/api/academy/verify/:p1/:p2/:p3` | `verifyStudent()` |
| `GET` | `/api/academy/verify/:p1/:p2` | `verifyStudent()` |
| `GET` | `/api/academy/verify/:student_id` | `verifyStudent()` |
| `POST` | `/api/admin/services/academy` | `saveCourse()` |
| `PUT` | `/api/admin/services/academy/:id` | `saveCourse()` |
| `DELETE` | `/api/admin/services/academy/:id` | `deleteCourse()` |
| `GET` | `/api/admin/academy` | `adminOverview()` |
| `GET` | `/api/admin/academy/settings` | `getSettings()` |
| `PUT` | `/api/admin/academy/settings` | `updateSettings()` |
| `POST` | `/api/admin/academy/course` | `saveCourse()` |
| `PUT` | `/api/admin/academy/course/:id` | `saveCourse()` |
| `DELETE` | `/api/admin/academy/course/:id` | `deleteCourse()` |
| `GET` | `/api/admin/academy/applications` | `applications()` |
| `GET` | `/api/admin/academy/applications/:id` | `applicationDetail()` |
| `DELETE` | `/api/admin/academy/applications/:id` | `deleteApplication()` |
| `POST` | `/api/admin/academy/applications/:id/review` | `reviewApplication()` |
| `GET` | `/api/admin/academy/students` | `students()` |
| `PUT` | `/api/admin/academy/students/:id` | `updateStudent()` |

## `AcademyLmsController` (60 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/student/academy/workspace` | `studentWorkspace()` |
| `POST` | `/api/student/academy/lessons/:id/progress` | `toggleLessonProgress()` |
| `GET` | `/api/student/academy/lessons/:id/resource` | `downloadLessonResource()` |
| `POST` | `/api/student/academy/practicals/book` | `bookPracticalSlot()` |
| `POST` | `/api/student/academy/practicals/:id/cancel` | `cancelPracticalBooking()` |
| `POST` | `/api/student/academy/assessments/upload` | `uploadSubmissionFile()` |
| `POST` | `/api/student/academy/assessments/:id/submit` | `submitAssessment()` |
| `GET` | `/api/student/academy/submissions/:id/attachment` | `downloadSubmissionAttachment()` |
| `POST` | `/api/student/academy/tuition/pay-wallet` | `payTuitionWithWallet()` |
| `POST` | `/api/student/academy/tuition/pay-paystack/init` | `initiateTuitionPaystack()` |
| `POST` | `/api/student/academy/tuition/pay-paystack/verify` | `verifyTuitionPaystack()` |
| `POST` | `/api/student/academy/tuition/upload-proof` | `uploadTuitionProof()` |
| `POST` | `/api/student/academy/tuition/submit-transfer` | `submitBankTransferTuition()` |
| `GET` | `/api/student/academy/payments/:id/receipt` | `downloadTuitionReceipt()` |
| `GET` | `/api/student/academy/payments/:id/proof` | `downloadPaymentProof()` |
| `GET` | `/api/student/academy/certificates/:id/pdf` | `downloadCertificatePdf()` |
| `GET` | `/api/instructor/academy/overview` | `instructorOverview()` |
| `PUT` | `/api/instructor/academy/profile` | `updateInstructorProfile()` |
| `PUT` | `/api/instructor/academy/cohorts/:id` | `updateCohortLink()` |
| `POST` | `/api/instructor/academy/modules` | `saveModule()` |
| `PUT` | `/api/instructor/academy/modules/:id` | `saveModule()` |
| `DELETE` | `/api/instructor/academy/modules/:id` | `deleteModule()` |
| `POST` | `/api/instructor/academy/lessons/upload` | `uploadLessonMaterial()` |
| `POST` | `/api/instructor/academy/lessons` | `saveLesson()` |
| `PUT` | `/api/instructor/academy/lessons/:id` | `saveLesson()` |
| `DELETE` | `/api/instructor/academy/lessons/:id` | `deleteLesson()` |
| `POST` | `/api/instructor/academy/timetable` | `saveTimetableSession()` |
| `PUT` | `/api/instructor/academy/timetable/:id` | `saveTimetableSession()` |
| `DELETE` | `/api/instructor/academy/timetable/:id` | `deleteTimetableSession()` |
| `POST` | `/api/instructor/academy/attendance/mark` | `markAttendanceBatch()` |
| `POST` | `/api/instructor/academy/practicals/:id/verify` | `verifyPracticalBooking()` |
| `POST` | `/api/instructor/academy/assessments` | `saveAssessment()` |
| `PUT` | `/api/instructor/academy/assessments/:id` | `saveAssessment()` |
| `DELETE` | `/api/instructor/academy/assessments/:id` | `deleteAssessment()` |
| `POST` | `/api/instructor/academy/submissions/:id/grade` | `gradeSubmission()` |
| `POST` | `/api/instructor/academy/announcements` | `postInstructorAnnouncement()` |
| `GET` | `/api/admin/academy/lms/overview` | `adminLmsOverview()` |
| `POST` | `/api/admin/academy/lms/instructors` | `adminSaveInstructor()` |
| `PUT` | `/api/admin/academy/lms/instructors/:id` | `adminSaveInstructor()` |
| `DELETE` | `/api/admin/academy/lms/instructors/:id` | `adminDeleteInstructor()` |
| `POST` | `/api/admin/academy/lms/cohorts` | `adminSaveCohort()` |
| `PUT` | `/api/admin/academy/lms/cohorts/:id` | `adminSaveCohort()` |
| `DELETE` | `/api/admin/academy/lms/cohorts/:id` | `adminDeleteCohort()` |
| `POST` | `/api/admin/academy/lms/students/:id/assign-cohort` | `adminAssignStudentCohort()` |
| `POST` | `/api/admin/academy/lms/labs` | `adminSaveLab()` |
| `PUT` | `/api/admin/academy/lms/labs/:id` | `adminSaveLab()` |
| `DELETE` | `/api/admin/academy/lms/labs/:id` | `adminDeleteLab()` |
| `POST` | `/api/admin/academy/lms/workstations` | `adminSaveWorkstation()` |
| `PUT` | `/api/admin/academy/lms/workstations/:id` | `adminSaveWorkstation()` |
| `DELETE` | `/api/admin/academy/lms/workstations/:id` | `adminDeleteWorkstation()` |
| `POST` | `/api/admin/academy/lms/practicals/:id/verify` | `verifyPracticalBooking()` |
| `PUT` | `/api/admin/academy/lms/invoices/:id` | `adminAdjustInvoice()` |
| `POST` | `/api/admin/academy/lms/payments/:id/verify` | `adminVerifyPayment()` |
| `POST` | `/api/admin/academy/lms/payments/manual` | `adminRecordManualPayment()` |
| `GET` | `/api/admin/academy/lms/students/:id/eligibility` | `adminCheckStudentEligibility()` |
| `POST` | `/api/admin/academy/lms/students/:id/issue-certificate` | `adminIssueCertificate()` |
| `POST` | `/api/admin/academy/lms/certificates/:id/status` | `adminToggleCertificateStatus()` |
| `POST` | `/api/admin/academy/lms/announcements` | `adminPostAnnouncement()` |
| `DELETE` | `/api/admin/academy/lms/announcements/:id` | `adminDeleteAnnouncement()` |
| `GET` | `/api/admin/academy/lms/reports` | `adminReports()` |

## `AccountingController` (48 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/admin/accounting/overview` | `overview()` |
| `POST` | `/api/admin/accounting/sync` | `syncWebsite()` |
| `GET` | `/api/admin/accounting/website-transactions` | `websiteTransactions()` |
| `GET` | `/api/admin/accounting/wallet-liabilities` | `walletLiabilities()` |
| `GET` | `/api/admin/accounting/expenses-income` | `listExpensesIncome()` |
| `POST` | `/api/admin/accounting/expenses-income` | `createExpenseOrIncome()` |
| `POST` | `/api/admin/accounting/expenses-income/:id/void` | `voidExpenseOrIncome()` |
| `GET` | `/api/admin/accounting/physical-sales` | `listPhysicalSales()` |
| `POST` | `/api/admin/accounting/physical-sales` | `createPhysicalSale()` |
| `POST` | `/api/admin/accounting/physical-sales/:id/void` | `voidPhysicalSale()` |
| `GET` | `/api/admin/accounting/inventory` | `inventoryOverview()` |
| `POST` | `/api/admin/accounting/inventory/items` | `saveInventoryItem()` |
| `PUT` | `/api/admin/accounting/inventory/items/:id` | `saveInventoryItem()` |
| `POST` | `/api/admin/accounting/inventory/movements` | `recordInventoryMovement()` |
| `GET` | `/api/admin/accounting/reconciliations` | `listReconciliations()` |
| `GET` | `/api/admin/accounting/reconciliations/preview` | `previewReconciliation()` |
| `GET` | `/api/admin/accounting/reconciliation-diagnostics` | `reconciliationDiagnostics()` |
| `GET` | `/api/admin/accounting/reconciliation/full` | `fullReconciliation()` |
| `GET` | `/api/admin/accounting/reconciliation/validate` | `validateIntegrity()` |
| `GET` | `/api/admin/accounting/adjustments` | `listAdjustments()` |
| `GET` | `/api/admin/accounting/adjustments/:id/logs` | `adjustmentAuditLogs()` |
| `POST` | `/api/admin/accounting/adjustments` | `createAdjustment()` |
| `POST` | `/api/admin/accounting/adjustments/:id/approve` | `approveAdjustment()` |
| `POST` | `/api/admin/accounting/adjustments/:id/reject` | `rejectAdjustment()` |
| `POST` | `/api/admin/accounting/adjustments/:id/void` | `voidAdjustment()` |
| `POST` | `/api/admin/accounting/reconciliations` | `submitReconciliation()` |
| `POST` | `/api/admin/accounting/reconciliations/:id/approve` | `approveReconciliation()` |
| `GET` | `/api/admin/accounting/ledger` | `ledger()` |
| `GET` | `/api/admin/accounting/ledger/export` | `exportLedgerCsv()` |
| `POST` | `/api/admin/accounting/ledger/:id/reverse` | `reverseLedgerEntry()` |
| `GET` | `/api/admin/accounting/analytics` | `analytics()` |
| `GET` | `/api/admin/accounting/daily-report/preview` | `previewDailyReport()` |
| `POST` | `/api/admin/accounting/daily-report/send` | `sendDailyReportNow()` |
| `GET` | `/api/admin/accounting/daily-report/logs` | `reportLogs()` |
| `GET` | `/api/admin/accounting/config` | `getConfig()` |
| `PUT` | `/api/admin/accounting/config` | `updateConfig()` |
| `POST` | `/api/admin/accounting/config` | `updateConfig()` |
| `PUT` | `/api/admin/accounting/accounts/:code` | `updateAccount()` |
| `GET` | `/api/admin/accounting/bi/executive` | `biExecutive()` |
| `GET` | `/api/admin/accounting/bi/services` | `biServices()` |
| `GET` | `/api/admin/accounting/bi/services/:domain/transactions` | `biServiceTransactions()` |
| `GET` | `/api/admin/accounting/bi/providers` | `biProviders()` |
| `GET` | `/api/admin/accounting/bi/alerts` | `biListAlerts()` |
| `POST` | `/api/admin/accounting/bi/alerts/scan` | `biRunAlertScan()` |
| `POST` | `/api/admin/accounting/bi/alerts/:id/update` | `biUpdateAlert()` |
| `GET` | `/api/admin/accounting/bi/reports/:period` | `biPeriodicReport()` |
| `POST` | `/api/admin/accounting/bi/reports/:period/send` | `biSendPeriodicReport()` |
| `GET` | `/api/admin/accounting/bi/export` | `biExport()` |

## `AdditionalServicesController` (28 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/additional-services/catalog` | `catalog()` |
| `POST` | `/api/additional-services/upload` | `uploadDocument()` |
| `GET` | `/api/additional-services/document/:id` | `getDocument()` |
| `GET` | `/api/additional-services/:id/result-document` | `downloadResultDocument()` |
| `POST` | `/api/additional-services/submit` | `submit()` |
| `POST` | `/api/additional-services/batch` | `submitBatchTracking()` |
| `POST` | `/api/additional-services/validation/batch` | `submitBatchValidation()` |
| `POST` | `/api/additional-services/validation/check-nin` | `manualCheckNinValidation()` |
| `GET` | `/api/additional-services/history` | `history()` |
| `GET` | `/api/additional-services/:id/status` | `requestStatus()` |
| `POST` | `/api/additional-services/:id/poll` | `pollStatus()` |
| `POST` | `/api/additional-services/:id/submit-info` | `submitAdditionalInfo()` |
| `POST` | `/api/additional-services/webhook` | `webhook()` |
| `GET` | `/api/webhooks/thegreendome` | `theGreenDomeWebhookHealth()` |
| `POST` | `/api/webhooks/thegreendome` | `theGreenDomeWebhook()` |
| `GET` | `/api/admin/additional-services` | `adminList()` |
| `GET` | `/api/admin/additional-services/staff` | `adminStaffList()` |
| `GET` | `/api/admin/additional-services/services` | `adminServices()` |
| `PUT` | `/api/admin/additional-services/services/:key` | `adminUpdateService()` |
| `POST` | `/api/admin/additional-services/sync-catalog` | `adminSyncCatalog()` |
| `GET` | `/api/admin/additional-services/:id` | `adminDetail()` |
| `POST` | `/api/admin/additional-services/:id/poll` | `adminPollStatus()` |
| `POST` | `/api/admin/additional-services/:id/retry-result` | `adminRetryResultFetch()` |
| `POST` | `/api/admin/additional-services/:id/result-document` | `adminUploadResultDocument()` |
| `POST` | `/api/admin/additional-services/:id/update` | `adminUpdateRequest()` |
| `POST` | `/api/admin/additional-services/:id/assign` | `adminAssign()` |
| `POST` | `/api/admin/additional-services/:id/checklist` | `adminUpdateChecklist()` |
| `POST` | `/api/admin/additional-services/:id/review-info` | `adminReviewInfo()` |

## `AdminController` (134 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/system/audit-logs` | `auditLogs()` |
| `GET` | `/api/wallet/admin/pending-fundings` | `manualFundingRequests()` |
| `GET` | `/api/wallet/admin/financial-reports` | `financialReports()` |
| `POST` | `/api/wallet/admin/approve-funding/:id` | `approveFunding()` |
| `POST` | `/api/wallet/admin/reject-funding/:id` | `rejectFunding()` |
| `POST` | `/api/wallet/admin/adjust-balance` | `creditDebitUser()` |
| `GET` | `/api/admin/overview` | `overview()` |
| `GET` | `/api/admin/customers` | `customers()` |
| `GET` | `/api/admin/customers/:id` | `customerDetail()` |
| `PUT` | `/api/admin/customers/:id` | `updateCustomer()` |
| `POST` | `/api/admin/customers/:id/status` | `updateCustomerStatus()` |
| `POST` | `/api/admin/customers/:id/wallet-adjust` | `customerWalletAdjust()` |
| `POST` | `/api/admin/customers/:id/kyc` | `reviewCustomerKyc()` |
| `POST` | `/api/admin/customers/:id/notify` | `notifyCustomer()` |
| `POST` | `/api/admin/customers/adjust-balance` | `creditDebitUser()` |
| `POST` | `/api/admin/customers/create` | `createCustomer()` |
| `POST` | `/api/admin/customers/:id/role` | `assignCustomerRole()` |
| `PUT` | `/api/admin/customers/:id/role` | `assignCustomerRole()` |
| `POST` | `/api/admin/customers/:id/reset-password` | `superAdminResetUserPassword()` |
| `POST` | `/api/admin/users/:id/reset-password` | `superAdminResetUserPassword()` |
| `DELETE` | `/api/admin/customers/:id` | `deleteCustomer()` |
| `GET` | `/api/admin/funding-requests` | `manualFundingRequests()` |
| `GET` | `/api/admin/manual-funding/queue` | `manualFundingRequests()` |
| `GET` | `/api/admin/funding/pending` | `manualFundingRequests()` |
| `POST` | `/api/admin/funding/:id/approve` | `approveFunding()` |
| `POST` | `/api/admin/funding/:id/reject` | `rejectFunding()` |
| `POST` | `/api/admin/funding-requests/:id/action` | `approveFunding()` |
| `POST` | `/api/admin/funding-requests/:id/approve` | `approveFunding()` |
| `POST` | `/api/admin/funding-requests/:id/reject` | `rejectFunding()` |
| `GET` | `/api/admin/financial-reports` | `financialReports()` |
| `GET` | `/api/admin/reports` | `detailedReports()` |
| `GET` | `/api/admin/reports/detailed` | `detailedReports()` |
| `GET` | `/api/admin/reports/settings` | `reportsSettings()` |
| `PUT` | `/api/admin/reports/settings` | `reportsSettings()` |
| `POST` | `/api/admin/transactions/reverse` | `reverseTransaction()` |
| `POST` | `/api/admin/bank-settings` | `updateBankSettings()` |
| `GET` | `/api/admin/services` | `services()` |
| `POST` | `/api/admin/services/update-price` | `updateServicePrice()` |
| `PUT` | `/api/admin/services/update-price` | `updateServicePrice()` |
| `PUT` | `/api/admin/services/pricing` | `updatePricing()` |
| `PUT` | `/api/admin/services/providers` | `updateProviders()` |
| `GET` | `/api/admin/services/verification` | `verificationServices()` |
| `PUT` | `/api/admin/services/verification/:key` | `updateVerificationService()` |
| `POST` | `/api/admin/services/verification/sync-wholesale` | `syncWholesalePrices()` |
| `GET` | `/api/admin/service-categories` | `listServiceCategories()` |
| `POST` | `/api/admin/service-categories` | `saveServiceCategory()` |
| `POST` | `/api/admin/services/catalog` | `createCatalogService()` |
| `PUT` | `/api/admin/services/catalog/:key` | `updateCatalogService()` |
| `DELETE` | `/api/admin/services/catalog/:key` | `deleteCatalogService()` |
| `GET` | `/api/admin/pricing/safeguard/overview` | `pricingSafeguardOverview()` |
| `POST` | `/api/admin/pricing/safeguard/airtime` | `updateAirtimeSafeguardConfig()` |
| `POST` | `/api/admin/pricing/safeguard/exceptions` | `approvePricingException()` |
| `POST` | `/api/admin/pricing/safeguard/exceptions/:id/revoke` | `revokePricingException()` |
| `POST` | `/api/admin/pricing/safeguard/verify-cost` | `verifyServiceCost()` |
| `GET` | `/api/availability/public` | `publicServiceAvailability()` |
| `GET` | `/api/services/availability` | `publicServiceAvailability()` |
| `GET` | `/api/admin/availability/overview` | `adminAvailabilityOverview()` |
| `POST` | `/api/admin/availability/status` | `adminUpdateServiceAvailability()` |
| `POST` | `/api/admin/availability/mark-recovered` | `adminMarkServiceRecovered()` |
| `GET` | `/api/admin/availability/events` | `adminAvailabilityEvents()` |
| `POST` | `/api/admin/availability/health-check` | `adminRunProviderHealthCheck()` |
| `GET` | `/api/admin/availability/notifications/overview` | `adminAvailabilityNotificationsOverview()` |
| `POST` | `/api/admin/availability/notifications/settings` | `adminAvailabilityNotificationsSettings()` |
| `POST` | `/api/admin/availability/notifications/incidents/:id/read` | `adminMarkAvailabilityIncidentRead()` |
| `POST` | `/api/admin/availability/notifications/mark-all-read` | `adminMarkAllAvailabilityIncidentsRead()` |
| `POST` | `/api/admin/availability/notifications/deliveries/:id/retry` | `adminRetryAvailabilityDelivery()` |
| `POST` | `/api/admin/availability/notifications/process-queue` | `adminProcessAvailabilityNotificationQueue()` |
| `POST` | `/api/admin/services/store` | `saveStoreItem()` |
| `PUT` | `/api/admin/services/store/:id` | `saveStoreItem()` |
| `DELETE` | `/api/admin/services/store/:id` | `deleteStoreItem()` |
| `GET` | `/api/admin/providers` | `providers()` |
| `POST` | `/api/admin/providers` | `saveProvider()` |
| `PUT` | `/api/admin/providers/:id` | `saveProvider()` |
| `POST` | `/api/admin/providers/:id/test` | `testProvider()` |
| `GET` | `/api/admin/providers/logs` | `providerLogs()` |
| `GET` | `/api/admin/slip-templates` | `slipTemplates()` |
| `POST` | `/api/admin/slip-templates/upload-specimen` | `uploadSlipSpecimen()` |
| `POST` | `/api/admin/slip-templates` | `saveSlipTemplate()` |
| `PUT` | `/api/admin/slip-templates/:id` | `saveSlipTemplate()` |
| `DELETE` | `/api/admin/slip-templates/:id` | `deleteSlipTemplate()` |
| `GET` | `/api/admin/digital-services` | `digitalServices()` |
| `POST` | `/api/admin/digital-services/sync` | `syncDigitalServices()` |
| `POST` | `/api/admin/digital-services/cable-package` | `saveCablePackage()` |
| `PUT` | `/api/admin/digital-services/cable-package/:id` | `saveCablePackage()` |
| `DELETE` | `/api/admin/digital-services/cable-package/:id` | `deleteCablePackage()` |
| `POST` | `/api/admin/digital-services/disco` | `saveElectricityDisco()` |
| `PUT` | `/api/admin/digital-services/disco/:id` | `saveElectricityDisco()` |
| `DELETE` | `/api/admin/digital-services/disco/:id` | `deleteElectricityDisco()` |
| `GET` | `/api/admin/store` | `store()` |
| `GET` | `/api/admin/store/settings` | `storeSettings()` |
| `PUT` | `/api/admin/store/settings` | `updateStoreSettings()` |
| `POST` | `/api/admin/store/item` | `saveStoreItem()` |
| `PUT` | `/api/admin/store/item/:id` | `saveStoreItem()` |
| `DELETE` | `/api/admin/store/item/:id` | `deleteStoreItem()` |
| `GET` | `/api/admin/smtp` | `smtpConfig()` |
| `PUT` | `/api/admin/smtp` | `updateSmtpConfig()` |
| `POST` | `/api/admin/smtp` | `updateSmtpConfig()` |
| `POST` | `/api/admin/smtp/test-connection` | `testSmtpConnection()` |
| `POST` | `/api/admin/smtp/send-test` | `sendTestSmtpEmail()` |
| `GET` | `/api/admin/email-templates` | `emailTemplates()` |
| `PUT` | `/api/admin/email-templates/:id` | `updateEmailTemplate()` |
| `POST` | `/api/admin/email-templates/:id/test` | `testEmailTemplate()` |
| `GET` | `/api/admin/sms-config` | `smsConfig()` |
| `PUT` | `/api/admin/sms-config` | `updateSmsConfig()` |
| `POST` | `/api/admin/sms-config` | `updateSmsConfig()` |
| `PUT` | `/api/admin/sms-config/template/:id` | `updateSmsTemplate()` |
| `POST` | `/api/admin/sms-config/test` | `testSms()` |
| `GET` | `/api/admin/dashboard-modules` | `dashboardModules()` |
| `PUT` | `/api/admin/dashboard-modules/:id` | `updateDashboardModule()` |
| `GET` | `/api/admin/dashboard-configs` | `dashboardConfigs()` |
| `PUT` | `/api/admin/dashboard-configs/:role` | `saveDashboardConfigDraft()` |
| `POST` | `/api/admin/dashboard-configs/:role/publish` | `publishDashboardConfig()` |
| `GET` | `/api/admin/dashboard-preview` | `previewDashboard()` |
| `POST` | `/api/admin/dashboard-preview` | `previewDashboard()` |
| `GET` | `/api/admin/roles` | `rolesCatalog()` |
| `GET` | `/api/admin/staff` | `staff()` |
| `POST` | `/api/admin/staff` | `createStaff()` |
| `PUT` | `/api/admin/staff/:id` | `updateStaff()` |
| `POST` | `/api/admin/staff/:id/reset-password` | `superAdminResetUserPassword()` |
| `GET` | `/api/admin/audit-logs` | `auditLogs()` |
| `GET` | `/api/admin/footprints` | `footprints()` |
| `GET` | `/api/admin/footprints/stats` | `footprintStats()` |
| `GET` | `/api/admin/footprints/export` | `exportFootprints()` |
| `POST` | `/api/admin/maintenance/clean-demo-data` | `cleanDemoData()` |
| `GET` | `/api/kyc/admin/submissions` | `kycSubmissions()` |
| `GET` | `/api/kyc/admin/submissions/:id` | `kycSubmissionDetail()` |
| `POST` | `/api/kyc/admin/submissions/:id/review` | `reviewKycSubmission()` |
| `POST` | `/api/kyc/admin/submissions/:id/auto-verify` | `autoVerifyKycSubmission()` |
| `GET` | `/api/kyc/admin/provider-config` | `getKycProviderConfig()` |
| `PUT` | `/api/kyc/admin/provider-config` | `updateKycProviderConfig()` |
| `GET` | `/api/kyc/admin/service-rules` | `serviceSecurityRules()` |
| `PUT` | `/api/kyc/admin/service-rules/:key` | `updateServiceSecurityRule()` |
| `POST` | `/api/admin/settings/upload-logo` | `uploadLogo()` |
| `POST` | `/api/admin/settings/remove-logo` | `removeLogo()` |

## `AdminOpsController` (30 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/admin/ops/wallet` | `walletSummary()` |
| `GET` | `/api/admin/ops/wallet/summary` | `opsWalletSummary()` |
| `GET` | `/api/admin/ops/pricing` | `pricingCatalog()` |
| `GET` | `/api/admin/ops/verification/services` | `verificationServices()` |
| `GET` | `/api/admin/ops/banks/modification` | `modificationBanks()` |
| `GET` | `/api/admin/ops/modifications/services` | `modificationServices()` |
| `GET` | `/api/admin/ops/modifications/bvn-types` | `modificationBvnTypes()` |
| `GET` | `/api/admin/ops/enrolments/services` | `enrolmentServices()` |
| `GET` | `/api/admin/ops/additional-services/catalog` | `additionalCatalog()` |
| `GET` | `/api/admin/ops/ledger` | `ledger()` |
| `GET` | `/api/admin/ops/transactions` | `transactions()` |
| `GET` | `/api/admin/ops/funding-requests` | `listFundingRequests()` |
| `POST` | `/api/admin/ops/funding-requests` | `createFundingRequest()` |
| `POST` | `/api/admin/ops/funding-requests/:id/approve` | `approveFundingRequest()` |
| `POST` | `/api/admin/ops/funding-requests/:id/reject` | `rejectFundingRequest()` |
| `GET` | `/api/admin/ops/accounting` | `accountingReport()` |
| `GET` | `/api/admin/ops/accounting/export` | `exportAccountingCsv()` |
| `GET` | `/api/admin/ops/markup-settings` | `getMarkupSettings()` |
| `PUT` | `/api/admin/ops/markup-settings` | `saveMarkupSettings()` |
| `PUT` | `/api/admin/ops/markup-settings/services/:serviceKey` | `saveServiceMarkup()` |
| `GET` | `/api/admin/ops/daily-report/settings` | `getDailyReportSettings()` |
| `PUT` | `/api/admin/ops/daily-report/settings` | `saveDailyReportSettings()` |
| `GET` | `/api/admin/ops/daily-report/logs` | `listDailyReportLogs()` |
| `POST` | `/api/admin/ops/daily-report/send-now` | `sendDailyReportNow()` |
| `POST` | `/api/admin/ops/verify` | `executeVerification()` |
| `POST` | `/api/admin/ops/additional/submit` | `executeAdditional()` |
| `POST` | `/api/admin/ops/additional/batch` | `executeBatchTracking()` |
| `POST` | `/api/admin/ops/additional/validation/batch` | `executeBatchValidation()` |
| `POST` | `/api/admin/ops/modifications/submit` | `executeModification()` |
| `POST` | `/api/admin/ops/enrolments/submit` | `executeEnrolment()` |

## `AuthController` (18 routes)
| Method | Path | Action |
|---|---|---|
| `POST` | `/api/auth/login` | `login()` |
| `POST` | `/api/auth/register` | `register()` |
| `GET` | `/api/auth/verify-email` | `verifyEmail()` |
| `POST` | `/api/auth/verify-email` | `verifyEmail()` |
| `POST` | `/api/auth/resend-verification` | `resendVerification()` |
| `POST` | `/api/auth/forgot-password` | `forgotPassword()` |
| `POST` | `/api/auth/resend-otp` | `resendOtp()` |
| `POST` | `/api/auth/verify-otp` | `verifyOtp()` |
| `POST` | `/api/auth/reset-password` | `resetPassword()` |
| `GET` | `/api/auth/me` | `me()` |
| `PUT` | `/api/auth/profile` | `updateProfile()` |
| `POST` | `/api/auth/change-password` | `changePassword()` |
| `POST` | `/api/auth/complete-required-password-reset` | `completeRequiredPasswordReset()` |
| `POST` | `/api/auth/set-pin` | `setPin()` |
| `POST` | `/api/auth/verify-pin` | `verifyPin()` |
| `PUT` | `/api/customer/profile` | `updateProfile()` |
| `PUT` | `/api/customer/password` | `changePassword()` |
| `POST` | `/api/customer/verify-pin` | `verifyPin()` |

## `CmsController` (20 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/cms/public-data` | `publicData()` |
| `GET` | `/api/cms/public-content` | `publicData()` |
| `GET` | `/api/cms/public` | `publicData()` |
| `GET` | `/api/cms/admin` | `adminData()` |
| `POST` | `/api/cms/branding` | `updateBranding()` |
| `PUT` | `/api/cms/branding` | `updateBranding()` |
| `POST` | `/api/cms/sections` | `updateSections()` |
| `PUT` | `/api/cms/sections` | `updateSections()` |
| `POST` | `/api/cms/visibility` | `updateVisibility()` |
| `PUT` | `/api/cms/visibility` | `updateVisibility()` |
| `PUT` | `/api/cms/page-visibility` | `updateVisibility()` |
| `POST` | `/api/cms/announcements` | `saveAnnouncement()` |
| `PUT` | `/api/cms/announcements/:id` | `updateAnnouncement()` |
| `DELETE` | `/api/cms/announcements/:id` | `deleteAnnouncement()` |
| `POST` | `/api/cms/faqs` | `saveFaq()` |
| `PUT` | `/api/cms/faqs/:id` | `updateFaq()` |
| `DELETE` | `/api/cms/faqs/:id` | `deleteFaq()` |
| `POST` | `/api/cms/navigation` | `updateNavigation()` |
| `PUT` | `/api/cms/navigation` | `updateNavigation()` |
| `POST` | `/api/cms/contact` | `contact()` |

## `CustomerController` (30 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/customer/dashboard` | `dashboard()` |
| `GET` | `/api/customer/summary` | `summary()` |
| `GET` | `/api/dashboard/config` | `dashboardConfig()` |
| `PUT` | `/api/customer/pin` | `updatePin()` |
| `PUT` | `/api/customer/preferences` | `updatePreferences()` |
| `POST` | `/api/customer/kyc` | `submitKyc()` |
| `POST` | `/api/customer/kyc-submit` | `submitKyc()` |
| `GET` | `/api/customer/notifications` | `notifications()` |
| `POST` | `/api/customer/notifications/:id/read` | `markNotificationRead()` |
| `PUT` | `/api/customer/notifications/:id/read` | `markNotificationRead()` |
| `PUT` | `/api/customer/notifications/read-all` | `markAllNotificationsRead()` |
| `GET` | `/api/push/vapid-public-key` | `pushVapidPublicKey()` |
| `POST` | `/api/customer/push/subscribe` | `pushSubscribe()` |
| `POST` | `/api/customer/push/unsubscribe` | `pushUnsubscribe()` |
| `GET` | `/api/customer/push/status` | `pushStatus()` |
| `POST` | `/api/customer/push/test` | `pushTest()` |
| `POST` | `/api/customer/upload` | `uploadDocument()` |
| `GET` | `/api/customer/document/:id` | `getDocument()` |
| `POST` | `/api/customer/avatar` | `uploadAvatar()` |
| `GET` | `/api/customer/avatar/:filename` | `serveAvatar()` |
| `GET` | `/api/customer/store` | `storeItems()` |
| `POST` | `/api/customer/store/waitlist` | `subscribeStoreWaitlist()` |
| `GET` | `/api/customer/reports` | `reports()` |
| `POST` | `/api/customer/reports/notify` | `subscribeReportsNotify()` |
| `GET` | `/api/customer/messages` | `messages()` |
| `PUT` | `/api/customer/messages/:id/read` | `markMessageRead()` |
| `GET` | `/api/kyc/status` | `kycStatus()` |
| `POST` | `/api/kyc/submit` | `submitKycFull()` |
| `POST` | `/api/kyc/authorize-purchase` | `authorizePurchase()` |
| `GET` | `/api/kyc/virtual-account` | `virtualAccount()` |

## `EnrolmentController` (27 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/enrolments/services` | `services()` |
| `POST` | `/api/enrolments/upload-document` | `uploadDocument()` |
| `GET` | `/api/enrolments/document/:id` | `getDocument()` |
| `GET` | `/api/enrolments/sample/:id` | `getSampleDocument()` |
| `POST` | `/api/enrolments/submit` | `submit()` |
| `GET` | `/api/enrolments/history` | `history()` |
| `GET` | `/api/enrolments/:id/status` | `orderStatus()` |
| `GET` | `/api/enrolments/:id/result-document` | `downloadResultDocument()` |
| `POST` | `/api/enrolments/:id/poll` | `pollStatus()` |
| `POST` | `/api/enrolments/:id/submit-info` | `submitAdditionalInfo()` |
| `POST` | `/api/enrolments/:id/submit-additional-info` | `submitAdditionalInfo()` |
| `POST` | `/api/enrolments/webhook` | `webhook()` |
| `GET` | `/api/admin/enrolments` | `adminList()` |
| `GET` | `/api/admin/enrolments/staff` | `adminStaffList()` |
| `GET` | `/api/admin/enrolments/services` | `adminServices()` |
| `PUT` | `/api/admin/enrolments/services/:key` | `adminUpdateService()` |
| `POST` | `/api/admin/enrolments/services/:key/sample` | `adminUploadSample()` |
| `DELETE` | `/api/admin/enrolments/samples/:id` | `adminDeleteSample()` |
| `POST` | `/api/admin/enrolments/sync-catalog` | `adminSyncCatalog()` |
| `GET` | `/api/admin/enrolments/:id` | `adminDetail()` |
| `POST` | `/api/admin/enrolments/:id/poll` | `adminPollStatus()` |
| `POST` | `/api/admin/enrolments/:id/retry-result` | `adminRetryResultFetch()` |
| `POST` | `/api/admin/enrolments/:id/result-document` | `adminUploadResultDocument()` |
| `POST` | `/api/admin/enrolments/:id/update` | `adminUpdateOrder()` |
| `POST` | `/api/admin/enrolments/:id/assign` | `adminAssign()` |
| `POST` | `/api/admin/enrolments/:id/checklist` | `adminUpdateChecklist()` |
| `POST` | `/api/admin/enrolments/:id/review-info` | `adminReviewInfo()` |

## `HacosAiController` (36 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/ai-employees` | `listAiEmployees()` |
| `POST` | `/api/v1/hacos/ai-employees` | `saveAiEmployee()` |
| `GET` | `/api/v1/hacos/ai-employees/:id` | `getAiEmployeeDetail()` |
| `PUT` | `/api/v1/hacos/ai-employees/:id` | `saveAiEmployee()` |
| `PATCH` | `/api/v1/hacos/ai-employees/:id/status` | `transitionAiEmployeeStatus()` |
| `POST` | `/api/v1/hacos/ai-employees/:id/status` | `transitionAiEmployeeStatus()` |
| `POST` | `/api/v1/hacos/ai-employees/:id/permissions` | `setAiPermission()` |
| `POST` | `/api/v1/hacos/ai-employees/:id/run` | `runControlledTask()` |
| `GET` | `/api/v1/hacos/ai-employees/:id/tools` | `listEmployeeTools()` |
| `POST` | `/api/v1/hacos/ai-employees/:id/tools` | `assignEmployeeTool()` |
| `GET` | `/api/v1/hacos/ai-task-runs` | `listTaskRuns()` |
| `GET` | `/api/v1/hacos/providers` | `listProviders()` |
| `POST` | `/api/v1/hacos/providers` | `saveProvider()` |
| `PUT` | `/api/v1/hacos/providers/:id` | `saveProvider()` |
| `POST` | `/api/v1/hacos/providers/:id/health-test` | `testProviderHealth()` |
| `GET` | `/api/v1/hacos/models` | `listModels()` |
| `GET` | `/api/v1/hacos/models/:id` | `getModelDetail()` |
| `POST` | `/api/v1/hacos/models` | `saveModel()` |
| `PUT` | `/api/v1/hacos/models/:id` | `saveModel()` |
| `POST` | `/api/v1/hacos/models/:id/health-test` | `testModelHealth()` |
| `POST` | `/api/v1/hacos/models/:id/verify-capabilities` | `verifyModelCapabilities()` |
| `GET` | `/api/v1/hacos/routing-rules` | `listRoutingRules()` |
| `POST` | `/api/v1/hacos/routing-rules` | `saveRoutingRule()` |
| `PUT` | `/api/v1/hacos/routing-rules/:id` | `saveRoutingRule()` |
| `DELETE` | `/api/v1/hacos/routing-rules/:id` | `deleteRoutingRule()` |
| `POST` | `/api/v1/hacos/routing/simulate` | `simulateRouting()` |
| `GET` | `/api/v1/hacos/model-policies` | `listModelPolicies()` |
| `POST` | `/api/v1/hacos/model-policies` | `saveModelPolicy()` |
| `GET` | `/api/v1/hacos/gateway/adapters` | `listGatewayAdapters()` |
| `GET` | `/api/v1/hacos/gateway/jobs` | `listGatewayJobs()` |
| `POST` | `/api/v1/hacos/gateway/execute` | `executeGateway()` |
| `POST` | `/api/v1/hacos/gateway/poll` | `pollGatewayTask()` |
| `GET` | `/api/v1/hacos/tools` | `listTools()` |
| `POST` | `/api/v1/hacos/tools` | `saveTool()` |
| `PUT` | `/api/v1/hacos/tools/:id` | `saveTool()` |
| `GET` | `/api/v1/hacos/tool-logs` | `listToolLogs()` |

## `HacosApiOpsController` (12 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/api-ops/overview` | `dashboardOverview()` |
| `POST` | `/api/v1/hacos/api-ops/scan` | `runScan()` |
| `GET` | `/api/v1/hacos/api-ops/incidents/:id` | `getIncident()` |
| `POST` | `/api/v1/hacos/api-ops/incidents/:id/repair` | `executeRepair()` |
| `GET` | `/api/v1/hacos/developer-pricing` | `listDeveloperPricing()` |
| `PUT` | `/api/v1/hacos/developer-pricing/:id` | `updateDeveloperPricing()` |
| `GET` | `/api/developer-portal/webhooks` | `listMyWebhooks()` |
| `POST` | `/api/developer-portal/webhooks` | `createMyWebhook()` |
| `PUT` | `/api/developer-portal/webhooks/:id` | `updateMyWebhook()` |
| `POST` | `/api/developer-portal/webhook-deliveries/:id/retry` | `retryMyWebhookDelivery()` |
| `GET` | `/api/developer-portal/incidents` | `listMyIncidents()` |
| `POST` | `/api/developer-portal/incidents` | `submitMyIncident()` |

## `HacosBillingCommercialController` (7 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/commercial-billing/overview` | `adminOverview()` |
| `POST` | `/api/v1/hacos/commercial-billing/plans` | `savePlan()` |
| `PUT` | `/api/v1/hacos/commercial-billing/plans/:id` | `savePlan()` |
| `POST` | `/api/v1/hacos/commercial-billing/subscriptions` | `assignSubscription()` |
| `POST` | `/api/v1/hacos/commercial-billing/usage` | `recordUsage()` |
| `POST` | `/api/v1/hacos/commercial-billing/invoices` | `generateInvoice()` |
| `GET` | `/api/developer-portal/billing` | `customerBillingSummary()` |

## `HacosCommandCentreController` (24 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/command-centre/overview` | `overview()` |
| `GET` | `/api/v1/hacos/command-centre/threads` | `listThreads()` |
| `POST` | `/api/v1/hacos/command-centre/threads` | `createThread()` |
| `GET` | `/api/v1/hacos/command-centre/threads/:id/messages` | `getThreadMessages()` |
| `POST` | `/api/v1/hacos/command-centre/threads/:id/messages` | `sendMessage()` |
| `POST` | `/api/v1/hacos/command-centre/threads/:id/messages/stream` | `sendMessageStream()` |
| `POST` | `/api/v1/hacos/command-centre/threads/:id/attachments` | `uploadAttachments()` |
| `GET` | `/api/v1/hacos/command-centre/attachments/:id/download` | `downloadAttachment()` |
| `DELETE` | `/api/v1/hacos/command-centre/attachments/:id` | `deleteAttachment()` |
| `POST` | `/api/v1/hacos/command-centre/threads/:id/link-preview` | `previewLink()` |
| `POST` | `/api/v1/hacos/command-centre/threads/:id/transcribe` | `transcribeAudio()` |
| `GET` | `/api/v1/hacos/command-centre/briefs` | `listBriefs()` |
| `POST` | `/api/v1/hacos/command-centre/briefs/generate` | `generateBrief()` |
| `GET` | `/api/v1/hacos/command-centre/reports` | `listReports()` |
| `POST` | `/api/v1/hacos/command-centre/reports` | `submitReport()` |
| `GET` | `/api/v1/hacos/command-centre/tasks` | `listTasks()` |
| `POST` | `/api/v1/hacos/command-centre/tasks` | `createTask()` |
| `PATCH` | `/api/v1/hacos/command-centre/tasks/:id/status` | `updateTaskStatus()` |
| `POST` | `/api/v1/hacos/command-centre/tasks/:id/status` | `updateTaskStatus()` |
| `POST` | `/api/v1/hacos/command-centre/tasks/:id/escalate` | `escalateTask()` |
| `GET` | `/api/v1/hacos/command-centre/decisions` | `listDecisions()` |
| `POST` | `/api/v1/hacos/command-centre/decisions` | `recordDecision()` |
| `GET` | `/api/v1/hacos/command-centre/alerts` | `listAlerts()` |
| `POST` | `/api/v1/hacos/command-centre/alerts/:id/ack` | `acknowledgeAlert()` |

## `HacosCommercialController` (16 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/commercial/overview` | `overview()` |
| `PUT` | `/api/v1/hacos/commercial/authorizations` | `updateAuthorizations()` |
| `POST` | `/api/v1/hacos/commercial/providers/:id/sync-catalogue` | `syncProviderCatalogue()` |
| `POST` | `/api/v1/hacos/commercial/providers/:id/discover-models` | `discoverProviderModels()` |
| `GET` | `/api/v1/hacos/commercial/models/:id/cost-snapshots` | `listModelCostSnapshots()` |
| `POST` | `/api/v1/hacos/commercial/models/:id/cost-snapshots` | `recordCostSnapshot()` |
| `POST` | `/api/v1/hacos/commercial/staff-assignments` | `saveStaffAssignment()` |
| `PUT` | `/api/v1/hacos/commercial/staff-assignments/:id` | `saveStaffAssignment()` |
| `POST` | `/api/v1/hacos/commercial/services` | `saveService()` |
| `PUT` | `/api/v1/hacos/commercial/services/:id` | `saveService()` |
| `POST` | `/api/v1/hacos/commercial/customer-overrides` | `saveCustomerOverride()` |
| `POST` | `/api/v1/hacos/commercial/api-accounts` | `saveApiAccount()` |
| `PUT` | `/api/v1/hacos/commercial/api-accounts/:id` | `saveApiAccount()` |
| `POST` | `/api/v1/hacos/commercial/api-accounts/:id/keys` | `issueApiKey()` |
| `DELETE` | `/api/v1/hacos/commercial/api-keys/:id` | `revokeApiKey()` |
| `POST` | `/api/v1/hacos/commercial/usage/execute` | `executeUsage()` |

## `HacosController` (10 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/access-context` | `accessContext()` |
| `GET` | `/api/v1/hacos/overview` | `overview()` |
| `GET` | `/api/v1/hacos/organization` | `organization()` |
| `GET` | `/api/v1/hacos/departments/:code` | `departmentDetail()` |
| `PUT` | `/api/v1/hacos/departments/:code` | `updateDepartment()` |
| `POST` | `/api/v1/hacos/organization/scopes` | `assignScope()` |
| `DELETE` | `/api/v1/hacos/organization/scopes/:id` | `revokeScope()` |
| `GET` | `/api/v1/hacos/settings` | `settings()` |
| `PUT` | `/api/v1/hacos/settings/flags` | `updateFlags()` |
| `GET` | `/api/v1/hacos/audit` | `audit()` |

## `HacosCredentialAccessController` (8 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/identity/credentials/overview` | `overview()` |
| `GET` | `/api/v1/hacos/identity/credentials/references` | `references()` |
| `POST` | `/api/v1/hacos/identity/credentials/requests` | `createRequest()` |
| `POST` | `/api/v1/hacos/identity/credentials/requests/:id/decide` | `decideRequest()` |
| `POST` | `/api/v1/hacos/identity/credentials/grants` | `assignGrant()` |
| `POST` | `/api/v1/hacos/identity/credentials/grants/:id/revoke` | `revokeGrant()` |
| `POST` | `/api/v1/hacos/identity/credentials/execute` | `execute()` |
| `GET` | `/api/v1/hacos/identity/credentials/history` | `history()` |

## `HacosCustomerServiceController` (5 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/customer-service/overview` | `overview()` |
| `POST` | `/api/v1/hacos/customer-service/triage` | `triage()` |
| `POST` | `/api/v1/hacos/customer-service/drafts` | `createDraft()` |
| `POST` | `/api/v1/hacos/customer-service/drafts/:id/approve` | `approveDraft()` |
| `POST` | `/api/v1/hacos/customer-service/escalations` | `escalate()` |

## `HacosDepartmentWorkflowController` (6 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/workflows/overview` | `overview()` |
| `GET` | `/api/v1/hacos/position-templates` | `listTemplates()` |
| `POST` | `/api/v1/hacos/position-templates/:code/instantiate` | `instantiateTemplate()` |
| `POST` | `/api/v1/hacos/workflows` | `createWorkflow()` |
| `POST` | `/api/v1/hacos/workflows/:id/runs` | `startRun()` |
| `POST` | `/api/v1/hacos/workflow-runs/:id/advance` | `advanceRun()` |

## `HacosDevPortalController` (7 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/public/openapi.json` | `openApiSpec()` |
| `GET` | `/api/developer-portal/overview` | `overview()` |
| `PUT` | `/api/developer-portal/profile` | `saveProfile()` |
| `POST` | `/api/developer-portal/apps` | `createApp()` |
| `POST` | `/api/developer-portal/keys` | `issueOrRotateKey()` |
| `DELETE` | `/api/developer-portal/keys/:id` | `revokeKey()` |
| `POST` | `/api/developer-portal/feedback` | `submitFeedback()` |

## `HacosDeveloperController` (21 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/developer/overview` | `overview()` |
| `GET` | `/api/v1/hacos/developer/source-search` | `sourceSearch()` |
| `GET` | `/api/v1/hacos/developer/intelligence` | `intelligence()` |
| `POST` | `/api/v1/hacos/developer/intelligence/query` | `queryIntelligence()` |
| `GET` | `/api/v1/hacos/developer/roles` | `listRoles()` |
| `PUT` | `/api/v1/hacos/developer/roles/:code` | `updateRole()` |
| `PATCH` | `/api/v1/hacos/developer/roles/:code` | `updateRole()` |
| `GET` | `/api/v1/hacos/developer/repositories` | `listRepositories()` |
| `POST` | `/api/v1/hacos/developer/repositories` | `saveRepository()` |
| `POST` | `/api/v1/hacos/developer/tasks` | `createTask()` |
| `POST` | `/api/v1/hacos/developer/tasks/:id/step` | `advanceTaskStep()` |
| `GET` | `/api/v1/hacos/developer/change-requests` | `listChangeRequests()` |
| `POST` | `/api/v1/hacos/developer/change-requests` | `createChangeRequest()` |
| `POST` | `/api/v1/hacos/developer/change-requests/:id/transition` | `transitionChangeRequest()` |
| `POST` | `/api/v1/hacos/developer/change-requests/:id/review` | `submitChangeReview()` |
| `POST` | `/api/v1/hacos/developer/change-requests/:id/request-release` | `requestReleaseApproval()` |
| `GET` | `/api/v1/hacos/developer/test-runs` | `listTestRuns()` |
| `POST` | `/api/v1/hacos/developer/test-runs` | `recordTestRun()` |
| `POST` | `/api/v1/hacos/developer/escalations` | `createEscalation()` |
| `PUT` | `/api/v1/hacos/developer/escalations/:id` | `updateEscalation()` |
| `POST` | `/api/v1/hacos/developer/audit/run` | `runAudit()` |

## `HacosFinanceController` (5 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/finance/overview` | `overview()` |
| `POST` | `/api/v1/hacos/finance/reconcile` | `runReconciliation()` |
| `POST` | `/api/v1/hacos/finance/discrepancies/:id/link-task` | `linkTask()` |
| `POST` | `/api/v1/hacos/finance/proposals` | `proposeCorrection()` |
| `POST` | `/api/v1/hacos/finance/briefs/generate` | `generateBrief()` |

## `HacosGovernanceController` (18 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/approvals` | `listApprovals()` |
| `POST` | `/api/v1/hacos/approvals` | `createApproval()` |
| `POST` | `/api/v1/hacos/approvals/interpret-decision` | `interpretApprovalDecision()` |
| `POST` | `/api/v1/hacos/approvals/:id/decide` | `decideApproval()` |
| `POST` | `/api/v1/hacos/approvals/:id/clarify` | `clarifyApproval()` |
| `POST` | `/api/v1/hacos/approvals/:id/respond-clarification` | `respondApprovalClarification()` |
| `POST` | `/api/v1/hacos/approvals/:id/cancel` | `cancelApproval()` |
| `POST` | `/api/v1/hacos/approvals/:id/execute` | `executeApproval()` |
| `GET` | `/api/v1/hacos/approvals/:id/history` | `approvalHistory()` |
| `GET` | `/api/v1/hacos/budgets` | `listBudgets()` |
| `POST` | `/api/v1/hacos/budgets` | `saveBudget()` |
| `PUT` | `/api/v1/hacos/budgets/:id` | `saveBudget()` |
| `POST` | `/api/v1/hacos/budgets/:id/request-increase` | `requestBudgetIncrease()` |
| `GET` | `/api/v1/hacos/budgets/alerts` | `listBudgetAlerts()` |
| `POST` | `/api/v1/hacos/budgets/alerts/:id/ack` | `acknowledgeBudgetAlert()` |
| `GET` | `/api/v1/hacos/usage-logs` | `listUsageLogs()` |
| `POST` | `/api/v1/hacos/usage-logs/:id/reconcile` | `reconcileUsageCost()` |
| `GET` | `/api/v1/hacos/performance` | `performanceMetrics()` |

## `HacosIdentityController` (14 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/identity/directory` | `directory()` |
| `GET` | `/api/v1/hacos/identity/users/:id` | `inspectUser()` |
| `POST` | `/api/v1/hacos/identity/ceo/appoint` | `appointCeo()` |
| `DELETE` | `/api/v1/hacos/identity/ceo/:id` | `revokeCeo()` |
| `POST` | `/api/v1/hacos/identity/roles` | `assignRole()` |
| `DELETE` | `/api/v1/hacos/identity/roles/:id` | `revokeRole()` |
| `POST` | `/api/v1/hacos/identity/permissions` | `setPermissionOverride()` |
| `DELETE` | `/api/v1/hacos/identity/permissions/:id` | `revokePermissionOverride()` |
| `POST` | `/api/v1/hacos/identity/ai-identities` | `registerAiIdentity()` |
| `GET` | `/api/v1/hacos/identity/sessions` | `sessions()` |
| `DELETE` | `/api/v1/hacos/identity/sessions/:id` | `revokeSession()` |
| `POST` | `/api/v1/hacos/identity/users/:id/revoke-sessions` | `revokeUserSessions()` |
| `PUT` | `/api/v1/hacos/identity/session-policy` | `updateSessionPolicy()` |
| `GET` | `/api/v1/hacos/identity/history` | `history()` |

## `HacosIntegrationsController` (13 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/integrations/overview` | `overview()` |
| `PATCH` | `/api/v1/hacos/integrations/adapters/:key` | `toggleAdapter()` |
| `POST` | `/api/v1/hacos/integrations/adapters/:key/snapshot` | `captureSnapshot()` |
| `POST` | `/api/v1/hacos/integrations/proposals` | `proposeAction()` |
| `GET` | `/api/v1/hacos/integrations/outbound/overview` | `outboundOverview()` |
| `POST` | `/api/v1/hacos/integrations/outbound/providers` | `saveOutboundProvider()` |
| `PUT` | `/api/v1/hacos/integrations/outbound/providers/:key` | `saveOutboundProvider()` |
| `POST` | `/api/v1/hacos/integrations/outbound/providers/:key/credentials/rotate` | `rotateOutboundCredentials()` |
| `POST` | `/api/v1/hacos/integrations/outbound/providers/:key/credentials/revoke` | `revokeOutboundCredentials()` |
| `POST` | `/api/v1/hacos/integrations/outbound/providers/:key/health-test` | `testOutboundProviderHealth()` |
| `POST` | `/api/v1/hacos/integrations/outbound/providers/:key/circuit-reset` | `resetOutboundCircuit()` |
| `POST` | `/api/v1/hacos/integrations/outbound/routes` | `saveOutboundRoute()` |
| `POST` | `/api/v1/hacos/integrations/outbound/execute` | `executeOutbound()` |

## `HacosKnowledgeController` (19 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/knowledge/overview` | `overview()` |
| `GET` | `/api/v1/hacos/knowledge/documents` | `listDocuments()` |
| `POST` | `/api/v1/hacos/knowledge/documents` | `createDocument()` |
| `GET` | `/api/v1/hacos/knowledge/documents/:id` | `getDocumentDetail()` |
| `POST` | `/api/v1/hacos/knowledge/documents/:id/versions` | `createVersion()` |
| `POST` | `/api/v1/hacos/knowledge/documents/:id/submit` | `submitDocument()` |
| `POST` | `/api/v1/hacos/knowledge/documents/:id/publish` | `publishDocument()` |
| `POST` | `/api/v1/hacos/knowledge/documents/:id/archive` | `archiveDocument()` |
| `POST` | `/api/v1/hacos/knowledge/retrieve` | `retrieve()` |
| `POST` | `/api/v1/hacos/knowledge/scan-freshness` | `scanFreshness()` |
| `POST` | `/api/v1/hacos/knowledge/conflicts/:id/resolve` | `resolveConflict()` |
| `GET` | `/api/v1/hacos/knowledge/learning` | `listLearning()` |
| `POST` | `/api/v1/hacos/knowledge/learning` | `captureLearning()` |
| `POST` | `/api/v1/hacos/knowledge/learning/distill` | `distillLearning()` |
| `POST` | `/api/v1/hacos/knowledge/learning/:id/review` | `reviewLearning()` |
| `POST` | `/api/v1/hacos/knowledge/learning/:id/withdraw` | `withdrawLearning()` |
| `POST` | `/api/v1/hacos/knowledge/learning/:id/feedback` | `learningFeedback()` |
| `GET` | `/api/v1/hacos/knowledge/customer-portal` | `publicPortal()` |
| `GET` | `/api/v1/knowledge/public` | `publicPortal()` |

## `HacosOperationsController` (9 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/operations/overview` | `overview()` |
| `POST` | `/api/v1/hacos/operations/incidents` | `saveIncident()` |
| `PUT` | `/api/v1/hacos/operations/incidents/:id` | `saveIncident()` |
| `POST` | `/api/v1/hacos/operations/postmortems` | `createPostmortem()` |
| `POST` | `/api/v1/hacos/operations/changes` | `createChange()` |
| `POST` | `/api/v1/hacos/operations/changes/:id/transition` | `transitionChange()` |
| `POST` | `/api/v1/hacos/operations/releases` | `saveRelease()` |
| `POST` | `/api/v1/hacos/operations/reviews` | `saveReview()` |
| `POST` | `/api/v1/hacos/operations/reviews/:id/complete` | `completeReview()` |

## `HacosOrgController` (12 routes)
| Method | Path | Action |
|---|---|---|
| `POST` | `/api/v1/hacos/org/departments` | `createDepartment()` |
| `PUT` | `/api/v1/hacos/org/departments/:code` | `updateDepartmentFull()` |
| `GET` | `/api/v1/hacos/org/positions` | `listPositions()` |
| `POST` | `/api/v1/hacos/org/positions` | `savePosition()` |
| `PUT` | `/api/v1/hacos/org/positions/:id` | `savePosition()` |
| `GET` | `/api/v1/hacos/org/human-employees` | `listHumanEmployees()` |
| `POST` | `/api/v1/hacos/org/human-employees` | `saveHumanEmployee()` |
| `PUT` | `/api/v1/hacos/org/human-employees/:id` | `saveHumanEmployee()` |
| `PATCH` | `/api/v1/hacos/org/human-employees/:id/status` | `updateHumanEmployeeStatus()` |
| `POST` | `/api/v1/hacos/org/human-employees/:id/status` | `updateHumanEmployeeStatus()` |
| `POST` | `/api/v1/hacos/org/transfers` | `transferEmployee()` |
| `GET` | `/api/v1/hacos/org/chart` | `orgChart()` |

## `HacosReportingAutomationController` (12 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/reporting/overview` | `overview()` |
| `POST` | `/api/v1/hacos/reporting/definitions` | `saveDefinition()` |
| `PUT` | `/api/v1/hacos/reporting/definitions/:id` | `saveDefinition()` |
| `POST` | `/api/v1/hacos/reporting/reports/generate` | `generateReport()` |
| `GET` | `/api/v1/hacos/reporting/reports/:id/export` | `exportReport()` |
| `POST` | `/api/v1/hacos/reporting/schedules` | `saveSchedule()` |
| `PUT` | `/api/v1/hacos/reporting/schedules/:id` | `saveSchedule()` |
| `POST` | `/api/v1/hacos/reporting/schedules/:id/run` | `runSchedule()` |
| `POST` | `/api/v1/hacos/reporting/workflows` | `saveWorkflow()` |
| `PUT` | `/api/v1/hacos/reporting/workflows/:id` | `saveWorkflow()` |
| `POST` | `/api/v1/hacos/reporting/workflows/:id/execute` | `executeWorkflow()` |
| `POST` | `/api/v1/hacos/reporting/dead-letters/:id/replay` | `replayDeadLetter()` |

## `HacosResilienceController` (5 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/resilience/overview` | `overview()` |
| `PUT` | `/api/v1/hacos/resilience/policies` | `updatePolicies()` |
| `POST` | `/api/v1/hacos/resilience/circuit-breakers/:providerId/transition` | `transitionCircuitBreaker()` |
| `POST` | `/api/v1/hacos/resilience/drills` | `runDrill()` |
| `POST` | `/api/v1/hacos/resilience/benchmarks` | `recordBenchmark()` |

## `HacosScaleMultiTenantController` (13 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/platform/overview` | `overview()` |
| `POST` | `/api/v1/hacos/platform/tenants` | `saveTenant()` |
| `PUT` | `/api/v1/hacos/platform/tenants/:id` | `saveTenant()` |
| `POST` | `/api/v1/hacos/platform/memberships` | `assignMembership()` |
| `POST` | `/api/v1/hacos/platform/countries` | `saveCountry()` |
| `PUT` | `/api/v1/hacos/platform/countries/:code` | `saveCountry()` |
| `POST` | `/api/v1/hacos/platform/pricing` | `savePricing()` |
| `POST` | `/api/v1/hacos/platform/contracts` | `saveContract()` |
| `PUT` | `/api/v1/hacos/platform/contracts/:id` | `saveContract()` |
| `POST` | `/api/v1/hacos/platform/mobile-devices/:id/revoke` | `revokeMobileDevice()` |
| `GET` | `/api/v1/mobile/v1/bootstrap` | `mobileBootstrap()` |
| `POST` | `/api/v1/mobile/v1/devices/register` | `registerMobileDevice()` |
| `POST` | `/api/v1/mobile/v1/devices/:id/revoke` | `revokeMobileDevice()` |

## `HacosSecurityComplianceController` (10 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/security/overview` | `overview()` |
| `POST` | `/api/v1/hacos/security/scan-sanitize` | `sanitizeScan()` |
| `POST` | `/api/v1/hacos/security/privacy-flows` | `savePrivacyFlow()` |
| `PUT` | `/api/v1/hacos/security/privacy-flows/:id` | `savePrivacyFlow()` |
| `POST` | `/api/v1/hacos/security/compliance-evidence` | `saveComplianceEvidence()` |
| `PUT` | `/api/v1/hacos/security/compliance-evidence/:id` | `saveComplianceEvidence()` |
| `POST` | `/api/v1/hacos/security/access-reviews` | `createAccessReview()` |
| `POST` | `/api/v1/hacos/security/dsar-export` | `dsarExport()` |
| `POST` | `/api/v1/hacos/security/retention-requests` | `createRetentionRequest()` |
| `POST` | `/api/v1/hacos/security/events/:id/resolve` | `resolveSecurityEvent()` |

## `HacosTaskProjectController` (12 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/hacos/projects/overview` | `overview()` |
| `GET` | `/api/v1/hacos/projects` | `listProjects()` |
| `POST` | `/api/v1/hacos/projects` | `createProject()` |
| `GET` | `/api/v1/hacos/project-tasks` | `listTasks()` |
| `POST` | `/api/v1/hacos/project-tasks` | `createTask()` |
| `POST` | `/api/v1/hacos/project-tasks/orchestrate` | `orchestrate()` |
| `POST` | `/api/v1/hacos/project-tasks/:id/assign` | `assignTask()` |
| `POST` | `/api/v1/hacos/project-tasks/:id/dependencies` | `addDependency()` |
| `PATCH` | `/api/v1/hacos/project-tasks/:id/status` | `transitionTask()` |
| `POST` | `/api/v1/hacos/project-tasks/:id/status` | `transitionTask()` |
| `POST` | `/api/v1/hacos/project-tasks/:id/execute` | `executeAiRun()` |
| `POST` | `/api/v1/hacos/project-tasks/:id/comments` | `addComment()` |

## `HambakManualController` (29 routes)
| Method | Path | Action |
|---|---|---|
| `POST` | `/api/manual-orders/:domain/:id/cancel` | `cancelOrderCustomer()` |
| `GET` | `/api/admin/routing/services` | `routingServices()` |
| `PUT` | `/api/admin/routing/services/:key` | `updateServiceRouting()` |
| `GET` | `/api/admin/routing/audit-logs` | `routingAuditLogs()` |
| `GET` | `/api/admin/routing/provider-mappings` | `providerMappings()` |
| `POST` | `/api/admin/routing/provider-mappings` | `createProviderMapping()` |
| `PUT` | `/api/admin/routing/provider-mappings/:id` | `updateProviderMapping()` |
| `DELETE` | `/api/admin/routing/provider-mappings/:id` | `deleteProviderMapping()` |
| `GET` | `/api/admin/manual-costs` | `manualCosts()` |
| `PUT` | `/api/admin/manual-costs/:key` | `updateManualCost()` |
| `GET` | `/api/admin/provider-price-audit` | `providerPriceAudit()` |
| `POST` | `/api/admin/provider-price-audit/refresh` | `refreshProviderPriceAudit()` |
| `GET` | `/api/admin/manual-fulfilment/orders` | `orders()` |
| `GET` | `/api/admin/manual-fulfilment/orders/:domain/:id` | `orderDetail()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/claim` | `claimOrder()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/assign` | `assignOrder()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/accept` | `acceptOrder()` |
| `GET` | `/api/admin/manual-fulfilment/orders/:domain/:id/notes` | `listInternalNotes()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/notes` | `addInternalNote()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/checklist` | `updateChecklist()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/request-clarification` | `requestClarification()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/review-clarification` | `reviewClarification()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/status` | `updateStatus()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/upload-result` | `uploadResultDocument()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/verify-result` | `verifyResult()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/approve-completion` | `approveCompletion()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/reject` | `rejectOrder()` |
| `POST` | `/api/admin/manual-fulfilment/orders/:domain/:id/cancel` | `cancelOrderAdmin()` |
| `GET` | `/api/admin/manual-fulfilment/orders/:domain/:id/history` | `orderHistory()` |

## `ModificationController` (27 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/modifications/services` | `services()` |
| `GET` | `/api/modifications/bvn-types` | `bvnTypes()` |
| `POST` | `/api/modifications/upload-document` | `uploadDocument()` |
| `GET` | `/api/modifications/document/:id` | `getDocument()` |
| `POST` | `/api/modifications/submit` | `submit()` |
| `GET` | `/api/modifications/history` | `history()` |
| `GET` | `/api/modifications/:id/status` | `requestStatus()` |
| `GET` | `/api/modifications/:id/result-document` | `downloadResultDocument()` |
| `POST` | `/api/modifications/:id/poll` | `pollStatus()` |
| `POST` | `/api/modifications/:id/submit-info` | `submitAdditionalInfo()` |
| `POST` | `/api/modifications/webhook` | `webhook()` |
| `GET` | `/api/admin/modifications` | `adminList()` |
| `GET` | `/api/admin/modifications/staff` | `adminStaffList()` |
| `GET` | `/api/admin/modifications/services` | `adminServices()` |
| `PUT` | `/api/admin/modifications/services/:key` | `adminUpdateService()` |
| `GET` | `/api/admin/modifications/bvn-types` | `adminBvnTypes()` |
| `POST` | `/api/admin/modifications/bvn-types` | `adminCreateBvnType()` |
| `PUT` | `/api/admin/modifications/bvn-types/:id` | `adminUpdateBvnType()` |
| `POST` | `/api/admin/modifications/sync-catalog` | `adminSyncCatalog()` |
| `GET` | `/api/admin/modifications/:id` | `adminDetail()` |
| `POST` | `/api/admin/modifications/:id/poll` | `adminPollStatus()` |
| `POST` | `/api/admin/modifications/:id/retry-result` | `adminRetryResultFetch()` |
| `POST` | `/api/admin/modifications/:id/result-document` | `adminUploadResultDocument()` |
| `POST` | `/api/admin/modifications/:id/update` | `adminUpdateRequest()` |
| `POST` | `/api/admin/modifications/:id/assign` | `adminAssign()` |
| `POST` | `/api/admin/modifications/:id/checklist` | `adminUpdateChecklist()` |
| `POST` | `/api/admin/modifications/:id/review-info` | `adminReviewInfo()` |

## `NecoNceeController` (61 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/neco/config` | `config()` |
| `GET` | `/api/neco/sessions` | `sessions()` |
| `GET` | `/api/neco/template` | `downloadTemplate()` |
| `POST` | `/api/neco/passport/upload` | `uploadPassport()` |
| `POST` | `/api/neco/upload-passport` | `uploadPassport()` |
| `GET` | `/api/neco/passport/:id` | `streamPassport()` |
| `POST` | `/api/neco/applications/individual` | `createIndividualApplication()` |
| `GET` | `/api/neco/applications` | `listIndividualApplications()` |
| `GET` | `/api/neco/applications/:id/document` | `streamCandidateDocument()` |
| `GET` | `/api/neco/applications/:id/quote` | `quoteIndividualApplication()` |
| `POST` | `/api/neco/applications/:id/pay` | `payIndividualApplication()` |
| `POST` | `/api/neco/applications/:id/cancel` | `cancelIndividualApplication()` |
| `GET` | `/api/neco/applications/:id` | `getApplication()` |
| `PUT` | `/api/neco/applications/:id` | `updateIndividualApplication()` |
| `POST` | `/api/neco/applications/:id/submit` | `submitIndividualApplication()` |
| `GET` | `/api/neco/candidates/:id/document` | `streamCandidateDocument()` |
| `GET` | `/api/neco/payments` | `listPayments()` |
| `GET` | `/api/neco/payments/:reference` | `getPaymentReceipt()` |
| `GET` | `/api/neco/school-profile` | `getSchoolProfile()` |
| `POST` | `/api/neco/school-profile` | `saveSchoolProfile()` |
| `PUT` | `/api/neco/school-profile` | `saveSchoolProfile()` |
| `POST` | `/api/neco/batches` | `createBatch()` |
| `GET` | `/api/neco/batches` | `listBatches()` |
| `POST` | `/api/neco/batches/:id/checkout-quote` | `quoteBatchCheckout()` |
| `POST` | `/api/neco/batches/:id/pay` | `payBatchCheckout()` |
| `POST` | `/api/neco/batches/:id/cancel` | `cancelBatchCheckout()` |
| `GET` | `/api/neco/batches/:id` | `getBatch()` |
| `PUT` | `/api/neco/batches/:id` | `updateBatch()` |
| `DELETE` | `/api/neco/batches/:id` | `deleteBatch()` |
| `POST` | `/api/neco/batches/:id/candidates` | `addBatchCandidates()` |
| `GET` | `/api/neco/batches/:id/candidates` | `listBatchCandidates()` |
| `PUT` | `/api/neco/batches/:id/candidates/:candidateId` | `updateBatchCandidate()` |
| `DELETE` | `/api/neco/batches/:id/candidates/:candidateId` | `deleteBatchCandidate()` |
| `POST` | `/api/neco/batches/:id/import-excel` | `importBatchExcel()` |
| `POST` | `/api/neco/batches/:id/passports/upload` | `uploadBatchPassports()` |
| `GET` | `/api/neco/batches/:id/passports/unmatched` | `listBatchUnmatchedPassports()` |
| `POST` | `/api/neco/batches/:id/passports/assign` | `assignBatchPassport()` |
| `GET` | `/api/neco/batches/:id/report` | `getBatchReport()` |
| `GET` | `/api/neco/batches/:id/photocards-zip` | `downloadBatchPhotocardsZip()` |
| `GET` | `/api/neco/candidates/:id/photocard` | `streamCandidateDocument()` |
| `POST` | `/api/neco/photocards/download-zip` | `downloadMultiPhotocardsZip()` |
| `GET` | `/api/neco/tracking/overview` | `getTrackingOverview()` |
| `GET` | `/api/neco/notifications` | `listNecoNotifications()` |
| `GET` | `/api/admin/neco/sessions` | `adminListSessions()` |
| `POST` | `/api/admin/neco/sessions` | `adminSaveSession()` |
| `PUT` | `/api/admin/neco/sessions/:id` | `adminSaveSession()` |
| `GET` | `/api/admin/neco/unity-colleges` | `adminListUnityColleges()` |
| `POST` | `/api/admin/neco/unity-colleges` | `adminSaveUnityCollege()` |
| `GET` | `/api/admin/neco/exam-centres` | `adminListExamCentres()` |
| `POST` | `/api/admin/neco/exam-centres` | `adminSaveExamCentre()` |
| `GET` | `/api/admin/neco/queue` | `adminListQueue()` |
| `GET` | `/api/admin/neco/batches/:id/export-sheet` | `adminExportBatchSheet()` |
| `GET` | `/api/admin/neco/batches/:id/passports-zip` | `adminDownloadPassportsZip()` |
| `POST` | `/api/admin/neco/batches/:id/quota-reference` | `adminSaveQuotaReference()` |
| `POST` | `/api/admin/neco/batches/:id/approve-completion` | `adminApproveCompletion()` |
| `POST` | `/api/admin/neco/batches/:id/reject` | `adminRejectBatch()` |
| `GET` | `/api/admin/neco/batches/:id` | `adminGetBatchDetail()` |
| `POST` | `/api/admin/neco/candidates/:id/status` | `adminUpdateCandidateStatus()` |
| `POST` | `/api/admin/neco/candidates/:id/upload-photocard` | `adminUploadCandidatePhotocard()` |
| `GET` | `/api/admin/neco/candidates/:id/photocard` | `adminStreamCandidatePhotocard()` |
| `POST` | `/api/admin/neco/candidates/:id/verify-photocard` | `adminVerifyCandidatePhotocard()` |

## `NotificationController` (11 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/admin/notifications/overview` | `overview()` |
| `GET` | `/api/admin/notifications/broadcasts` | `listBroadcasts()` |
| `POST` | `/api/admin/notifications/broadcast` | `sendBroadcast()` |
| `GET` | `/api/admin/notifications/push-stats` | `pushStats()` |
| `POST` | `/api/admin/notifications/push-deliveries/:id/retry` | `retryPushDelivery()` |
| `POST` | `/api/admin/announcements/:id/cancel` | `cancelAnnouncement()` |
| `GET` | `/api/admin/announcements` | `listAnnouncements()` |
| `POST` | `/api/admin/announcements` | `saveAnnouncement()` |
| `PUT` | `/api/admin/announcements/:id` | `saveAnnouncement()` |
| `POST` | `/api/admin/announcements/:id/retry-emails` | `retryAnnouncementEmails()` |
| `DELETE` | `/api/admin/announcements/:id` | `deleteAnnouncement()` |

## `PrintingController` (33 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/printing/catalog` | `catalog()` |
| `POST` | `/api/printing/estimate` | `estimate()` |
| `POST` | `/api/printing/upload` | `uploadFile()` |
| `GET` | `/api/printing/files/:id` | `getFile()` |
| `GET` | `/api/printing/orders` | `orders()` |
| `POST` | `/api/printing/orders` | `createOrder()` |
| `GET` | `/api/printing/orders/:id` | `orderDetail()` |
| `POST` | `/api/printing/orders/:id/quote-response` | `respondQuote()` |
| `POST` | `/api/printing/orders/:id/pay` | `payOrder()` |
| `POST` | `/api/printing/orders/:id/pay/verify` | `verifyPayment()` |
| `POST` | `/api/printing/orders/:id/cancel` | `cancelOrder()` |
| `POST` | `/api/printing/orders/:id/messages` | `sendMessage()` |
| `GET` | `/api/admin/printing/metrics` | `adminMetrics()` |
| `GET` | `/api/admin/printing/orders` | `adminOrders()` |
| `GET` | `/api/admin/printing/orders/:id` | `adminOrderDetail()` |
| `POST` | `/api/admin/printing/orders/:id/quote` | `adminSendQuote()` |
| `POST` | `/api/admin/printing/orders/:id/status` | `adminUpdateStatus()` |
| `POST` | `/api/admin/printing/orders/:id/assign` | `adminAssignStaff()` |
| `POST` | `/api/admin/printing/orders/:id/confirm-dispatch` | `adminConfirmDispatch()` |
| `POST` | `/api/admin/printing/orders/:id/payments` | `adminRecordPayment()` |
| `POST` | `/api/admin/printing/orders/:id/messages` | `adminSendMessage()` |
| `GET` | `/api/admin/printing/payments` | `adminListPayments()` |
| `POST` | `/api/admin/printing/payments/:pid/review` | `adminReviewPayment()` |
| `GET` | `/api/admin/printing/reports` | `adminReports()` |
| `GET` | `/api/admin/printing/staff-list` | `adminStaffList()` |
| `GET` | `/api/admin/printing/categories` | `adminCategories()` |
| `POST` | `/api/admin/printing/categories` | `adminSaveCategory()` |
| `PUT` | `/api/admin/printing/categories/:id` | `adminSaveCategory()` |
| `GET` | `/api/admin/printing/delivery-zones` | `adminDeliveryZones()` |
| `POST` | `/api/admin/printing/delivery-zones` | `adminSaveDeliveryZone()` |
| `PUT` | `/api/admin/printing/delivery-zones/:id` | `adminSaveDeliveryZone()` |
| `GET` | `/api/admin/printing/settings` | `adminSettings()` |
| `PUT` | `/api/admin/printing/settings` | `adminSettings()` |

## `PublicApiGatewayController` (20 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/v1/public/health` | `publicHealth()` |
| `GET` | `/api/v1/public/services` | `handlePublicDispatch()` |
| `GET` | `/api/v1/public/pricing` | `handlePublicDispatch()` |
| `GET` | `/api/v1/public/account` | `handlePublicDispatch()` |
| `GET` | `/api/v1/public/transactions/:reference` | `handlePublicDispatch()` |
| `GET` | `/api/v1/public/telecom/plans` | `handlePublicDispatch()` |
| `POST` | `/api/v1/public/telecom/airtime` | `handlePublicDispatch()` |
| `POST` | `/api/v1/public/telecom/data` | `handlePublicDispatch()` |
| `GET` | `/api/v1/public/cable/packages` | `handlePublicDispatch()` |
| `POST` | `/api/v1/public/bills/cable` | `handlePublicDispatch()` |
| `POST` | `/api/v1/public/bills/electricity` | `handlePublicDispatch()` |
| `POST` | `/api/v1/public/education/exam-pin` | `handlePublicDispatch()` |
| `POST` | `/api/v1/public/identity/nin-verify` | `handlePublicDispatch()` |
| `POST` | `/api/v1/public/identity/bvn-verify` | `handlePublicDispatch()` |
| `GET` | `/api/v1/public/printing/catalog` | `handlePublicDispatch()` |
| `GET` | `/api/v1/hacos/public-gateway/overview` | `adminOverview()` |
| `POST` | `/api/v1/hacos/public-gateway/apps` | `savePublicApp()` |
| `PUT` | `/api/v1/hacos/public-gateway/apps/:id` | `savePublicApp()` |
| `PUT` | `/api/v1/hacos/public-gateway/endpoints/:key` | `updateEndpoint()` |
| `POST` | `/api/v1/hacos/public-gateway/api-accounts/:id/keys` | `issueOrRotateKey()` |

## `ReferralController` (49 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/auth/pin-policy` | `publicPinPolicy()` |
| `POST` | `/api/auth/pin/request-otp` | `requestPinResetOtp()` |
| `POST` | `/api/auth/pin/reset-otp` | `confirmPinResetOtp()` |
| `POST` | `/api/auth/mfa/verify` | `verifyMfaChallenge()` |
| `GET` | `/api/auth/mfa/status` | `mfaStatus()` |
| `POST` | `/api/auth/mfa/totp/setup` | `beginTotpSetup()` |
| `POST` | `/api/auth/mfa/totp/confirm` | `confirmTotpSetup()` |
| `POST` | `/api/auth/mfa/email` | `setEmailMfa()` |
| `POST` | `/api/auth/mfa/disable` | `disableMfa()` |
| `POST` | `/api/auth/logout` | `logout()` |
| `POST` | `/api/auth/logout-all` | `logoutAll()` |
| `GET` | `/api/auth/sessions` | `listSessions()` |
| `DELETE` | `/api/auth/sessions/:id` | `revokeOwnSession()` |
| `GET` | `/api/referrals/public-config` | `publicConfig()` |
| `GET` | `/api/referrals/validate-code` | `validateCode()` |
| `GET` | `/api/referrals/dashboard` | `dashboard()` |
| `POST` | `/api/referrals/convert-to-wallet` | `convertToWallet()` |
| `POST` | `/api/referrals/convert-points` | `convertPoints()` |
| `GET` | `/api/referrals/withdrawals` | `listWithdrawals()` |
| `POST` | `/api/referrals/withdrawals` | `requestWithdrawal()` |
| `POST` | `/api/referrals/withdrawals/:id/cancel` | `cancelWithdrawal()` |
| `GET` | `/api/admin/referrals/overview` | `adminOverview()` |
| `GET` | `/api/admin/referrals/config` | `adminConfig()` |
| `PUT` | `/api/admin/referrals/config` | `adminConfig()` |
| `POST` | `/api/admin/referrals/config` | `adminConfig()` |
| `GET` | `/api/admin/referrals/campaigns` | `adminCampaigns()` |
| `POST` | `/api/admin/referrals/campaigns` | `adminCampaigns()` |
| `PUT` | `/api/admin/referrals/campaigns/:id` | `adminCampaigns()` |
| `DELETE` | `/api/admin/referrals/campaigns/:id` | `adminCampaigns()` |
| `GET` | `/api/admin/referrals/tiers` | `adminTiers()` |
| `POST` | `/api/admin/referrals/tiers` | `adminTiers()` |
| `PUT` | `/api/admin/referrals/tiers/:id` | `adminTiers()` |
| `DELETE` | `/api/admin/referrals/tiers/:id` | `adminTiers()` |
| `GET` | `/api/admin/referrals/rewards` | `adminRewards()` |
| `POST` | `/api/admin/referrals/rewards/:id/action` | `adminRewardAction()` |
| `POST` | `/api/admin/referrals/:id/status` | `adminFlagReferral()` |
| `POST` | `/api/admin/referrals/settle` | `adminSettle()` |
| `GET` | `/api/admin/withdrawals` | `adminWithdrawals()` |
| `POST` | `/api/admin/withdrawals/:id/action` | `adminWithdrawalAction()` |
| `GET` | `/api/admin/pin/overview` | `adminPinOverview()` |
| `PUT` | `/api/admin/pin/policy` | `adminUpdatePinPolicy()` |
| `POST` | `/api/admin/pin/policy` | `adminUpdatePinPolicy()` |
| `POST` | `/api/admin/pin/users/:id/unlock` | `adminUnlockUserPin()` |
| `POST` | `/api/admin/pin/users/:id/reset` | `adminResetUserPin()` |
| `GET` | `/api/admin/security/overview` | `adminSecurityOverview()` |
| `POST` | `/api/admin/security/sessions/:id/revoke` | `adminRevokeSession()` |
| `PUT` | `/api/admin/security/mfa-policy` | `adminUpdateMfaPolicy()` |
| `POST` | `/api/admin/security/mfa-policy` | `adminUpdateMfaPolicy()` |
| `GET` | `/api/admin/reports/referral-growth` | `adminGrowthReport()` |

## `SettingsController` (5 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/admin/settings` | `getAllSettings()` |
| `POST` | `/api/admin/settings` | `updateSettings()` |
| `PUT` | `/api/admin/settings` | `updateSettings()` |
| `GET` | `/api/admin/settings/all` | `getAllSettings()` |
| `POST` | `/api/admin/settings/update` | `updateSettings()` |

## `SupportController` (14 routes)
| Method | Path | Action |
|---|---|---|
| `POST` | `/api/support/assistant/message` | `assistantMessage()` |
| `POST` | `/api/support/assistant/escalate` | `assistantEscalate()` |
| `GET` | `/api/support/tickets` | `customerTickets()` |
| `POST` | `/api/support/tickets` | `createTicket()` |
| `POST` | `/api/support/upload` | `uploadAttachment()` |
| `POST` | `/api/customer/support-ticket` | `createTicket()` |
| `GET` | `/api/support/tickets/:id` | `getTicketDetails()` |
| `POST` | `/api/support/tickets/:id/reply` | `replyTicket()` |
| `GET` | `/api/admin/support/tickets` | `adminTickets()` |
| `GET` | `/api/admin/support/tickets/:id` | `getTicketDetails()` |
| `POST` | `/api/admin/support/tickets/:id/reply` | `replyTicket()` |
| `POST` | `/api/admin/support/tickets/:id/status` | `updateStatus()` |
| `PUT` | `/api/admin/support/tickets/:id/status` | `updateStatus()` |
| `DELETE` | `/api/admin/support/tickets/:id` | `deleteTicket()` |

## `SystemController` (12 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/health` | `health()` |
| `GET` | `/api/app/version` | `appVersion()` |
| `GET` | `/api/system/status` | `status()` |
| `GET` | `/api/system/settings` | `settings()` |
| `GET` | `/api/system/rates` | `rates()` |
| `POST` | `/api/system/test-smtp` | `testSmtp()` |
| `POST` | `/api/system/sync-schema` | `syncSchema()` |
| `POST` | `/api/system/init-database` | `initDatabase()` |
| `GET` | `/api/cpanel/diagnostics` | `cpanelDiagnostics()` |
| `GET` | `/api/cpanel/info` | `cpanelInfo()` |
| `POST` | `/api/cpanel/test-sftp` | `testSftp()` |
| `GET` | `/api/cpanel/export-package` | `exportPackage()` |

## `TelecomController` (70 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/telecom/plans` | `plans()` |
| `POST` | `/api/telecom/plans/sync` | `syncPlans()` |
| `POST` | `/api/telecom/validate-phone` | `validatePhone()` |
| `POST` | `/api/telecom/data` | `purchaseData()` |
| `POST` | `/api/telecom/purchase-data` | `purchaseData()` |
| `POST` | `/api/telecom/airtime` | `topupAirtime()` |
| `POST` | `/api/telecom/purchase-airtime` | `topupAirtime()` |
| `GET` | `/api/telecom/airtime-pins/denominations` | `airtimePinDenominations()` |
| `POST` | `/api/telecom/airtime-pin` | `vendAirtimePin()` |
| `POST` | `/api/telecom/purchase-airtime-pin` | `vendAirtimePin()` |
| `GET` | `/api/telecom/data-pins/denominations` | `dataPinDenominations()` |
| `POST` | `/api/telecom/data-pin` | `vendDataPin()` |
| `POST` | `/api/telecom/purchase-data-pin` | `vendDataPin()` |
| `GET` | `/api/telecom/vouchers/:id` | `orderVouchers()` |
| `GET` | `/api/telecom/airtime-swap/config` | `airtimeSwapConfig()` |
| `POST` | `/api/telecom/airtime-swap` | `processAirtimeSwap()` |
| `GET` | `/api/telecom/cable-packages` | `cablePackages()` |
| `GET` | `/api/telecom/cable/validate` | `validateSmartcard()` |
| `POST` | `/api/telecom/verify-smartcard` | `validateSmartcard()` |
| `POST` | `/api/telecom/cable/subscribe` | `renewCable()` |
| `POST` | `/api/telecom/purchase-cable` | `renewCable()` |
| `GET` | `/api/telecom/electricity-discos` | `electricityDiscos()` |
| `GET` | `/api/telecom/electricity/validate` | `validateMeter()` |
| `POST` | `/api/telecom/verify-meter` | `validateMeter()` |
| `POST` | `/api/telecom/electricity/pay` | `vendElectricity()` |
| `POST` | `/api/telecom/purchase-electricity` | `vendElectricity()` |
| `GET` | `/api/telecom/exam-packages` | `examPackages()` |
| `POST` | `/api/telecom/exam/purchase` | `vendExamPin()` |
| `POST` | `/api/telecom/purchase-exam-pin` | `vendExamPin()` |
| `POST` | `/api/telecom/bulksms` | `sendBulkSms()` |
| `POST` | `/api/telecom/send-bulksms` | `sendBulkSms()` |
| `GET` | `/api/telecom/bulksms/report` | `smsReport()` |
| `GET` | `/api/telecom/config` | `telecomConfig()` |
| `POST` | `/api/telecom/webhook` | `webhook()` |
| `POST` | `/api/telecom/webhook/ulamadata` | `webhook()` |
| `POST` | `/api/telecom/webhook/vtpass` | `vtpassWebhook()` |
| `GET` | `/api/telecom/orders` | `orders()` |
| `GET` | `/api/telecom/history` | `orders()` |
| `GET` | `/api/telecom/verify/:ref` | `verifyTransaction()` |
| `GET` | `/api/telecom/providers` | `providers()` |
| `POST` | `/api/telecom/providers/switch` | `switchProvider()` |
| `GET` | `/api/admin/telecom/plans` | `adminPlans()` |
| `POST` | `/api/admin/telecom/plans/sync` | `syncPlans()` |
| `POST` | `/api/admin/telecom/plans/bulk-pricing` | `adminBulkPlanPricing()` |
| `PUT` | `/api/admin/telecom/plans/:id` | `adminUpdatePlan()` |
| `PUT` | `/api/admin/telecom/category-status` | `adminToggleCategory()` |
| `GET` | `/api/admin/telecom/orders` | `adminOrders()` |
| `GET` | `/api/admin/telecom/airtime-pins` | `adminAirtimePins()` |
| `POST` | `/api/admin/telecom/airtime-pins/sync` | `adminSyncAirtimePins()` |
| `PUT` | `/api/admin/telecom/airtime-pins/:id` | `adminUpdateAirtimePin()` |
| `POST` | `/api/admin/telecom/airtime-pins/bulk-pricing` | `adminBulkAirtimePinPricing()` |
| `GET` | `/api/admin/telecom/data-pins` | `adminDataPins()` |
| `POST` | `/api/admin/telecom/data-pins/sync` | `adminSyncDataPins()` |
| `POST` | `/api/admin/telecom/data-pins` | `adminCreateDataPin()` |
| `PUT` | `/api/admin/telecom/data-pins/:id` | `adminUpdateDataPin()` |
| `POST` | `/api/admin/telecom/data-pins/bulk-pricing` | `adminBulkDataPinPricing()` |
| `GET` | `/api/admin/telecom/cable-packages` | `adminCablePackages()` |
| `POST` | `/api/admin/telecom/cable-packages/sync` | `adminSyncCablePackages()` |
| `PUT` | `/api/admin/telecom/cable-packages/:id` | `adminUpdateCablePackage()` |
| `POST` | `/api/admin/telecom/cable-packages/bulk-pricing` | `adminBulkCablePricing()` |
| `GET` | `/api/admin/telecom/electricity-discos` | `adminElectricityDiscos()` |
| `POST` | `/api/admin/telecom/electricity-discos/sync` | `adminSyncElectricityDiscos()` |
| `PUT` | `/api/admin/telecom/electricity-discos/:id` | `adminUpdateElectricityDisco()` |
| `GET` | `/api/admin/telecom/exam-packages` | `adminExamPackages()` |
| `POST` | `/api/admin/telecom/exam-packages/sync` | `adminSyncExamPackages()` |
| `PUT` | `/api/admin/telecom/exam-packages/:id` | `adminUpdateExamPackage()` |
| `GET` | `/api/admin/telecom/bulksms/config` | `adminBulkSmsConfig()` |
| `PUT` | `/api/admin/telecom/bulksms/config` | `adminUpdateBulkSmsConfig()` |
| `GET` | `/api/admin/telecom/settings` | `adminTelecomSettings()` |
| `PUT` | `/api/admin/telecom/settings` | `adminUpdateTelecomSettings()` |

## `VerificationController` (16 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/verification/services` | `services()` |
| `POST` | `/api/verification/verify` | `verify()` |
| `GET` | `/api/verification/history` | `history()` |
| `GET` | `/api/verification/slip-templates` | `slipTemplates()` |
| `GET` | `/api/verification/banks` | `banks()` |
| `GET` | `/api/verification/banks/modification` | `modificationBanks()` |
| `GET` | `/api/verification/banks/enrollment` | `enrollmentBanks()` |
| `GET` | `/api/verification/status/:ref` | `checkStatus()` |
| `GET` | `/api/verification/recover` | `recover()` |
| `GET` | `/api/verification/record/:id` | `getRecord()` |
| `GET` | `/api/verification/record/:id/pdf` | `downloadPdf()` |
| `POST` | `/api/verification/upload-document` | `uploadDocument()` |
| `GET` | `/api/verification/document/:id` | `getDocument()` |
| `POST` | `/api/verification/:id/submit-info` | `submitAdditionalInfo()` |
| `POST` | `/api/verification/:id/poll` | `pollStatus()` |
| `POST` | `/api/admin/verification/:id/poll` | `adminPollStatus()` |

## `WalletController` (30 routes)
| Method | Path | Action |
|---|---|---|
| `GET` | `/api/wallet/summary` | `summary()` |
| `GET` | `/api/wallet/transactions` | `transactions()` |
| `GET` | `/api/wallet/statement` | `statement()` |
| `GET` | `/api/wallet/gateways` | `gateways()` |
| `POST` | `/api/wallet/admin/gateways/switch` | `switchGateway()` |
| `POST` | `/api/wallet/fund/initiate` | `initiateFunding()` |
| `POST` | `/api/wallet/paystack/initialize` | `initiateFunding()` |
| `POST` | `/api/wallet/flutterwave/initialize` | `initiateFunding()` |
| `POST` | `/api/wallet/fund/verify` | `verifyFunding()` |
| `POST` | `/api/wallet/paystack/verify` | `verifyFunding()` |
| `POST` | `/api/wallet/flutterwave/verify` | `verifyFunding()` |
| `POST` | `/api/wallet/paystack/webhook` | `paystackWebhook()` |
| `POST` | `/api/webhooks` | `paystackWebhook()` |
| `POST` | `/api/webhooks/paystack` | `paystackWebhook()` |
| `POST` | `/api/wallet/flutterwave/webhook` | `flutterwaveWebhook()` |
| `POST` | `/api/wallet/manual-funding` | `manualFunding()` |
| `GET` | `/api/wallet/receipt/:filename` | `getReceipt()` |
| `GET` | `/api/wallet/virtual-account` | `virtualAccount()` |
| `GET` | `/api/wallet/virtual-account/banks` | `listDvaBanks()` |
| `POST` | `/api/wallet/virtual-account/provision` | `provisionVirtualAccount()` |
| `GET` | `/api/admin/wallet/paystack/dva-status` | `adminDvaStatus()` |
| `GET` | `/api/admin/wallet/paystack/dva-customer/:id` | `adminDvaCustomerDetail()` |
| `POST` | `/api/admin/wallet/paystack/dva-requery` | `adminRequeryDva()` |
| `POST` | `/api/admin/wallet/paystack/dva-action` | `adminDvaAction()` |
| `POST` | `/api/admin/wallet/paystack/dva-resolve-settlement` | `adminResolveDvaSettlement()` |
| `POST` | `/api/admin/wallet/paystack/dva-settings` | `adminSaveDvaSettings()` |
| `POST` | `/api/admin/wallet/paystack/reconcile` | `adminReconcilePaystack()` |
| `POST` | `/api/customer/manual-funding` | `manualFunding()` |
| `GET` | `/api/customer/statement` | `statement()` |
| `POST` | `/api/kyc/virtual-account/provision` | `provisionVirtualAccount()` |
