# Area N — Centralized Notification Architecture (`docs/hacos/notifications.md`)

**Status:** Phase B Architecture Design Specification

---

## 1. Reuse of Verified Existing Infrastructure

HACOS **does not** build a separate email, push, or notification database stack. It connects cleanly into the verified existing HambakTech notification infrastructure via `HacosNotificationService`:
- **In-App Bell & Message Center:** `CustomerNotificationDispatcher` (`notifications` and `customer_messages` tables, `event_key` deduplication).
- **Web Push (Pure PHP 8.3):** `WebPushService` (RFC 8291 `aes128gcm` + RFC 8292 `VAPID ES256`, `push_subscriptions` + `push_delivery_logs`, auto-deactivation of expired `404`/`410` subscriptions).
- **Transactional Email:** `MailService` / `SmtpTransport` + `email_logs` (with non-blocking fault isolation).
- **Incident Correlation Pattern:** Reuses the proven `service_availability_incidents` + `service_notification_deliveries` pattern for deduplication, retry schedules, and admin delivery monitoring.

---

## 2. Supported HACOS Notification Events & Channel Routing

| Event Category | Target Audience | Mandatory Channels | Mutable by User? | Deduplication Key Pattern |
|---|---|---|---|---|
| **CEO Urgent / SEV-1 Alerts** | CEO (`ceo`/`superadmin`), Compliance, CoS | In-App + Web Push + Email | **NO (Essential Security/Executive)** | `hacos:sev1:{incident_id}:{bucket_15m}` |
| **Tier 2–4 Approval Requests** | Designated Human/CEO Approver(s) | In-App + Web Push + Email (Tier 3/4) | **NO (Governance Gate)** | `hacos:approval:{approval_id}:req` |
| **Approval Decision / Expiry** | Requesting Supervisor / CoS | In-App + Email (if configured) | Optional for Tier 2 | `hacos:approval:{approval_id}:{status}` |
| **Department Alerts & Outages** | Dept Head, CoS, Tech/API Leads | In-App + Web Push + Email | Optional (except SEV-1) | `hacos:dept_alert:{dept}:{code}:{hour}` |
| **Task Updates & Deadlines** | Assigned Human / Supervisor | In-App (+ Web Push if high/overdue) | **YES** (per-user prefs) | `hacos:task:{task_id}:{event}` |
| **Scheduled Executive Briefings** | CEO, CoS, Dept Heads | In-App + Email Digest (PDF/HTML summary) | Schedule prefs only | `hacos:report:{type}:{period_key}` |
| **Budget Threshold Warnings (80%/100%)** | Finance Head, CoS, CEO (100%) | In-App + Web Push + Email | **NO (FinOps Guard)** | `hacos:budget:{scope_id}:{pct}:{date}` |

---

## 3. Delivery Guarantees, Retries, Preferences & Permissions

1. **Per-Channel Fault Isolation:** If SMTP fails or a push endpoint times out, `HacosNotificationService` records the failure in `hacos_notification_deliveries` (`status = 'retrying'`), increments `attempts`, schedules `next_retry_at` (`+2m`, `+10m`, `+30m`, max `3` attempts), and **never** crashes or rolls back an approved business transaction.
2. **Deduplication:** Unique `dedup_key` prevents duplicate storms when cron or worker retries re-evaluate an open incident or approval.
3. **Preference Enforcement:** Stored in `user_profiles.notification_preferences` (reusing existing JSON preference schema extended with `hacos_task_updates`, `hacos_daily_digest`, `hacos_quiet_hours`). Mirrors `WebPushService::ESSENTIAL_CATEGORIES`: `security`, `ceo_urgent`, `approval_gate`, `budget_lock`, and `sev1_incident` **cannot** be muted by recipients.
4. **Notification Permissions & Privacy:**
   - AI employees can **create draft notifications** or emit **internal task/escalation alerts** only; they can **never** send direct mass customer emails/Web Push/SMS or CEO broadcast overrides without Tier 3/4 human approval.
   - All notification payloads pass `ProviderResponseSanitizer` / redaction rules so secrets, raw customer NIN/BVN numbers, and private error stack traces never enter Web Push banners or email bodies.

---

## 4. Component Quality Profile
- **Data Owned:** `hacos_notification_deliveries` (delivery status, retry queue, audit link) + shared writes to `notifications`, `push_delivery_logs`, `email_logs`.
- **Monitoring:** Admin Notification Health dashboard (extending existing `NotificationManagement.tsx`) tracks delivery success %, retry backlog, and expired push endpoints.
- **Testing:** Contract tests verify deduplication, non-mutability of essential CEO/approval alerts, and channel isolation on simulated SMTP failure.
