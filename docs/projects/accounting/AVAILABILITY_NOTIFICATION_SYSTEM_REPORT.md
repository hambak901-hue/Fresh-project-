# HAMBAK TECH & SERVICES — Automatic Service Availability Notification System Report

**Environment:** Live Production (`https://hambaktech.com.ng`) — cPanel / PHP 8.3 REST API / MySQL 8.0  
**Date Completed:** 2026-12-08 (UTC)  
**Status:** DEPLOYED AND VERIFIED (10/10 ACCEPTANCE SCENARIOS PASSED)

---

## 1. Summary

Implemented and deployed automatic, event-driven service availability notifications for administrators and relevant customers directly on top of HAMBAK's existing `notifications`, `customer_messages`, `CustomerNotificationDispatcher`, `MailService`, `system_settings`, and `ServiceAvailabilityService` infrastructure.

- **Pre-Deployment Backup (outside webroot):** `/home/qfqzpeqx/backups_avail_notif_20261208/` (`index.php`, `core/SchemaSync.php`, `services/ServiceAvailabilityService.php`, `controllers/AdminController.php`, `controllers/TelecomController.php`, `public_html/index.html`, `public_html/sw.js`).
- **Non-Destructive Schema Additions:** `service_availability_incidents` and `service_notification_deliveries` (`backend/database/migrations/2026_12_availability_notifications_upgrade.sql` + rollback).
- **No Unconfigured Paid Gateways Added:** In-App (`notifications` + `customer_messages`) and Email (`MailService` SMTP) are active and configurable; WhatsApp and SMS are surfaced as *Not configured* without inventing credentials.

---

## 2. Key Components Implemented

- **`backend/services/AvailabilityNotificationService.php`** *(new)*:
  - Transition-driven incident grouping (`OPEN` → `PENDING_ACTIVATION` → `RESOLVED`) with `UNIQUE KEY uq_snd_dedup` spam prevention and configurable cooldowns/reminders.
  - Covers all 12 admin alert events (provider outage, service failing, auto-suspended, auth failure, unsupported/discontinued, repeated errors, low/insufficient balance, recovery detected, pending activation, admin activate/deactivate, service restored, delivery failure).
  - Secret redaction (`Authorization: Token/Bearer`, API keys, passwords, secrets stripped before logging or dispatch).
  - Relevant-customer-only targeting based on `telecom_orders` / `transactions` history within the configurable lookback window (`default: 60 days`).
  - `notifyTelecomTransaction()` for verified receipts (`successful`), processing (`pending`), failure with confirmed refund (`refund_confirmed = true`), and failure under investigation (`refund_confirmed = false`).
  - Safe retry (`retryDelivery`) and periodic reminder/retry sweep (`processRemindersAndRetries`).
- **Backend Hooks:**
  - `ServiceAvailabilityService.php` — fires notifications on `recordProviderFailure`, `markProviderRecovered`, `adminUpdateStatus`, and `runProviderHealthCheck` (fault-isolated in `try/catch`).
  - `TelecomController.php` — dispatches verified transaction notifications on `purchaseData` and `topupAirtime`.
  - `AdminController.php` & `backend/index.php` — 6 RBAC-protected routes (`Auth::requirePermission($request, 'notifications')`) under `/api/admin/availability/notifications/*`.
- **Admin UI:**
  - `src/components/admin/AvailabilityNotificationCentre.tsx` *(new)* wired into `src/components/admin/NotificationManagement.tsx` as the **Service Incidents & Alerts** tab with live unread badge, 6 summary cards, incident detail modal, inline `Mark Read` / `Recover` / `Activate` / `Deactivate` actions, delivery history with one-click `Retry`, and configurable channel & smart anti-spam rules.
- **Customer UI:** Reuses existing `src/components/customer/NotificationsPage.tsx` (`notifications` table) with unread count, filtering, and mark-read controls.

---

## 3. Live Acceptance Test Results (10/10 Passed — Zero Balance Mutation)

| # | Scenario | Result | Key Evidence |
| --- | --- | --- | --- |
| 1 | Provider outage triggers admin alert | **PASS** | `6/6` authorized admins notified; `Authorization: Token` header redacted (`[REDACTED]`) |
| 2 | Repeated errors do not cause spam | **PASS** | Single timeout suppressed; 5 repeated failures grouped into `1` incident; sent once per admin (`6/6`) |
| 3 | Affected customers notified | **PASS** | `1/1` recent Airtel data customer notified on Airtel outage |
| 4 | Unrelated customers excluded | **PASS** | `0` MTN-only or Glo customers notified |
| 5 | Provider recovery notifies admins only | **PASS** | Transitioned to `PENDING_ACTIVATION`; `6/6` admins notified; `0` premature customer alerts |
| 6 | Admin activation triggers restoration alert | **PASS** | Incident resolved with actor & timestamp; `1` relevant Airtel customer notified |
| 7 | Failed transaction (unconfirmed refund) | **PASS** | Sent `"Transaction Failed — Under Review"` (no false refund claim) |
| 8 | Confirmed refund notification | **PASS** | Sent `"Transaction Failed & Refunded"` with verified refund reference |
| 9 | Successful purchase receipt | **PASS** | Sent `"Purchase Confirmed"` receipt with reference |
| 10 | Failed delivery recorded & retried safely | **PASS** | Failure recorded in `service_notification_deliveries`, retried (`attempts: 2`), error captured |

- **Financial Integrity:** `49` wallets, total balance `₦940,401.45` before and after (`zero_balance_mutation: true`).
- **RBAC Protection:** Unauthenticated requests to `/api/admin/availability/notifications/*` return `HTTP 401 UNAUTHORIZED`.
- **Live State After Cleanup:** `1` real open incident tracked (Airtel `plan_ud_247`, `PROVIDER_ERROR`); all synthetic test rows and ephemeral probe scripts removed.
