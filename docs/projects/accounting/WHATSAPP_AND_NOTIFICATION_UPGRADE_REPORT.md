# HAMBAK TECH — Permanent WhatsApp Community Button & Notification/Announcement Upgrade Report

- **Date:** 2026-12-08
- **Environment:** Live Production (`https://hambaktech.com.ng` — PHP 8.3.37 REST API + MySQL 8.0 + React/Vite SPA + Workbox PWA)
- **Backup Location (outside webroot):** `/home/qfqzpeqx/backups_push_whatsapp_20261208/`
- **Status:** Deployed & Verified (zero balance mutation, zero existing records modified/deleted)

---

## 1. Summary of Root Causes Found During Audit
1. **No live notification watcher** in `CustomerDashboard.tsx` (unread bell had no live count badge and no polling or SW push listener).
2. **No in-app pop-up toast or sound alert** when new notifications arrived.
3. **No `push` or `notificationclick` listeners** in `src/sw.ts` (Workbox service worker only handled caching).
4. **No Web Push VAPID engine or `push_subscriptions` / `push_delivery_logs` tables** on the PHP backend.
5. **Announcement limitations**: narrow category enum, no `service_category` filter, no `scheduled_at` / `expires_at` / cancel workflow, no per-announcement read/unread stats, and no Web Push delivery monitoring/retry.

---

## 2. Changes Implemented & Deployed

### Part A — Permanent WhatsApp Community Button
- Created `src/components/customer/WhatsAppCommunityButton.tsx` with compact WhatsApp-green (`#25D366`) styling, WhatsApp icon, `"Join Our WhatsApp Group"` (compact `"WhatsApp Group"` on narrow mobile screens), opening in a new tab (`target="_blank" rel="noopener noreferrer"`).
- Destination URL: `https://chat.whatsapp.com/ITn7XCe6f100rbuDV0uOkP?s=cl&p=i&iam=2` (`HAMBAK TECH | OFFICIAL USERS COMMUNITY`).
- Pinned permanently in the sticky top header of `CustomerDashboard.tsx`, visible across all customer portal pages on desktop and mobile.

### Part B & C — Live Pop-Up Notifications, Sound Chime & Badge
- Added `src/lib/notificationSound.ts` (Web Audio API gentle two-tone chime, `localStorage` mute toggle, per-user seen-ID deduplication so historical alerts never re-play on reload/login, VAPID base64url helper, iOS PWA detection, category metadata).
- Added `src/components/customer/LiveNotificationToast.tsx` (floating toast stack showing category badge, title, short message, relative time, `View` button that marks read & navigates, and dismiss control).
- Updated `CustomerDashboard.tsx` with:
  - Live unread count badge on the header notification bell.
  - Gentle visibility-aware **45-second** notification watcher (pauses when `document.hidden`, refreshes immediately on `focus`, `visibilitychange`, and SW `HAMBAK_PUSH_RECEIVED` messages) respecting CloudLinux 50-process limits.
  - One-time, dismissible push notification prompt bar when `Notification.permission === 'default'`.

### Part D — Pure PHP 8.3 Web Push Engine (RFC 8291 + RFC 8292) & Service Worker
- Created `backend/services/WebPushService.php` (zero Composer dependencies; uses native OpenSSL `prime256v1`, `openssl_pkey_derive`, `hash_hkdf('sha256')`, `aes-128-gcm`, cURL).
- Auto-generates EC P-256 VAPID keypair stored in `system_settings` (private PEM never leaves the server).
- Updated `backend/services/WebPushService.php` `upsertSetting()` after live verification caught `system_settings.id` having no default value; now supplies an explicit UUID-style `id`.
- Added migrations (`backend/database/migrations/2026_12_web_push_and_announcements_upgrade.sql` & rollback) and `SchemaSync::syncWebPushAndAnnouncementsSchema()` (strictly non-destructive).
- Updated `backend/services/AvailabilityNotificationService.php` to tag inferred categories and dispatch Web Push (fault-isolated).
- Updated `src/sw.ts` with `push` and `notificationclick` listeners while preserving all existing `hambak-*-v2` Workbox caching routes.

### Part E, F & G — Customer Preferences, Categories & Admin Announcements/Monitoring
- Added 8 API endpoints in `backend/index.php` (`CustomerController` & `NotificationController`):
  - `GET /api/push/vapid-public-key`
  - `POST /api/customer/push/subscribe`
  - `POST /api/customer/push/unsubscribe`
  - `GET /api/customer/push/status`
  - `POST /api/customer/push/test`
  - `GET /api/admin/notifications/push-stats`
  - `POST /api/admin/notifications/push-deliveries/:id/retry`
  - `POST /api/admin/announcements/:id/cancel`
- Upgraded `src/components/customer/NotificationsPage.tsx` with Web Push enable/disable controls, iOS 16.4+ Home Screen PWA guidance, sound mute toggle, **Send Test** button, 10 category filter chips/badges, and preferences drawer (essential `security`, `wallet`, `transaction`, `refund` locked ON).
- Upgraded `src/components/admin/NotificationManagement.tsx` with 10 announcement categories, `service_category` filter, `scheduled_at` & `expires_at`, cancel scheduled action, per-announcement read/unread stats, 8-card delivery metrics row (including active push devices by Android/iOS/Desktop), and failed push retry table.

---

## 3. Live Production Verification Results
- **Frontend Build & TypeCheck:** `compile_applet` (`vite build`) and `lint_applet` (`tsc --noEmit`) passed with 0 errors.
- **Database Schema Sync:** `SchemaSync::syncWebPushAndAnnouncementsSchema($db, true)` returned `errors: []`. All 5 new columns verified on `announcements` and `notifications`.
- **Existing Data Preserved:** `notifications` (`240` rows), `announcements` (`2` rows), `wallets` (`49` rows, `zero_balance_mutation: true`).
- **Live VAPID Endpoint:** `GET /api/push/vapid-public-key` → `HTTP 200`, 87-char base64url public key, `leaks_private: false`.
- **Crypto Self-Tests (Live PHP 8.3.37):** `rfc8291_encrypt_ok: true`, `rfc8292_jwt_ok: true`.
- **Subscription & Preferences Round-Trip:** `subscribe_roundtrip_ok: true` (`detected_platform: "android"`), essential categories (`security`, `wallet`, `refund`, `transaction`) locked ON; synthetic row deleted immediately.
- **Scheduled Announcement Cancel:** `scheduled_announcement_cancel_ok: true`; synthetic row deleted immediately.
- **RBAC Protection (Unauthenticated):** `/api/customer/push/status` → `401`, `/api/admin/notifications/push-stats` → `401`, `/api/admin/announcements/test-id/cancel` → `401`.
- **Live Assets Served:** `https://hambaktech.com.ng/` (`200`, `index-CfDDm6mx.js`), `/sw.js` (`200`, contains `push`, `notificationclick`, `HAMBAK_PUSH_RECEIVED`), `/assets/CustomerDashboard-DY65rsLr.js` (`200`, contains exact WhatsApp URL & community name).
- **Cleanup:** All temporary verification probes removed (`HTTP 404`).

---

## 4. Device Testing Note
Server-side RFC 8291/8292 Web Push encryption, VAPID JWT signing, subscription storage, and compiled Service Worker `push` / `notificationclick` listeners are verified live. Physical end-to-end delivery on an Android phone, Desktop browser, and iPhone/iPad (iOS 16.4+ installed via **Share → Add to Home Screen**) was not executed from this headless environment and should be confirmed on-device by opening **Notifications → Enable Push → Send Test**.
