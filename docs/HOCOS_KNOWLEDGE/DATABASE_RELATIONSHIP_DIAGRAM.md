# Database Relationship Diagram (ER) & Foreign Keys

> **Last Audited:** `2026-12-19T04:25:28Z` | **Environment:** `workspace-refresh` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Core Financial & Identity ER Diagram
```mermaid
erDiagram
  users ||--|| wallets : owns
  users ||--o{ transactions : initiates
  wallets ||--o{ wallet_ledger : records
  users ||--o{ nin_requests : submits
  providers ||--o{ service_catalogue : fulfils
  service_catalogue ||--o{ transactions : prices
```

## HOCOS Governance & Knowledge ER Diagram
```mermaid
erDiagram
  hacos_departments ||--o{ hacos_ai_employees : assigns
  hacos_ai_providers ||--o{ hacos_ai_employees : powers
  hacos_ai_employees ||--o{ hacos_approvals : requests
  users ||--o{ hacos_approvals : decides
  hacos_knowledge_documents ||--o{ hacos_knowledge_versions : versions
```

## All Live Production Foreign Keys (98 verified) `[LIVE-SNAPSHOT: 2026-12-18T22:50:34Z]`
| Source Column | References | Constraint Name |
|---|---|---|
| `AcademyAdmissionApplication.courseId` | `Course.id` | `AcademyAdmissionApplication_courseId_fkey` |
| `AcademyAdmissionApplication.userId` | `User.id` | `AcademyAdmissionApplication_userId_fkey` |
| `Attachment.orderId` | `Order.id` | `Attachment_orderId_fkey` |
| `AuditLog.userId` | `User.id` | `AuditLog_userId_fkey` |
| `Cohort.courseId` | `Course.id` | `Cohort_courseId_fkey` |
| `CommunicationDelivery.notificationId` | `Notification.id` | `CommunicationDelivery_notificationId_fkey` |
| `CustomerProfile.userId` | `User.id` | `CustomerProfile_userId_fkey` |
| `EmailVerification.userId` | `User.id` | `EmailVerification_userId_fkey` |
| `Enrollment.cohortId` | `Cohort.id` | `Enrollment_cohortId_fkey` |
| `Enrollment.courseId` | `Course.id` | `Enrollment_courseId_fkey` |
| `Enrollment.studentId` | `Student.id` | `Enrollment_studentId_fkey` |
| `Enrollment.userId` | `User.id` | `Enrollment_userId_fkey` |
| `LedgerEntry.walletId` | `Wallet.id` | `LedgerEntry_walletId_fkey` |
| `LegalDocumentHistory.documentId` | `LegalDocument.id` | `LegalDocumentHistory_documentId_fkey` |
| `MFAFactor.userId` | `User.id` | `MFAFactor_userId_fkey` |
| `NINRequestStatusHistory.requestId` | `NINServiceRequest.id` | `NINRequestStatusHistory_requestId_fkey` |
| `NINServiceRequest.userId` | `User.id` | `NINServiceRequest_userId_fkey` |
| `NinSlipOrder.slipConfigId` | `NinSlipConfig.id` | `NinSlipOrder_slipConfigId_fkey` |
| `NinSlipOrder.userId` | `User.id` | `NinSlipOrder_userId_fkey` |
| `Notification.userId` | `User.id` | `Notification_userId_fkey` |
| `NotificationPreference.userId` | `User.id` | `NotificationPreference_userId_fkey` |
| `Order.userId` | `User.id` | `Order_userId_fkey` |
| `OrderItem.orderId` | `Order.id` | `OrderItem_orderId_fkey` |
| `OrderItem.serviceId` | `Service.id` | `OrderItem_serviceId_fkey` |
| `OrderStatusHistory.orderId` | `Order.id` | `OrderStatusHistory_orderId_fkey` |
| `PasswordReset.userId` | `User.id` | `PasswordReset_userId_fkey` |
| `Payment.orderId` | `Order.id` | `Payment_orderId_fkey` |
| `Payment.userId` | `User.id` | `Payment_userId_fkey` |
| `Payment.walletId` | `Wallet.id` | `Payment_walletId_fkey` |
| `PaymentAttempt.walletId` | `Wallet.id` | `PaymentAttempt_walletId_fkey` |
| `ProductOrder.userId` | `User.id` | `ProductOrder_userId_fkey` |
| `ProviderProduct.providerId` | `IntegrationProvider.id` | `ProviderProduct_providerId_fkey` |
| `ProviderTransaction.providerId` | `IntegrationProvider.id` | `ProviderTransaction_providerId_fkey` |
| `ProviderWebhookConfig.providerId` | `IntegrationProvider.id` | `fk_pwc_providerId` |
| `Refund.orderId` | `Order.id` | `Refund_orderId_fkey` |
| `RolePermission.permissionId` | `Permission.id` | `RolePermission_permissionId_fkey` |
| `RolePermission.roleId` | `Role.id` | `RolePermission_roleId_fkey` |
| `SecurityEvent.userId` | `User.id` | `SecurityEvent_userId_fkey` |
| `Service.categoryId` | `ServiceCategory.id` | `Service_categoryId_fkey` |
| `ServiceAssignment.orderId` | `Order.id` | `ServiceAssignment_orderId_fkey` |
| `ServiceAssignment.staffUserId` | `User.id` | `ServiceAssignment_staffUserId_fkey` |
| `ServicePricingTier.serviceId` | `Service.id` | `ServicePricingTier_serviceId_fkey` |
| `ServiceRequirement.serviceId` | `Service.id` | `ServiceRequirement_serviceId_fkey` |
| `ServiceTariff.providerProductId` | `ProviderProduct.id` | `ServiceTariff_providerProductId_fkey` |
| `ServiceTariff.serviceId` | `Service.id` | `ServiceTariff_serviceId_fkey` |
| `Session.userId` | `User.id` | `Session_userId_fkey` |
| `Student.userId` | `User.id` | `Student_userId_fkey` |
| `StudentCard.studentId` | `Student.id` | `StudentCard_studentId_fkey` |
| `SupportMessage.senderId` | `User.id` | `SupportMessage_senderId_fkey` |
| `SupportMessage.ticketId` | `SupportTicket.id` | `SupportMessage_ticketId_fkey` |
| `SupportTicket.userId` | `User.id` | `SupportTicket_userId_fkey` |
| `UserRole.roleId` | `Role.id` | `UserRole_roleId_fkey` |
| `UserRole.userId` | `User.id` | `UserRole_userId_fkey` |
| `VerificationRecord.requestId` | `NINServiceRequest.id` | `VerificationRecord_requestId_fkey` |
| `Wallet.userId` | `User.id` | `Wallet_userId_fkey` |
| `bulk_sms_records.user_id` | `users.id` | `fk_bsms_user` |
| `hacos_ai_employee_permissions.ai_employee_id` | `hacos_ai_employees.id` | `fk_haep_emp` |
| `hacos_ai_employee_tools.ai_employee_id` | `hacos_ai_employees.id` | `fk_haet_emp` |
| `hacos_ai_employee_tools.tool_id` | `hacos_ai_tools.id` | `fk_haet_tool` |
| `hacos_ai_gateway_jobs.model_id` | `hacos_ai_models.id` | `fk_hagj_model` |
| `hacos_ai_gateway_jobs.provider_id` | `hacos_ai_providers.id` | `fk_hagj_provider` |
| `hacos_ai_models.provider_id` | `hacos_ai_providers.id` | `fk_ham_provider` |
| `hacos_ai_provider_circuits.provider_id` | `hacos_ai_providers.id` | `fk_hapc_provider` |
| `hacos_approval_history.approval_id` | `hacos_approvals.id` | `fk_hah_approval` |
| `kyc_submissions.user_id` | `users.id` | `fk_kyc_user` |
| `manual_funding_requests.user_id` | `users.id` | `fk_manual_user` |
| `neco_batch_payment_items.batch_id` | `neco_registration_batches.id` | `fk_nbpi_batch` |
| `neco_batch_payment_items.candidate_id` | `neco_candidates.id` | `fk_nbpi_cand` |
| `neco_batch_payment_items.payment_id` | `neco_batch_payments.id` | `fk_nbpi_payment` |
| `neco_batch_payments.batch_id` | `neco_registration_batches.id` | `fk_nbp_batch` |
| `neco_batch_payments.user_id` | `users.id` | `fk_nbp_user` |
| `neco_candidates.batch_id` | `neco_registration_batches.id` | `fk_nc_batch` |
| `neco_candidates.exam_centre_id` | `neco_exam_centres.id` | `fk_nc_centre` |
| `neco_candidates.school_profile_id` | `school_profiles.id` | `fk_nc_school` |
| `neco_candidates.session_id` | `neco_exam_sessions.id` | `fk_nc_session` |
| `neco_candidates.user_id` | `users.id` | `fk_nc_user` |
| `neco_exam_centres.session_id` | `neco_exam_sessions.id` | `fk_nec_session` |
| `neco_registration_batches.school_profile_id` | `school_profiles.id` | `fk_nrb_school` |
| `neco_registration_batches.session_id` | `neco_exam_sessions.id` | `fk_nrb_session` |
| `neco_registration_batches.user_id` | `users.id` | `fk_nrb_user` |
| `notifications.user_id` | `users.id` | `fk_notif_user` |
| `payment_records.user_id` | `users.id` | `fk_payment_user` |
| `provider_service_mappings.provider_id` | `providers.id` | `fk_psm_provider` |
| `role_permissions.permission_id` | `permissions.id` | `fk_rp_perm` |
| `role_permissions.role_id` | `roles.id` | `fk_rp_role` |
| `school_profiles.user_id` | `users.id` | `fk_sp_user` |
| `service_catalogue.category_id` | `service_categories.id` | `fk_cat_category` |
| `service_catalogue.provider_id` | `providers.id` | `fk_cat_provider` |
| `staff_accounts.user_id` | `users.id` | `fk_staff_user` |
| `support_replies.ticket_id` | `support_tickets.id` | `fk_sr_ticket` |
| `support_tickets.user_id` | `users.id` | `fk_st_user` |
| `telecom_orders.user_id` | `users.id` | `fk_to_user` |
| `transactions.user_id` | `users.id` | `fk_tx_user` |
| `user_profiles.user_id` | `users.id` | `fk_profile_user` |
| `verification_records.user_id` | `users.id` | `fk_vr_user` |
| `wallet_ledger.user_id` | `users.id` | `fk_ledger_user` |
| `wallet_ledger.wallet_id` | `wallets.id` | `fk_ledger_wallet` |
| `wallets.user_id` | `users.id` | `fk_wallet_user` |
