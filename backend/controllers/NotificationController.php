<?php
/**
 * @file NotificationController.php
 * Comprehensive Notification, Broadcast & Announcement Administration Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;
use HambakTech\Services\MailService;
use HambakTech\Services\AnnouncementEmailService;

class NotificationController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function ensureMessagingTables(): void
    {
        static $checked = false;
        if ($checked || \HambakTech\Core\SchemaSync::isStampFresh('notif_messaging_tables', 86400)) {
            $checked = true;
            return;
        }
        $checked = true;
        \HambakTech\Core\SchemaSync::markStampFresh('notif_messaging_tables');
        try {
            $this->db->execute(
                'CREATE TABLE IF NOT EXISTS broadcasts (
                    id VARCHAR(36) PRIMARY KEY,
                    title VARCHAR(191) NOT NULL,
                    message TEXT NOT NULL,
                    channel VARCHAR(32) NOT NULL DEFAULT "in_app",
                    type VARCHAR(32) NOT NULL DEFAULT "info",
                    target_role VARCHAR(32) NOT NULL DEFAULT "all",
                    user_id VARCHAR(36) NULL,
                    recipient_count INT NOT NULL DEFAULT 0,
                    sent_by VARCHAR(36) NULL,
                    sent_by_name VARCHAR(191) NULL,
                    status VARCHAR(32) NOT NULL DEFAULT "sent",
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $this->db->execute(
                'CREATE TABLE IF NOT EXISTS customer_messages (
                    id VARCHAR(36) PRIMARY KEY,
                    user_id VARCHAR(36) NOT NULL,
                    title VARCHAR(191) NOT NULL,
                    category ENUM("service", "system", "security", "billing") NOT NULL DEFAULT "system",
                    body TEXT NOT NULL,
                    is_read TINYINT(1) NOT NULL DEFAULT 0,
                    reference VARCHAR(100) NULL,
                    action_label VARCHAR(50) NULL,
                    action_link VARCHAR(255) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_cm_user (user_id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
        } catch (Throwable $e) {
            error_log('[NotificationController::ensureMessagingTables] ' . $e->getMessage());
        }
    }

    /**
     * 1. GET /api/admin/notifications/overview
     */
    public function overview(Request $request): void
    {
        Auth::requirePermission($request, 'notifications');

        $stats = $this->db->fetchOne(
            'SELECT
                COUNT(*) as total_inapp,
                SUM(CASE WHEN is_read = 1 THEN 1 ELSE 0 END) as read_count,
                SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) as unread_count
             FROM notifications'
        );

        $announcementCount = (int)($this->db->fetchOne('SELECT COUNT(*) as c FROM announcements WHERE status = "published"')['c'] ?? 0);

        $totalBroadcasts = 0;
        $recentBroadcasts = [];
        try {
            $bCount = $this->db->fetchOne('SELECT COUNT(*) as c FROM broadcasts');
            $totalBroadcasts = (int)($bCount['c'] ?? 0);
            $recentBroadcasts = $this->db->fetchAll('SELECT * FROM broadcasts ORDER BY created_at DESC LIMIT 10');
        } catch (Throwable) {
        }

        $emailLogsCount = 0;
        $recentEmailLogs = [];
        try {
            $eCount = $this->db->fetchOne('SELECT COUNT(*) as c FROM email_logs');
            $emailLogsCount = (int)($eCount['c'] ?? 0);
            $recentEmailLogs = $this->db->fetchAll('SELECT id, recipient, subject, status, "email" as channel, created_at FROM email_logs ORDER BY created_at DESC LIMIT 10');
        } catch (Throwable) {
        }

        $smsLogsCount = 0;
        $recentSmsLogs = [];
        try {
            $sCount = $this->db->fetchOne('SELECT COUNT(*) as c FROM sms_logs');
            $smsLogsCount = (int)($sCount['c'] ?? 0);
            $recentSmsLogs = $this->db->fetchAll('SELECT id, recipient, LEFT(message, 60) as subject, status, "sms" as channel, created_at FROM sms_logs ORDER BY created_at DESC LIMIT 10');
        } catch (Throwable) {
        }

        $recentLogs = array_merge($recentEmailLogs, $recentSmsLogs);
        usort($recentLogs, fn($a, $b) => strcmp((string)($b['created_at'] ?? ''), (string)($a['created_at'] ?? '')));
        $recentLogs = array_slice($recentLogs, 0, 15);

        $pushStats = [
            'subscriptions' => ['active' => 0, 'subscribed_users' => 0, 'android' => 0, 'ios' => 0, 'desktop' => 0],
            'deliveries' => ['total' => 0, 'sent' => 0, 'failed' => 0, 'expired' => 0, 'pending' => 0],
            'recent_errors' => [],
        ];
        try {
            $pushStats = (new \HambakTech\Services\WebPushService($this->db))->getAdminStats();
        } catch (Throwable) {
        }

        Response::success([
            'metrics' => [
                'total_in_app' => (int)($stats['total_inapp'] ?? 0),
                'read_in_app' => (int)($stats['read_count'] ?? 0),
                'unread_in_app' => (int)($stats['unread_count'] ?? 0),
                'total_broadcasts' => $totalBroadcasts,
                'active_announcements' => $announcementCount,
                'email_logs_count' => $emailLogsCount,
                'sms_logs_count' => $smsLogsCount,
                'active_push_subscriptions' => (int)($pushStats['subscriptions']['active'] ?? 0),
                'push_sent' => (int)($pushStats['deliveries']['sent'] ?? 0),
                'push_failed' => (int)($pushStats['deliveries']['failed'] ?? 0),
                'push_pending' => (int)($pushStats['deliveries']['pending'] ?? 0),
            ],
            'push_stats' => $pushStats,
            'recent_broadcasts' => $recentBroadcasts,
            'recent_logs' => $recentLogs,
            'in_app' => [
                'total' => (int)($stats['total_inapp'] ?? 0),
                'read' => (int)($stats['read_count'] ?? 0),
                'unread' => (int)($stats['unread_count'] ?? 0),
            ],
            'announcements_count' => $announcementCount,
        ]);
    }

    /**
     * 2. GET /api/admin/notifications/broadcasts
     */
    public function listBroadcasts(Request $request): void
    {
        Auth::requirePermission($request, 'notifications');

        $broadcasts = [];
        try {
            $broadcasts = $this->db->fetchAll('SELECT * FROM broadcasts ORDER BY created_at DESC LIMIT 50');
        } catch (Throwable) {
        }

        $notifications = $this->db->fetchAll(
            'SELECT n.id, n.user_id, n.title, n.message, n.type, n.is_read, n.created_at, u.full_name as recipient_name, u.email as recipient_email
             FROM notifications n
             LEFT JOIN users u ON u.id = n.user_id
             ORDER BY n.created_at DESC LIMIT 50'
        );

        Response::success([
            'broadcasts' => $broadcasts,
            'notifications' => $notifications,
        ]);
    }

    /**
     * 3. POST /api/admin/notifications/broadcast
     */
    public function sendBroadcast(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'notifications');
        $this->ensureMessagingTables();

        $title = mb_substr(trim((string)$request->input('title', '')), 0, 191);
        $message = trim((string)$request->input('message', ''));
        $channel = strtolower(trim((string)$request->input('channel', 'in_app')));
        $rawType = strtolower(trim((string)$request->input('type', 'info')));
        $notifType = match ($rawType) {
            'success' => 'success',
            'warning' => 'warning',
            'alert', 'security', 'critical', 'error' => 'alert',
            default => 'info',
        };
        $msgCategory = match ($rawType) {
            'security' => 'security',
            'billing' => 'billing',
            'service' => 'service',
            default => 'system',
        };
        $targetRole = mb_substr(trim((string)($request->input('target_role') ?? $request->input('target_audience') ?? $request->input('target_tier', 'all'))), 0, 32);
        $rawUserId = $request->input('user_id');
        $specificUserId = ($rawUserId !== null && trim((string)$rawUserId) !== '' && strtolower(trim((string)$rawUserId)) !== 'null')
            ? mb_substr(trim((string)$rawUserId), 0, 36)
            : null;

        if ($title === '' || $message === '') {
            Response::error('Title and message are required for broadcast.', 422);
            return;
        }

        if ($specificUserId !== null) {
            $recipients = $this->db->fetchAll('SELECT id, email, full_name FROM users WHERE id = :id AND status = "active"', ['id' => $specificUserId]);
            if (empty($recipients)) {
                Response::error('Targeted active user account not found for the supplied user_id.', 404);
                return;
            }
        } else {
            $sql = 'SELECT id, email, full_name FROM users WHERE status = "active"';
            $params = [];
            if ($targetRole === 'customer' || $targetRole === 'all_customers' || $targetRole === 'customers') {
                $sql .= ' AND role IN ("customer", "agent")';
            } elseif ($targetRole === 'admin' || $targetRole === 'admins' || $targetRole === 'superadmin') {
                $sql .= ' AND role IN ("admin", "superadmin")';
            } elseif (in_array($targetRole, ['1', '2', '3', 'tier_1', 'tier_2', 'tier_3'], true)) {
                $tierNum = (int)preg_replace('/\D/', '', $targetRole);
                $sql .= ' AND role IN ("customer", "agent") AND tier = :tier';
                $params['tier'] = $tierNum;
            } elseif ($targetRole === 'verified_kyc') {
                $sql .= ' AND role IN ("customer", "agent") AND kyc_status = "verified"';
            } elseif ($targetRole === 'all' || $targetRole === 'all_users') {
                // Keep existing 'all' targeting customers by default unless all_users requested
                if ($targetRole === 'all') {
                    $sql .= ' AND role IN ("customer", "agent")';
                }
            } else {
                $sql .= ' AND role IN ("customer", "agent")';
            }
            $recipients = $this->db->fetchAll($sql, $params);
        }

        $count = 0;
        $inboxFailed = 0;
        $broadcastId = Security::generateUuid();

        foreach ($recipients as $u) {
            $notifId = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
                 VALUES (:id, :uid, :title, :msg, :type, 0, NOW())',
                [
                    'id' => $notifId,
                    'uid' => $u['id'],
                    'title' => $title,
                    'msg' => $message,
                    'type' => $notifType,
                ]
            );

            try {
                $this->db->execute(
                    'INSERT INTO customer_messages (id, user_id, title, category, body, is_read, reference, created_at)
                     VALUES (:id, :uid, :title, :cat, :body, 0, :ref, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $u['id'],
                        'title' => $title,
                        'cat' => $msgCategory,
                        'body' => $message,
                        'ref' => $broadcastId,
                    ]
                );
            } catch (Throwable $e) {
                $inboxFailed++;
                error_log('[NotificationController::sendBroadcast] customer_messages insert failed for ' . $u['id'] . ': ' . $e->getMessage());
            }

            $count++;
        }

        $emailDelivery = null;
        if (str_contains($channel, 'email') || $channel === 'all') {
            try {
                $emailSvc = new AnnouncementEmailService($this->db);
                $emailDelivery = $emailSvc->dispatchForAnnouncement([
                    'id' => 'broadcast:' . $broadcastId,
                    'title' => $title,
                    'content' => $message,
                    'category' => $rawType,
                    'status' => 'published',
                    'target_audience' => $specificUserId !== null ? 'specific_user' : $targetRole,
                    'target_user_id' => $specificUserId,
                    'created_at' => date('Y-m-d H:i:s'),
                ], [
                    'recipients' => $recipients,
                    'source' => 'broadcast',
                ]);
            } catch (Throwable $e) {
                Security::logPrivateError('NotificationBroadcastEmail', $e);
                $emailDelivery = [
                    'triggered' => true,
                    'sent' => 0,
                    'failed' => count($recipients),
                    'skipped_duplicates' => 0,
                    'errors' => ['Email delivery service temporarily unavailable.'],
                ];
            }
        }

        $this->db->execute(
            'INSERT INTO broadcasts (id, title, message, channel, type, target_role, user_id, recipient_count, sent_by, sent_by_name, status, created_at)
             VALUES (:id, :title, :msg, :ch, :tp, :role, :uid, :cnt, :by, :byname, "sent", NOW())',
            [
                'id' => $broadcastId,
                'title' => $title,
                'msg' => $message,
                'ch' => mb_substr($channel ?: 'in_app', 0, 32),
                'tp' => mb_substr($notifType, 0, 32),
                'role' => $targetRole !== '' ? $targetRole : 'all',
                'uid' => $specificUserId,
                'cnt' => $count,
                'by' => $admin['id'],
                'byname' => mb_substr((string)($admin['full_name'] ?? 'Super Admin'), 0, 191),
            ]
        );

        // Audit log
        $this->db->execute(
            'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
             VALUES (:id, :uid, :email, "NOTIFICATION_BROADCAST", :details, :ip, NOW())',
            [
                'id' => Security::generateUuid(),
                'uid' => $admin['id'],
                'email' => $admin['email'],
                'details' => json_encode([
                    'broadcast_id' => $broadcastId,
                    'title' => $title,
                    'channel' => $channel,
                    'recipient_count' => $count,
                    'inbox_failed' => $inboxFailed,
                    'target_role' => $targetRole,
                    'user_id' => $specificUserId,
                    'email_delivery' => $emailDelivery,
                ]),
                'ip' => $request->getIp(),
            ]
        );

        Response::success([
            'id' => $broadcastId,
            'recipient_count' => $count,
            'dispatched_count' => $count,
            'inbox_failed' => $inboxFailed,
            'email_delivery' => $emailDelivery,
            'announcement' => [
                'id' => $broadcastId,
                'title' => $title,
                'message' => $message,
                'channel' => $channel,
                'recipient_count' => $count,
            ],
        ], "Notification broadcast dispatched to {$count} account(s).");
    }

    /**
     * 4. GET /api/admin/announcements
     */
    public function listAnnouncements(Request $request): void
    {
        Auth::requirePermission($request, 'notifications');

        try {
            \HambakTech\Core\SchemaSync::syncWebPushAndAnnouncementsSchema($this->db);
            $this->publishDueScheduledAnnouncements();
        } catch (Throwable) {
        }

        $emailSvc = new AnnouncementEmailService($this->db);
        $emailSvc->ensureSchema();

        $announcements = $this->db->fetchAll(
            'SELECT * FROM announcements ORDER BY is_pinned DESC, created_at DESC'
        );

        $ids = array_map(fn($row) => (string)$row['id'], $announcements);
        $statsMap = $emailSvc->getDeliveryStatsMap($ids);

        // Compute in-app read/unread stats per announcement
        $readMap = [];
        try {
            $rRows = $this->db->fetchAll(
                "SELECT action_link, COUNT(*) AS total_sent, SUM(CASE WHEN is_read = 1 THEN 1 ELSE 0 END) AS read_cnt
                 FROM notifications
                 WHERE action_link LIKE '#announcement:%'
                 GROUP BY action_link"
            );
            foreach ($rRows as $rr) {
                $aid = str_replace('#announcement:', '', (string)$rr['action_link']);
                $tot = (int)($rr['total_sent'] ?? 0);
                $rd = (int)($rr['read_cnt'] ?? 0);
                $readMap[$aid] = ['delivered' => $tot, 'read' => $rd, 'unread' => max(0, $tot - $rd)];
            }
        } catch (Throwable) {
        }

        foreach ($announcements as &$a) {
            $aid = (string)$a['id'];
            $a['is_pinned'] = (bool)$a['is_pinned'];
            $a['is_active'] = ($a['status'] ?? 'published') === 'published';
            $a['message'] = $a['content'] ?? '';
            $a['target_audience'] = $a['target_audience'] ?? 'all_customers';
            $a['target_user_id'] = $a['target_user_id'] ?? null;
            $a['service_category'] = $a['service_category'] ?? null;
            $a['scheduled_at'] = $a['scheduled_at'] ?? null;
            $a['expires_at'] = $a['expires_at'] ?? null;
            $a['cancelled_at'] = $a['cancelled_at'] ?? null;
            $a['email_stats'] = $statsMap[$aid] ?? [
                'sent_count' => 0,
                'failed_count' => 0,
                'total_logged' => 0,
                'last_sent_at' => null,
            ];
            $a['in_app_stats'] = $readMap[$aid] ?? ['delivered' => 0, 'read' => 0, 'unread' => 0];
        }

        Response::success(['announcements' => $announcements]);
    }

    /**
     * 5. POST /api/admin/announcements & PUT /api/admin/announcements/:id
     */
    public function saveAnnouncement(Request $request, array $params = []): void
    {
        $admin = Auth::requirePermission($request, 'notifications');
        try {
            \HambakTech\Core\SchemaSync::syncWebPushAndAnnouncementsSchema($this->db);
        } catch (Throwable) {
        }
        $emailSvc = new AnnouncementEmailService($this->db);
        $emailSvc->ensureSchema();

        $id = trim((string)($params['id'] ?? $request->input('id', '')));
        $title = trim((string)$request->input('title', ''));
        $content = trim((string)($request->input('content') ?: $request->input('message') ?: ''));
        $rawCat = strtolower(trim((string)($request->input('category') ?: $request->input('type') ?: 'general')));
        $allowedCats = [
            'general',
            'service_availability',
            'service_outage',
            'service_restoration',
            'maintenance',
            'update',
            'offer',
            'promotional',
            'security',
            'emergency',
        ];
        $category = in_array($rawCat, $allowedCats, true) ? $rawCat : match ($rawCat) {
            'warning' => 'maintenance',
            'alert' => 'emergency',
            'success' => 'service_restoration',
            default => 'general',
        };
        $isPinned = (bool)$request->input('is_pinned', false);
        $isActive = $request->input('is_active');
        $rawStatus = strtolower(trim((string)($request->input('status') ?? '')));
        $scheduledAtRaw = trim((string)($request->input('scheduled_at') ?? ''));
        $expiresAtRaw = trim((string)($request->input('expires_at') ?? ''));
        $scheduledAt = $scheduledAtRaw !== '' ? date('Y-m-d H:i:s', strtotime($scheduledAtRaw)) : null;
        $expiresAt = $expiresAtRaw !== '' ? date('Y-m-d H:i:s', strtotime($expiresAtRaw)) : null;

        if ($scheduledAt !== null && strtotime($scheduledAt) > time() + 30 && $rawStatus !== 'draft' && $rawStatus !== 'cancelled') {
            $status = 'scheduled';
        } elseif (in_array($rawStatus, ['draft', 'published', 'scheduled', 'cancelled'], true)) {
            $status = $rawStatus;
        } else {
            $status = ($isActive === false || $isActive === 0 || $isActive === '0' || $isActive === 'false') ? 'draft' : 'published';
        }

        $targetAudience = AnnouncementEmailService::normalizeAudience(
            (string)($request->input('target_audience') ?? $request->input('target_role') ?? 'all_customers')
        );
        $targetUserId = trim((string)($request->input('target_user_id') ?? $request->input('user_id') ?? ''));
        $serviceCategory = strtolower(trim((string)($request->input('service_category') ?? '')));
        if ($targetUserId !== '') {
            $targetAudience = 'specific_user';
        }

        if (empty($title) || empty($content)) {
            Response::error('Title and announcement content are required.', 422);
        }

        if (empty($id)) {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO announcements (id, title, content, category, target_audience, target_user_id, service_category, is_pinned, status, scheduled_at, expires_at, author, created_at, updated_at)
                 VALUES (:id, :title, :content, :cat, :aud, :tuid, :scat, :pinned, :st, :sch, :exp, :author, NOW(), NOW())',
                [
                    'id' => $id,
                    'title' => $title,
                    'content' => $content,
                    'cat' => $category,
                    'aud' => $targetAudience,
                    'tuid' => $targetUserId !== '' ? $targetUserId : null,
                    'scat' => $serviceCategory !== '' ? $serviceCategory : null,
                    'pinned' => $isPinned ? 1 : 0,
                    'st' => $status,
                    'sch' => $scheduledAt,
                    'exp' => $expiresAt,
                    'author' => $admin['full_name'] ?? 'Super Admin',
                ]
            );
        } else {
            $this->db->execute(
                'UPDATE announcements
                 SET title = :title, content = :content, category = :cat, target_audience = :aud, target_user_id = :tuid,
                     service_category = :scat, is_pinned = :pinned, status = :st, scheduled_at = :sch, expires_at = :exp, updated_at = NOW()
                 WHERE id = :id',
                [
                    'id' => $id,
                    'title' => $title,
                    'content' => $content,
                    'cat' => $category,
                    'aud' => $targetAudience,
                    'tuid' => $targetUserId !== '' ? $targetUserId : null,
                    'scat' => $serviceCategory !== '' ? $serviceCategory : null,
                    'pinned' => $isPinned ? 1 : 0,
                    'st' => $status,
                    'sch' => $scheduledAt,
                    'exp' => $expiresAt,
                ]
            );
        }

        $saved = $this->db->fetchOne('SELECT * FROM announcements WHERE id = :id', ['id' => $id]);
        $emailDelivery = [
            'triggered' => false,
            'reason' => $status === 'scheduled' ? 'scheduled_for_later' : 'inactive_or_draft',
            'total_targeted' => 0,
            'sent' => 0,
            'failed' => 0,
            'skipped_duplicates' => 0,
            'errors' => [],
        ];
        $pushDelivery = ['users' => 0, 'targeted' => 0, 'sent' => 0, 'failed' => 0, 'expired' => 0, 'skipped' => 0];
        $inAppCreated = 0;

        if ($saved && $status === 'published' && AnnouncementEmailService::isDeliverable($saved)) {
            $dispatchRes = $this->deliverAnnouncementNow($saved, $emailSvc);
            $inAppCreated = $dispatchRes['in_app_created'];
            $emailDelivery = $dispatchRes['email_delivery'];
            $pushDelivery = $dispatchRes['push_delivery'];
        }

        if ($saved) {
            $saved['is_pinned'] = (bool)$saved['is_pinned'];
            $saved['is_active'] = ($saved['status'] ?? 'published') === 'published';
            $saved['message'] = $saved['content'] ?? '';
        }

        $msg = 'Announcement saved successfully.';
        if ($status === 'scheduled') {
            $msg = "Announcement scheduled for {$scheduledAt}. It will publish automatically when due.";
        } elseif ($status === 'published') {
            $msg = sprintf(
                'Announcement published (%d in-app, %d push sent, %d emails sent, %d failed).',
                $inAppCreated,
                (int)($pushDelivery['sent'] ?? 0),
                (int)($emailDelivery['sent'] ?? 0),
                (int)($emailDelivery['failed'] ?? 0)
            );
        } elseif ($status === 'draft') {
            $msg = 'Announcement saved as draft (inactive — not delivered to dashboards or emails).';
        }

        Response::success([
            'id' => $id,
            'announcement' => $saved,
            'in_app_notifications_created' => $inAppCreated,
            'email_delivery' => $emailDelivery,
            'push_delivery' => $pushDelivery,
        ], $msg);
    }

    /**
     * Resolves targeted recipients (including optional service_category) and dispatches
     * in-app notifications, email, and background Web Push without duplicates.
     */
    private function deliverAnnouncementNow(array $saved, AnnouncementEmailService $emailSvc): array
    {
        $targetAudience = (string)($saved['target_audience'] ?? 'all_customers');
        $targetUserId = trim((string)($saved['target_user_id'] ?? ''));
        $serviceCat = strtolower(trim((string)($saved['service_category'] ?? '')));
        $cat = strtolower(trim((string)($saved['category'] ?? 'general')));
        $id = (string)$saved['id'];

        $recipients = [];
        if ($serviceCat !== '' && in_array($serviceCat, ['airtime', 'data', 'cable', 'electricity', 'exam', 'bulksms'], true) && $targetUserId === '') {
            try {
                $recipients = $this->db->fetchAll(
                    "SELECT DISTINCT u.id, u.full_name, u.email, u.role
                     FROM telecom_orders o
                     INNER JOIN users u ON u.id = o.user_id
                     WHERE u.role = 'customer' AND LOWER(COALESCE(o.service_type,'')) = ?
                     LIMIT 1000",
                    [$serviceCat]
                );
            } catch (Throwable) {
            }
        }
        if (empty($recipients)) {
            $recipients = $emailSvc->resolveRecipients($targetAudience, $targetUserId !== '' ? $targetUserId : null);
        }

        $inAppCreated = 0;
        $emailDelivery = ['triggered' => false, 'sent' => 0, 'failed' => 0, 'skipped_duplicates' => 0, 'errors' => []];
        $pushDelivery = ['users' => 0, 'targeted' => 0, 'sent' => 0, 'failed' => 0, 'expired' => 0, 'skipped' => 0];

        try {
            $inAppCreated = $emailSvc->ensureInAppNotifications($saved, $recipients);
            // Tag inserted announcement notifications with category
            $notifCat = in_array($cat, ['service_availability', 'service_outage', 'service_restoration', 'maintenance'], true)
                ? 'service_availability'
                : (in_array($cat, ['security', 'emergency'], true) ? 'security' : 'announcement');
            try {
                $this->db->execute(
                    "UPDATE notifications SET category = ? WHERE action_link = ?",
                    [$notifCat, '#announcement:' . $id]
                );
            } catch (Throwable) {
            }

            $emailDelivery = $emailSvc->dispatchForAnnouncement($saved, [
                'recipients' => $recipients,
                'source' => 'announcement',
            ]);
        } catch (Throwable $e) {
            Security::logPrivateError('AnnouncementEmailDispatch', $e);
            $emailDelivery = [
                'triggered' => true,
                'sent' => 0,
                'failed' => 0,
                'skipped_duplicates' => 0,
                'errors' => ['Email delivery service temporarily unavailable.'],
            ];
        }

        // Dispatch Web Push to subscribed devices
        try {
            $userIds = array_values(array_filter(array_map(fn($r) => (string)($r['id'] ?? ''), $recipients)));
            if (!empty($userIds)) {
                $pushDelivery = (new \HambakTech\Services\WebPushService($this->db))->sendToUsers($userIds, [
                    'title' => (string)$saved['title'],
                    'body' => substr(strip_tags((string)($saved['content'] ?? '')), 0, 240),
                    'category' => in_array($cat, ['offer', 'promotional'], true) ? 'promotional' : ($cat === 'emergency' ? 'security' : 'announcement'),
                    'url' => '/dashboard/notifications',
                    'event_key' => 'announcement:' . $id,
                ]);
            }
        } catch (Throwable) {
        }

        return [
            'in_app_created' => $inAppCreated,
            'email_delivery' => $emailDelivery,
            'push_delivery' => $pushDelivery,
        ];
    }

    private function publishDueScheduledAnnouncements(): int
    {
        $due = $this->db->fetchAll(
            "SELECT * FROM announcements WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= NOW() LIMIT 10"
        );
        if (empty($due)) {
            return 0;
        }
        $emailSvc = new AnnouncementEmailService($this->db);
        $count = 0;
        foreach ($due as $ann) {
            $this->db->execute("UPDATE announcements SET status = 'published', updated_at = NOW() WHERE id = ?", [$ann['id']]);
            $ann['status'] = 'published';
            $this->deliverAnnouncementNow($ann, $emailSvc);
            $count++;
        }
        return $count;
    }

    /**
     * POST /api/admin/announcements/:id/cancel
     */
    public function cancelAnnouncement(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'notifications');
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '') {
            Response::error('Announcement ID is required.', 422);
            return;
        }
        $this->db->execute(
            "UPDATE announcements SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id = ?",
            [$id]
        );
        Response::success(['id' => $id, 'status' => 'cancelled'], 'Announcement cancelled.');
    }

    /**
     * GET /api/admin/notifications/push-stats
     */
    public function pushStats(Request $request): void
    {
        Auth::requirePermission($request, 'notifications');
        $svc = new \HambakTech\Services\WebPushService($this->db);
        Response::success($svc->getAdminStats());
    }

    /**
     * POST /api/admin/notifications/push-deliveries/:id/retry
     */
    public function retryPushDelivery(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'notifications');
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '') {
            Response::error('Delivery ID is required.', 422);
            return;
        }
        try {
            $svc = new \HambakTech\Services\WebPushService($this->db);
            $res = $svc->retryDelivery($id);
            Response::success($res, ($res['status'] ?? '') === 'sent' ? 'Push retried successfully.' : 'Push retry attempted.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), $e->getCode() === 404 ? 404 : 400);
        }
    }

    /**
     * 6. POST /api/admin/announcements/:id/retry-emails
     * Safely retries ONLY failed deliveries; never re-emails recipients already marked 'sent'.
     */
    public function retryAnnouncementEmails(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'notifications');
        $id = trim((string)($params['id'] ?? ''));
        if ($id === '') {
            Response::error('Announcement ID is required.', 422);
        }

        $announcement = $this->db->fetchOne('SELECT * FROM announcements WHERE id = :id', ['id' => $id]);
        if (!$announcement) {
            Response::error('Announcement not found.', 404);
        }

        if (!AnnouncementEmailService::isDeliverable($announcement)) {
            Response::error('Only active/published announcements can dispatch emails.', 422);
        }

        $emailSvc = new AnnouncementEmailService($this->db);
        $emailDelivery = $emailSvc->dispatchForAnnouncement($announcement, [
            'source' => 'announcement',
            'retry_failed' => true,
        ]);

        Response::success([
            'id' => $id,
            'email_delivery' => $emailDelivery,
        ], sprintf(
            'Email retry finished: %d sent, %d skipped (already delivered), %d failed.',
            (int)($emailDelivery['sent'] ?? 0),
            (int)($emailDelivery['skipped_duplicates'] ?? 0),
            (int)($emailDelivery['failed'] ?? 0)
        ));
    }

    /**
     * 7. DELETE /api/admin/announcements/:id
     */
    public function deleteAnnouncement(Request $request, array $params): void
    {
        Auth::requirePermission($request, 'notifications');
        $id = $params['id'] ?? '';
        $this->db->execute('DELETE FROM announcements WHERE id = :id', ['id' => $id]);
        try {
            $this->db->execute('DELETE FROM notifications WHERE action_link = :alink', ['alink' => '#announcement:' . $id]);
        } catch (Throwable) {
        }
        try {
            $this->db->execute('DELETE FROM announcement_email_deliveries WHERE announcement_id = :aid', ['aid' => $id]);
        } catch (Throwable) {
        }
        Response::success(['id' => $id], 'Announcement removed successfully.');
    }
}
