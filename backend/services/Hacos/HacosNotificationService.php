<?php
/**
 * @file HacosNotificationService.php
 * HACOS Phase AA — Multi-Channel Governance Notification Engine.
 *
 * Dispatches real notifications across:
 *   1. In-App Notification Center (`notifications` table)
 *   2. Email via `MailService` (SMTP socket when configured)
 *   3. SMS via `SmsService` (Termii when configured, for high/critical alerts & escalations)
 *   4. Web Push via `WebPushService` (VAPID push_subscriptions when subscribed)
 *
 * Guarantees:
 * - Never blocks or crashes core governance transactions on transient channel failures.
 * - Redacts sensitive details before logging in `hacos_notification_logs`.
 * - Resolves human recipients cleanly from explicit user IDs, department heads, or active superadmins.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Security;
use HambakTech\Services\MailService;
use HambakTech\Services\SmsService;
use HambakTech\Services\WebPushService;
use Throwable;

class HacosNotificationService
{
    /**
     * Dispatch a governance notification to targeted console users across configured channels.
     *
     * @param array<int, string> $recipientUserIds
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public static function dispatch(
        Database $db,
        string $eventType,
        string $title,
        string $message,
        array $recipientUserIds = [],
        array $options = []
    ): array {
        $deptCode = strtoupper(trim((string)($options['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $severity = strtolower(trim((string)($options['severity'] ?? 'info')));
        if (!in_array($severity, ['info', 'warning', 'high', 'critical'], true)) {
            $severity = 'info';
        }
        $resourceType = mb_substr(trim((string)($options['resource_type'] ?? 'hacos')), 0, 64);
        $resourceId = isset($options['resource_id']) && trim((string)$options['resource_id']) !== ''
            ? mb_substr(trim((string)$options['resource_id']), 0, 64)
            : null;
        $actionLink = trim((string)($options['action_link'] ?? '/admin/hacos'));
        $sendEmail = array_key_exists('email', $options) ? (bool)$options['email'] : true;
        $sendSms = array_key_exists('sms', $options) ? (bool)$options['sms'] : in_array($severity, ['high', 'critical'], true);
        $sendPush = array_key_exists('web_push', $options) ? (bool)$options['web_push'] : true;

        $recipients = self::resolveRecipients($db, $recipientUserIds, $deptCode, !empty($options['include_ceo']));
        if (empty($recipients)) {
            return ['ok' => true, 'recipients_count' => 0, 'deliveries' => []];
        }

        $safeTitle = mb_substr(trim($title), 0, 180) ?: 'HACOS Governance Alert';
        $safeMsg = mb_substr(trim($message), 0, 2000);
        $deliveries = [];

        $mailSvc = null;
        if ($sendEmail) {
            try {
                $candidate = new MailService();
                if ($candidate->isConfigured()) {
                    $mailSvc = $candidate;
                }
            } catch (Throwable) {
                $mailSvc = null;
            }
        }

        $smsSvc = null;
        if ($sendSms) {
            try {
                $candidate = new SmsService($db);
                if ($candidate->isConfigured()) {
                    $smsSvc = $candidate;
                }
            } catch (Throwable) {
                $smsSvc = null;
            }
        }

        $pushSvc = null;
        if ($sendPush) {
            try {
                $pushSvc = new WebPushService($db);
            } catch (Throwable) {
                $pushSvc = null;
            }
        }

        foreach ($recipients as $user) {
            $uid = (string)$user['id'];
            $email = trim((string)($user['email'] ?? ''));
            $phone = trim((string)($user['phone'] ?? ''));
            $fullName = trim((string)($user['full_name'] ?? 'Executive Reviewer'));

            // 1. In-App notification record
            $inAppStatus = 'sent';
            $inAppErr = null;
            $notifType = match ($severity) {
                'critical', 'high' => 'alert',
                'warning' => 'warning',
                default => 'info',
            };
            try {
                $db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, created_at)
                     VALUES (:id, :uid, :ttl, :msg, :tp, 0, :lnk, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $uid,
                        'ttl' => $safeTitle,
                        'msg' => $safeMsg,
                        'tp' => $notifType,
                        'lnk' => mb_substr($actionLink, 0, 255),
                    ]
                );
            } catch (Throwable $e) {
                $inAppStatus = 'failed';
                $inAppErr = mb_substr($e->getMessage(), 0, 240);
            }
            self::logAttempt($db, $eventType, 'in_app', $uid, $uid, $deptCode, $severity, $safeTitle, $inAppStatus, $inAppErr, $resourceType, $resourceId);
            $deliveries[] = ['user_id' => $uid, 'channel' => 'in_app', 'status' => $inAppStatus];

            // 2. Email notification (SMTP when configured)
            if ($sendEmail) {
                if ($mailSvc !== null && $email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
                    try {
                        $sender = $mailSvc->getSenderIdentity('notifications@hambaktech.com.ng', 'HambakTech HACOS', 'support@hambaktech.com.ng');
                        $html = '<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">'
                            . '<p style="font-size:12px;color:#4f46e5;font-weight:700;text-transform:uppercase;margin:0 0 8px;">HAMBAKTECH HACOS · ' . htmlspecialchars($deptCode, ENT_QUOTES, 'UTF-8') . '</p>'
                            . '<h2 style="font-size:18px;color:#0f172a;margin:0 0 12px;">' . htmlspecialchars($safeTitle, ENT_QUOTES, 'UTF-8') . '</h2>'
                            . '<p style="font-size:14px;color:#334155;line-height:1.6;white-space:pre-line;">' . htmlspecialchars($safeMsg, ENT_QUOTES, 'UTF-8') . '</p>'
                            . '<p style="font-size:12px;color:#64748b;margin-top:20px;">Severity: <strong>' . htmlspecialchars(strtoupper($severity), ENT_QUOTES, 'UTF-8') . '</strong></p>'
                            . '</div>';
                        $mailRes = $mailSvc->send($email, $fullName, "[HACOS {$deptCode}] {$safeTitle}", $html, null, $sender + [
                            'text_body' => "HAMBAKTECH HACOS ({$deptCode})\n{$safeTitle}\n\n{$safeMsg}",
                            'audit_action' => 'HACOS_EMAIL_NOTIFICATION',
                        ]);
                        $ok = !empty($mailRes['sent']) || !empty($mailRes['success']);
                        $status = $ok ? 'sent' : 'failed';
                        $err = $ok ? null : mb_substr((string)($mailRes['error'] ?? 'SMTP dispatch failed'), 0, 240);
                    } catch (Throwable $e) {
                        $status = 'failed';
                        $err = mb_substr($e->getMessage(), 0, 240);
                    }
                    self::logAttempt($db, $eventType, 'email', $uid, self::maskContact($email), $deptCode, $severity, $safeTitle, $status, $err, $resourceType, $resourceId);
                    $deliveries[] = ['user_id' => $uid, 'channel' => 'email', 'status' => $status];
                } else {
                    self::logAttempt($db, $eventType, 'email', $uid, self::maskContact($email), $deptCode, $severity, $safeTitle, 'skipped', $mailSvc === null ? 'SMTP not configured' : 'No valid email', $resourceType, $resourceId);
                }
            }

            // 3. SMS notification (Termii when configured and high/critical)
            if ($sendSms) {
                if ($smsSvc !== null && $phone !== '') {
                    try {
                        $smsBody = "HACOS [{$deptCode}]: {$safeTitle}. " . mb_substr($safeMsg, 0, 120);
                        $smsRes = $smsSvc->send($phone, $smsBody, ['channel' => 'generic']);
                        $ok = !empty($smsRes['sent']) || !empty($smsRes['delivered']);
                        $status = $ok ? 'sent' : 'failed';
                        $err = $ok ? null : mb_substr((string)($smsRes['error'] ?? 'Termii dispatch failed'), 0, 240);
                    } catch (Throwable $e) {
                        $status = 'failed';
                        $err = mb_substr($e->getMessage(), 0, 240);
                    }
                    self::logAttempt($db, $eventType, 'sms', $uid, self::maskContact($phone), $deptCode, $severity, $safeTitle, $status, $err, $resourceType, $resourceId);
                    $deliveries[] = ['user_id' => $uid, 'channel' => 'sms', 'status' => $status];
                } else {
                    self::logAttempt($db, $eventType, 'sms', $uid, self::maskContact($phone), $deptCode, $severity, $safeTitle, 'skipped', $smsSvc === null ? 'Termii SMS API not configured' : 'No phone on profile', $resourceType, $resourceId);
                }
            }

            // 4. Web Push notification
            if ($sendPush && $pushSvc !== null) {
                try {
                    $pushRes = $pushSvc->sendToUser($uid, [
                        'title' => "[HACOS] {$safeTitle}",
                        'body' => mb_substr($safeMsg, 0, 200),
                        'category' => 'security',
                        'url' => $actionLink,
                        'event_key' => $eventType . ':' . ($resourceId ?? $uid),
                    ]);
                    $targeted = (int)($pushRes['targeted'] ?? 0);
                    $sent = (int)($pushRes['sent'] ?? 0);
                    $status = $targeted === 0 ? 'skipped' : ($sent > 0 ? 'sent' : 'failed');
                    $err = $targeted === 0 ? 'No active push subscription' : ($sent > 0 ? null : 'Push delivery failed');
                    self::logAttempt($db, $eventType, 'web_push', $uid, $uid, $deptCode, $severity, $safeTitle, $status, $err, $resourceType, $resourceId);
                    $deliveries[] = ['user_id' => $uid, 'channel' => 'web_push', 'status' => $status];
                } catch (Throwable $e) {
                    self::logAttempt($db, $eventType, 'web_push', $uid, $uid, $deptCode, $severity, $safeTitle, 'failed', mb_substr($e->getMessage(), 0, 240), $resourceType, $resourceId);
                }
            }
        }

        return [
            'ok' => true,
            'recipients_count' => count($recipients),
            'deliveries' => $deliveries,
        ];
    }

    /**
     * Convenience wrapper for Task lifecycle events (assigned, awaiting verification, verified, rejected, revision_requested).
     */
    public static function notifyTaskEvent(
        Database $db,
        string $eventType,
        array $task,
        string $message,
        array $extraUserIds = [],
        string $severity = 'info'
    ): void {
        try {
            $uids = $extraUserIds;
            if (!empty($task['assignee_user_id'])) {
                $uids[] = (string)$task['assignee_user_id'];
            }
            if (!empty($task['created_by_user_id'])) {
                $uids[] = (string)$task['created_by_user_id'];
            }
            $dept = strtoupper((string)($task['department_code'] ?? 'EXEC')) ?: 'EXEC';
            $eventLabelMap = [
                'task_assigned' => 'New Task Assigned',
                'task_pending_verification' => 'Ready for Review',
                'task_verified' => 'Work Verified',
                'task_rejected' => 'Task Declined',
                'task_revision_requested' => 'Changes Requested',
            ];
            $friendlyEvent = $eventLabelMap[$eventType] ?? ucwords(str_replace('_', ' ', $eventType));
            $taskRef = trim((string)($task['title'] ?? $task['task_code'] ?? 'Department Task'));
            self::dispatch(
                $db,
                $eventType,
                mb_substr("{$friendlyEvent}: {$taskRef}", 0, 175),
                $message,
                array_values(array_unique(array_filter($uids))),
                [
                    'department_code' => $dept,
                    'severity' => $severity,
                    'resource_type' => 'project_task',
                    'resource_id' => (string)($task['id'] ?? ''),
                    'action_link' => '/admin/hacos/tasks-projects',
                    'include_ceo' => $eventType === 'task_pending_verification' || $severity === 'critical',
                ]
            );
        } catch (Throwable) {
        }
    }

    /**
     * Convenience wrapper for Governance Approval requests & decisions.
     */
    public static function notifyApprovalEvent(Database $db, string $eventType, array $approval, string $message): void
    {
        try {
            $uids = [];
            if (!empty($approval['requested_by_user_id']) && $eventType !== 'approval_requested') {
                $uids[] = (string)$approval['requested_by_user_id'];
            }
            if (!empty($approval['decided_by_user_id']) && $eventType === 'approval_executed') {
                $uids[] = (string)$approval['decided_by_user_id'];
            }
            $tier = (int)($approval['tier'] ?? 3);
            $severity = $tier >= 4 ? 'high' : 'info';
            $dept = strtoupper((string)($approval['department_code'] ?? 'EXEC')) ?: 'EXEC';
            $code = (string)($approval['approval_code'] ?? '');
            $proposed = (string)($approval['plain_summary']['proposed_action'] ?? ucwords(str_replace('_', ' ', (string)($approval['action_type'] ?? 'Governance Action'))));
            $prefixMap = [
                'approval_requested' => $tier >= 4 ? 'CEO Decision Needed' : 'Approval Requested',
                'approval_approved' => 'Request Approved',
                'approval_rejected' => 'Request Declined',
                'approval_executed' => 'Approved Action Completed',
                'approval_clarification_requested' => 'Reviewer Asked a Question',
                'approval_clarification_responded' => 'Question Answered — Ready for Review',
            ];
            $prefix = $prefixMap[$eventType] ?? 'Approval Update';
            $humanTitle = mb_substr("{$prefix} ({$code}): {$proposed}", 0, 175);

            self::dispatch(
                $db,
                $eventType,
                $humanTitle,
                $message,
                $uids,
                [
                    'department_code' => $dept,
                    'severity' => $severity,
                    'resource_type' => 'approval',
                    'resource_id' => (string)($approval['id'] ?? ''),
                    'action_link' => '/admin/hacos/approvals',
                    'include_ceo' => ($tier >= 4 || $eventType === 'approval_requested' || $eventType === 'approval_clarification_responded'),
                ]
            );
        } catch (Throwable) {
        }
    }

    /**
     * Convenience wrapper for budget threshold / hard-stop alerts and SLA escalations.
     */
    public static function notifyGovernanceAlert(
        Database $db,
        string $eventType,
        string $title,
        string $message,
        string $deptCode = 'EXEC',
        string $severity = 'high',
        ?string $resourceType = 'alert',
        ?string $resourceId = null
    ): void {
        try {
            self::dispatch($db, $eventType, $title, $message, [], [
                'department_code' => $deptCode,
                'severity' => $severity,
                'resource_type' => $resourceType,
                'resource_id' => $resourceId,
                'action_link' => '/admin/hacos/command-centre',
                'include_ceo' => true,
            ]);
        } catch (Throwable) {
        }
    }

    /**
     * @param array<int, string> $explicitUserIds
     * @return array<int, array<string, mixed>>
     */
    private static function resolveRecipients(Database $db, array $explicitUserIds, string $deptCode, bool $includeCeo): array
    {
        $ids = array_values(array_unique(array_filter(array_map('trim', $explicitUserIds))));
        try {
            if ($deptCode !== '' && $deptCode !== '*') {
                $heads = $db->fetchAll(
                    'SELECT user_id FROM hacos_user_department_scopes
                     WHERE department_code = :dc AND status = "active" AND is_department_head = 1',
                    ['dc' => $deptCode]
                );
                foreach ($heads as $h) {
                    if (!empty($h['user_id'])) {
                        $ids[] = (string)$h['user_id'];
                    }
                }
            }
            if ($includeCeo || empty($ids)) {
                $ceos = $db->fetchAll(
                    'SELECT id FROM users WHERE role = "superadmin" AND status = "active" LIMIT 5'
                );
                foreach ($ceos as $c) {
                    if (!empty($c['id'])) {
                        $ids[] = (string)$c['id'];
                    }
                }
            }
        } catch (Throwable) {
        }

        $ids = array_values(array_unique(array_filter($ids)));
        if (empty($ids)) {
            return [];
        }

        $ph = [];
        $params = [];
        foreach ($ids as $i => $uid) {
            $k = 'nuid_' . $i;
            $ph[] = ':' . $k;
            $params[$k] = $uid;
        }
        try {
            return $db->fetchAll(
                'SELECT id, full_name, email, phone_number AS phone, role FROM users WHERE id IN (' . implode(', ', $ph) . ') AND status = "active" LIMIT 20',
                $params
            );
        } catch (Throwable) {
            return [];
        }
    }

    private static function logAttempt(
        Database $db,
        string $eventType,
        string $channel,
        ?string $recipientUserId,
        ?string $recipientRef,
        string $deptCode,
        string $severity,
        string $title,
        string $status,
        ?string $error,
        ?string $resourceType,
        ?string $resourceId
    ): void {
        try {
            $db->execute(
                'INSERT INTO hacos_notification_logs
                 (id, event_type, channel, recipient_user_id, recipient_contact_masked, department_code, severity, title, status, error_message, resource_type, resource_id)
                 VALUES (:id, :ev, :ch, :ruid, :rref, :dc, :sev, :ttl, :st, :err, :rt, :rid)',
                [
                    'id' => Security::generateUuid(),
                    'ev' => substr($eventType, 0, 64),
                    'ch' => $channel,
                    'ruid' => $recipientUserId,
                    'rref' => $recipientRef ? mb_substr($recipientRef, 0, 120) : null,
                    'dc' => substr($deptCode, 0, 24),
                    'sev' => $severity,
                    'ttl' => mb_substr($title, 0, 180),
                    'st' => $status,
                    'err' => $error ? mb_substr($error, 0, 240) : null,
                    'rt' => $resourceType ? substr($resourceType, 0, 64) : null,
                    'rid' => $resourceId ? substr($resourceId, 0, 64) : null,
                ]
            );
        } catch (Throwable) {
        }
    }

    private static function maskContact(string $val): ?string
    {
        $clean = trim($val);
        if ($clean === '') {
            return null;
        }
        if (str_contains($clean, '@')) {
            [$local, $domain] = explode('@', $clean, 2);
            return substr($local, 0, 2) . '***@' . $domain;
        }
        return strlen($clean) > 4 ? str_repeat('*', strlen($clean) - 4) . substr($clean, -4) : '****';
    }
}
