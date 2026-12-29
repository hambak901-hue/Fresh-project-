<?php
/**
 * @file CustomerNotificationDispatcher.php
 * Unified Phase 6E Customer Lifecycle Notification Dispatcher.
 *
 * Centralizes customer notifications across:
 *   - `notifications` (in-app notification bell)
 *   - `customer_messages` (Customer Message Center)
 *   - `MailService` (RFC-5321 transactional SMTP email)
 *
 * Enforces:
 *   - Customer `notification_preferences` (`email_alerts`, etc.)
 *   - Stable `event_key` deduplication across in-app, message center, and email
 *   - Non-negotiable result release gate for `result_available` and manual completion alerts
 *   - Per-channel fault isolation (delivery failures never abort/corrupt completed orders)
 *   - Privacy-safe message rendering (never exposes internal storage paths or internal notes)
 *   - Audit logging of channel delivery statuses in `audit_logs`
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Security;

class CustomerNotificationDispatcher
{
    /** @var array<string, bool> */
    private static array $eventKeyColCache = [];

    /**
     * Dispatch a unified customer lifecycle notification.
     *
     * @param array{
     *   user_id: string,
     *   event?: string,
     *   event_key?: ?string,
     *   domain?: string,
     *   record_id?: ?string,
     *   reference?: string,
     *   title: string,
     *   message: string,
     *   notif_type?: string,
     *   category?: string,
     *   action_link?: string,
     *   action_label?: string,
     *   service_name?: string,
     *   status_label?: string,
     *   email_subject?: string,
     *   email_heading?: string,
     *   email_lead?: string,
     *   email_lead_html?: string,
     *   email_meta_rows?: array<string, string>,
     *   send_in_app?: bool,
     *   send_message?: bool,
     *   send_email?: bool,
     *   audit_action?: string,
     *   document_id?: ?string,
     *   document_version?: ?int,
     *   record?: ?array,
     *   require_released_document?: bool
     * } $payload
     *
     * @return array{
     *   dispatched: bool,
     *   blocked_reason: ?string,
     *   event: string,
     *   event_key: string,
     *   channels: array{notifications: string, customer_messages: string, email: string},
     *   email_error: ?string
     * }
     */
    public static function dispatch(Database $db, array $payload): array
    {
        $userId = trim((string)($payload['user_id'] ?? ''));
        $event = strtolower(trim((string)($payload['event'] ?? 'status_updated')));
        $domain = strtolower(trim((string)($payload['domain'] ?? 'service')));
        $recordId = trim((string)($payload['record_id'] ?? ''));
        $reference = trim((string)($payload['reference'] ?? ''));
        $title = trim((string)($payload['title'] ?? 'Service Order Update'));
        $message = trim((string)($payload['message'] ?? ''));

        $rawKey = trim((string)($payload['event_key'] ?? ''));
        if ($rawKey === '') {
            $scopeId = $recordId !== '' ? $recordId : ($reference !== '' ? $reference : substr(hash('sha256', $title . '|' . $message), 0, 24));
            $rawKey = "{$event}:{$domain}:{$scopeId}";
        }
        $eventKey = substr(preg_replace('/[^A-Za-z0-9:._\-]/', '_', $rawKey) ?? $rawKey, 0, 160);

        $result = [
            'dispatched' => false,
            'blocked_reason' => null,
            'event' => $event,
            'event_key' => $eventKey,
            'channels' => [
                'notifications' => 'skipped',
                'customer_messages' => 'skipped',
                'email' => 'skipped',
            ],
            'email_error' => null,
        ];

        if ($userId === '' || $title === '' || $message === '') {
            $result['blocked_reason'] = 'missing_required_fields';
            return $result;
        }

        // Enforce Phase 6E Release Gate Guard before releasing completion/result notices
        $gateViolation = self::checkReleaseGateViolation($db, $event, $domain, $recordId, $payload);
        if ($gateViolation !== null) {
            $result['blocked_reason'] = $gateViolation;
            self::writeAudit($db, $userId, 'CUSTOMER_NOTIFICATION_SKIPPED_UNRELEASED', [
                'event' => $event,
                'event_key' => $eventKey,
                'domain' => $domain,
                'record_id' => $recordId !== '' ? $recordId : null,
                'reference' => $reference !== '' ? $reference : null,
                'reason' => $gateViolation,
            ]);
            return $result;
        }

        $notifType = strtolower(trim((string)($payload['notif_type'] ?? 'info')));
        if (!in_array($notifType, ['info', 'success', 'warning', 'alert', 'error', 'security'], true)) {
            $notifType = 'info';
        }
        $category = trim((string)($payload['category'] ?? 'service'));
        if ($category === '') {
            $category = 'service';
        }
        $actionLink = trim((string)($payload['action_link'] ?? ($reference !== '' ? '#orders?ref=' . urlencode($reference) : '#services')));
        $actionLabel = trim((string)($payload['action_label'] ?? 'View Order'));

        $sendInApp = !array_key_exists('send_in_app', $payload) || !empty($payload['send_in_app']);
        $sendMessage = !array_key_exists('send_message', $payload) || !empty($payload['send_message']);
        $sendEmail = !array_key_exists('send_email', $payload) || !empty($payload['send_email']);

        // Load recipient profile & preferences cleanly
        $recipient = self::loadRecipientAndPrefs($db, $userId);
        $prefs = $recipient['prefs'];

        $inAppAllowed = ($prefs['in_app'] ?? null) !== false && ($prefs['in_app_alerts'] ?? null) !== false;
        $isSystemEmail = ($notifType === 'security') || !empty($payload['is_system']);
        $isPrefDisabled = static function ($val): bool {
            if ($val === false || $val === 0) {
                return true;
            }
            if (is_string($val)) {
                $norm = strtolower(trim($val));
                return $norm === '0' || $norm === 'false';
            }
            return false;
        };
        $emailAllowed = $isSystemEmail || (
            !$isPrefDisabled($prefs['email_alerts'] ?? null)
            && !$isPrefDisabled($prefs['email_notifications'] ?? null)
            && !$isPrefDisabled($prefs['email'] ?? null)
        );

        // 1. In-app Notification Bell (`notifications`)
        if ($sendInApp) {
            if (!$inAppAllowed) {
                $result['channels']['notifications'] = 'skipped_preference';
            } else {
                $result['channels']['notifications'] = self::insertNotification(
                    $db,
                    $userId,
                    $title,
                    $message,
                    $notifType,
                    $actionLink,
                    $eventKey
                );
            }
        }

        // 2. Customer Message Center (`customer_messages`)
        if ($sendMessage) {
            if (!$inAppAllowed) {
                $result['channels']['customer_messages'] = 'skipped_preference';
            } else {
                $result['channels']['customer_messages'] = self::insertCustomerMessage(
                    $db,
                    $userId,
                    $title,
                    $category,
                    $message,
                    $reference,
                    $actionLabel,
                    $actionLink,
                    $eventKey
                );
            }
        }

        // 3. Transactional Email (`MailService`)
        if ($sendEmail) {
            if (!$emailAllowed) {
                $result['channels']['email'] = 'skipped_preference';
            } elseif (
                $result['channels']['notifications'] === 'deduplicated'
                || $result['channels']['customer_messages'] === 'deduplicated'
                || self::wasEmailAlreadySentForEventKey($db, $userId, $eventKey)
            ) {
                $result['channels']['email'] = 'deduplicated';
            } else {
                $emailAddr = trim((string)($recipient['email'] ?? ''));
                if ($emailAddr === '' || !filter_var($emailAddr, FILTER_VALIDATE_EMAIL)) {
                    $result['channels']['email'] = 'skipped_no_email';
                } else {
                    $emailRes = self::dispatchEmail(
                        $emailAddr,
                        (string)($recipient['full_name'] ?: 'Valued Customer'),
                        $title,
                        $message,
                        $reference,
                        $actionLink,
                        $payload
                    );
                    $result['channels']['email'] = $emailRes['status'];
                    if (!empty($emailRes['error'])) {
                        $result['email_error'] = $emailRes['error'];
                    }
                }
            }
        }

        $result['dispatched'] = in_array('sent', $result['channels'], true);

        self::writeAudit($db, $userId, 'CUSTOMER_NOTIFICATION_DISPATCHED', [
            'event' => $event,
            'event_key' => $eventKey,
            'domain' => $domain,
            'record_id' => $recordId !== '' ? $recordId : null,
            'reference' => $reference !== '' ? $reference : null,
            'document_id' => !empty($payload['document_id']) ? (string)$payload['document_id'] : null,
            'document_version' => isset($payload['document_version']) ? (int)$payload['document_version'] : null,
            'channels' => $result['channels'],
            'email_error' => $result['email_error'],
        ]);

        return $result;
    }

    /**
     * Prevents premature completion or result-available customer notifications.
     */
    private static function checkReleaseGateViolation(
        Database $db,
        string $event,
        string $domain,
        string $recordId,
        array $payload
    ): ?string {
        $isResultEvent = in_array($event, ['result_available', 'result_released'], true);
        $isCompletionEvent = in_array($event, ['application_completed', 'order_completed'], true);
        if (!$isResultEvent && !$isCompletionEvent) {
            return null;
        }

        // Physical printing orders do not use identity_result_documents
        if ($domain === 'printing') {
            return null;
        }

        // Strict Phase 6 release gate for NECO NCEE candidate photocards & batch completions
        if ($domain === 'neco_ncee') {
            if ($recordId === '') {
                return 'neco_missing_record_id';
            }
            try {
                if ($isResultEvent) {
                    $cand = $db->fetchOne(
                        'SELECT id, user_id, application_status, result_verification_status, result_document_ref
                         FROM neco_candidates WHERE id = :id LIMIT 1',
                        ['id' => $recordId]
                    );
                    if (!$cand || strtolower((string)$cand['application_status']) !== 'completed' || strtolower((string)$cand['result_verification_status']) !== 'verified') {
                        return 'neco_candidate_not_completed_or_verified';
                    }
                    $docId = trim((string)($payload['document_id'] ?? $cand['result_document_ref'] ?? ''));
                    if ($docId === '') {
                        return 'neco_missing_photocard_ref';
                    }
                    $doc = $db->fetchOne(
                        'SELECT id, record_id, verification_status, release_status, retrieval_status
                         FROM identity_result_documents
                         WHERE id = :did AND domain = "neco_ncee" AND record_id = :cid LIMIT 1',
                        ['did' => $docId, 'cid' => $recordId]
                    );
                    if (
                        !$doc
                        || (string)$doc['retrieval_status'] !== 'ready'
                        || (string)$doc['verification_status'] !== 'verified'
                        || (string)$doc['release_status'] !== 'released'
                    ) {
                        return 'neco_photocard_not_released';
                    }
                    return null;
                }

                // Completion event: verify full batch completion (or individual candidate completion)
                $batch = $db->fetchOne(
                    'SELECT id, status FROM neco_registration_batches WHERE id = :id LIMIT 1',
                    ['id' => $recordId]
                );
                if ($batch) {
                    if (strtolower((string)$batch['status']) !== 'completed') {
                        return 'neco_batch_not_completed';
                    }
                    $unreleased = $db->fetchOne(
                        'SELECT COUNT(*) AS cnt
                         FROM neco_candidates c
                         LEFT JOIN identity_result_documents d
                           ON d.id = c.result_document_ref AND d.domain = "neco_ncee" AND d.record_id = c.id
                         WHERE c.batch_id = :bid
                           AND c.payment_status = "paid"
                           AND c.application_status NOT IN ("cancelled", "refunded", "rejected")
                           AND (
                               c.application_status <> "completed"
                               OR d.id IS NULL
                               OR d.verification_status <> "verified"
                               OR d.release_status <> "released"
                           )',
                        ['bid' => $recordId]
                    );
                    if ((int)($unreleased['cnt'] ?? 0) > 0) {
                        return 'neco_batch_has_unreleased_candidates';
                    }
                    return null;
                }

                // Fallback: single candidate record_id completion
                $cand = $db->fetchOne(
                    'SELECT id, application_status, result_verification_status, result_document_ref
                     FROM neco_candidates WHERE id = :id LIMIT 1',
                    ['id' => $recordId]
                );
                if (!$cand || strtolower((string)$cand['application_status']) !== 'completed') {
                    return 'neco_candidate_not_completed';
                }
                $doc = $db->fetchOne(
                    'SELECT id FROM identity_result_documents
                     WHERE id = :did AND domain = "neco_ncee" AND record_id = :cid
                       AND verification_status = "verified" AND release_status = "released"
                     LIMIT 1',
                    ['did' => (string)($cand['result_document_ref'] ?? ''), 'cid' => $recordId]
                );
                return $doc ? null : 'neco_photocard_not_released';
            } catch (Throwable) {
                return 'neco_release_gate_check_error';
            }
        }

        $storageDomain = self::normalizeStorageDomain($domain);
        if ($storageDomain === null) {
            return null;
        }

        $record = is_array($payload['record'] ?? null) ? $payload['record'] : null;
        if ($record === null && $recordId !== '') {
            $record = self::fetchParentRecord($db, $storageDomain, $recordId);
        }

        if ($record !== null) {
            if (!ResultDocumentService::isCustomerResultReleased($record)) {
                return 'order_not_completed_or_not_verified';
            }

            $mustHaveReleasedDoc = $isResultEvent
                || !empty($payload['require_released_document'])
                || ResultDocumentService::doesOrderRequireResultDocument($db, $storageDomain, $record);

            if ($mustHaveReleasedDoc) {
                $rid = (string)($record['id'] ?? $recordId);
                if (!ResultDocumentService::hasReleasedVerifiedDocument($db, $storageDomain, $rid, (string)($record['result_document_id'] ?? ''))) {
                    return 'required_result_document_not_released';
                }
            }
        } elseif ($isResultEvent && $recordId !== '') {
            if (!ResultDocumentService::hasReleasedVerifiedDocument($db, $storageDomain, $recordId, (string)($payload['document_id'] ?? ''))) {
                return 'result_document_not_released';
            }
        }

        return null;
    }

    private static function normalizeStorageDomain(string $domain): ?string
    {
        return match (strtolower(trim($domain))) {
            'nin_modification', 'bvn_modification', 'additional_service', 'modification' => 'modification',
            'enrolment' => 'enrolment',
            'verification' => 'verification',
            default => null,
        };
    }

    private static function fetchParentRecord(Database $db, string $storageDomain, string $recordId): ?array
    {
        $table = match ($storageDomain) {
            'enrolment' => 'enrolment_orders',
            'verification' => 'verification_records',
            'modification' => 'modification_requests',
            default => '',
        };
        if ($table === '') {
            return null;
        }
        try {
            $row = $db->fetchOne("SELECT * FROM `{$table}` WHERE id = :id LIMIT 1", ['id' => $recordId]);
            return is_array($row) ? $row : null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * @return array{email: string, full_name: string, prefs: array<string, mixed>}
     */
    private static function loadRecipientAndPrefs(Database $db, string $userId): array
    {
        try {
            $row = $db->fetchOne(
                'SELECT u.email, u.full_name, up.notification_preferences
                 FROM users u
                 LEFT JOIN user_profiles up ON up.user_id = u.id
                 WHERE u.id = :uid
                 LIMIT 1',
                ['uid' => $userId]
            );
            if (!$row) {
                return ['email' => '', 'full_name' => 'Customer', 'prefs' => []];
            }
            $prefs = [];
            if (!empty($row['notification_preferences'])) {
                $decoded = json_decode((string)$row['notification_preferences'], true);
                if (is_array($decoded)) {
                    $prefs = $decoded;
                }
            }
            return [
                'email' => (string)($row['email'] ?? ''),
                'full_name' => (string)($row['full_name'] ?? 'Customer'),
                'prefs' => $prefs,
            ];
        } catch (Throwable) {
            try {
                $u = $db->fetchOne('SELECT email, full_name FROM users WHERE id = :uid LIMIT 1', ['uid' => $userId]);
                return [
                    'email' => (string)($u['email'] ?? ''),
                    'full_name' => (string)($u['full_name'] ?? 'Customer'),
                    'prefs' => [],
                ];
            } catch (Throwable) {
                return ['email' => '', 'full_name' => 'Customer', 'prefs' => []];
            }
        }
    }

    private static function hasEventKeyColumn(Database $db, string $table): bool
    {
        if (array_key_exists($table, self::$eventKeyColCache)) {
            return self::$eventKeyColCache[$table];
        }
        try {
            $col = $db->fetchOne(
                'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = "event_key" LIMIT 1',
                ['tbl' => $table]
            );
            self::$eventKeyColCache[$table] = (bool)$col;
        } catch (Throwable) {
            self::$eventKeyColCache[$table] = false;
        }
        return self::$eventKeyColCache[$table];
    }

    private static function insertNotification(
        Database $db,
        string $userId,
        string $title,
        string $message,
        string $type,
        string $actionLink,
        string $eventKey
    ): string {
        $hasKeyCol = self::hasEventKeyColumn($db, 'notifications');
        try {
            if ($hasKeyCol) {
                $db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, event_key, created_at)
                     VALUES (:id, :uid, :title, :msg, :type, 0, :link, :ekey, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $userId,
                        'title' => substr($title, 0, 255),
                        'msg' => $message,
                        'type' => $type,
                        'link' => $actionLink,
                        'ekey' => $eventKey,
                    ]
                );
            } else {
                $db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, created_at)
                     VALUES (:id, :uid, :title, :msg, :type, 0, :link, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $userId,
                        'title' => substr($title, 0, 255),
                        'msg' => $message,
                        'type' => $type,
                        'link' => $actionLink,
                    ]
                );
            }
            return 'sent';
        } catch (Throwable $e) {
            if (self::isDuplicateKeyException($e)) {
                return 'deduplicated';
            }
            return 'failed';
        }
    }

    private static function insertCustomerMessage(
        Database $db,
        string $userId,
        string $title,
        string $category,
        string $body,
        string $reference,
        string $actionLabel,
        string $actionLink,
        string $eventKey
    ): string {
        $hasKeyCol = self::hasEventKeyColumn($db, 'customer_messages');
        $cleanTitle = $reference !== '' && !str_contains($title, $reference)
            ? "{$title} ({$reference})"
            : $title;
        try {
            if ($hasKeyCol) {
                $db->execute(
                    'INSERT INTO customer_messages (id, user_id, title, category, body, is_read, reference, action_label, action_link, event_key, created_at)
                     VALUES (:id, :uid, :title, :cat, :body, 0, :ref, :albl, :alink, :ekey, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $userId,
                        'title' => substr($cleanTitle, 0, 255),
                        'cat' => $category,
                        'body' => $body,
                        'ref' => $reference !== '' ? substr($reference, 0, 120) : null,
                        'albl' => substr($actionLabel, 0, 60),
                        'alink' => substr($actionLink, 0, 255),
                        'ekey' => $eventKey,
                    ]
                );
            } else {
                $db->execute(
                    'INSERT INTO customer_messages (id, user_id, title, category, body, is_read, reference, action_label, action_link, created_at)
                     VALUES (:id, :uid, :title, :cat, :body, 0, :ref, :albl, :alink, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $userId,
                        'title' => substr($cleanTitle, 0, 255),
                        'cat' => $category,
                        'body' => $body,
                        'ref' => $reference !== '' ? substr($reference, 0, 120) : null,
                        'albl' => substr($actionLabel, 0, 60),
                        'alink' => substr($actionLink, 0, 255),
                    ]
                );
            }
            return 'sent';
        } catch (Throwable $e) {
            if (self::isDuplicateKeyException($e)) {
                return 'deduplicated';
            }
            return 'failed';
        }
    }

    private static function wasEmailAlreadySentForEventKey(Database $db, string $userId, string $eventKey): bool
    {
        try {
            $pattern = '%"event_key":"' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $eventKey) . '"%';
            $row = $db->fetchOne(
                'SELECT id, details FROM audit_logs
                 WHERE user_id = :uid AND action = "CUSTOMER_NOTIFICATION_DISPATCHED"
                   AND details LIKE :pat
                 ORDER BY created_at DESC LIMIT 1',
                ['uid' => $userId, 'pat' => $pattern]
            );
            if ($row && !empty($row['details'])) {
                $det = json_decode((string)$row['details'], true);
                if (is_array($det) && ($det['event_key'] ?? '') === $eventKey && ($det['channels']['email'] ?? '') === 'sent') {
                    return true;
                }
            }
        } catch (Throwable) {
        }
        return false;
    }

    /**
     * @return array{status: string, error: ?string}
     */
    private static function dispatchEmail(
        string $toEmail,
        string $toName,
        string $title,
        string $message,
        string $reference,
        string $actionLink,
        array $payload
    ): array {
        try {
            $subject = trim((string)($payload['email_subject'] ?? ''));
            if ($subject === '') {
                $subject = $reference !== '' ? "HAMBAKTECH: {$title} ({$reference})" : "HAMBAKTECH: {$title}";
            }
            $heading = trim((string)($payload['email_heading'] ?? $title));
            $safeHeading = htmlspecialchars($heading, ENT_QUOTES, 'UTF-8');
            $safeName = htmlspecialchars($toName !== '' ? $toName : 'Valued Customer', ENT_QUOTES, 'UTF-8');

            if (!empty($payload['email_lead_html'])) {
                $leadHtml = (string)$payload['email_lead_html'];
            } elseif (!empty($payload['email_lead'])) {
                $leadHtml = nl2br(htmlspecialchars((string)$payload['email_lead'], ENT_QUOTES, 'UTF-8'));
            } else {
                $leadHtml = nl2br(htmlspecialchars($message, ENT_QUOTES, 'UTF-8'));
            }

            $metaRows = is_array($payload['email_meta_rows'] ?? null) ? $payload['email_meta_rows'] : [];
            if (empty($metaRows)) {
                if (!empty($payload['service_name'])) {
                    $metaRows['Service'] = (string)$payload['service_name'];
                }
                if ($reference !== '') {
                    $metaRows['Reference'] = $reference;
                }
                if (!empty($payload['status_label'])) {
                    $metaRows['Current Status'] = (string)$payload['status_label'];
                }
            }

            $detailsHtml = '';
            $textLines = [$heading, '', "Hello {$toName},", '', strip_tags($leadHtml), ''];
            if (!empty($metaRows)) {
                $detailsHtml .= '<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;background:#f8fafc;border-radius:8px;overflow:hidden;">';
                foreach ($metaRows as $lbl => $val) {
                    $safeL = htmlspecialchars((string)$lbl, ENT_QUOTES, 'UTF-8');
                    $safeV = htmlspecialchars((string)$val, ENT_QUOTES, 'UTF-8');
                    $detailsHtml .= "<tr><td style=\"padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;width:40%;\">{$safeL}</td><td style=\"padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-weight:600;\">{$safeV}</td></tr>";
                    $textLines[] = "{$lbl}: {$val}";
                }
                $detailsHtml .= '</table>';
            }

            $safeRefBadge = $reference !== ''
                ? '<div style="margin-top:4px;font-size:12px;color:#cbd5e1;">Reference: ' . htmlspecialchars($reference, ENT_QUOTES, 'UTF-8') . '</div>'
                : '';

            $portalUrl = 'https://hambaktech.com.ng/' . ltrim($actionLink, '/');
            $safePortalUrl = htmlspecialchars($portalUrl, ENT_QUOTES, 'UTF-8');
            $safeCtaLabel = htmlspecialchars((string)($payload['action_label'] ?? 'Open Customer Portal'), ENT_QUOTES, 'UTF-8');

            $html = "<div style=\"font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;\">"
                . "<div style=\"background:#0f172a;color:#ffffff;padding:20px 24px;border-radius:12px 12px 0 0;\">"
                . "<div style=\"font-size:17px;font-weight:800;letter-spacing:-0.01em;\">HAMBAK TECH &amp; SERVICES</div>"
                . $safeRefBadge
                . "</div>"
                . "<div style=\"background:#ffffff;padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;\">"
                . "<p style=\"margin:0 0 12px;color:#0f172a;font-size:14px;\">Hello <strong>{$safeName}</strong>,</p>"
                . "<h2 style=\"margin:0 0 12px;color:#0f172a;font-size:18px;\">{$safeHeading}</h2>"
                . "<p style=\"margin:0 0 16px;color:#334155;font-size:14px;line-height:1.6;\">{$leadHtml}</p>"
                . $detailsHtml
                . "<div style=\"margin:20px 0 16px;\">"
                . "<a href=\"{$safePortalUrl}\" style=\"display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:8px;font-size:13px;font-weight:700;\">{$safeCtaLabel}</a>"
                . "</div>"
                . "<p style=\"margin:0;color:#64748b;font-size:12px;line-height:1.5;\">Need assistance? Contact support@hambaktech.com.ng or log in to your customer portal.</p>"
                . "</div></div>";

            $textLines[] = '';
            $textLines[] = "Portal Link: {$portalUrl}";

            $options = MailService::NOTIFICATION_OPTIONS + [
                'text_body' => implode("\n", $textLines),
                'audit_action' => trim((string)($payload['audit_action'] ?? 'CUSTOMER_LIFECYCLE_EMAIL')),
                'is_system' => (($payload['notif_type'] ?? '') === 'security') || !empty($payload['is_system']),
            ];

            $mailer = new MailService();
            $sendRes = $mailer->send($toEmail, $toName !== '' ? $toName : 'Customer', $subject, $html, null, $options);
            if (!empty($sendRes['skipped'])) {
                return ['status' => 'skipped_preference', 'error' => null];
            }
            $emailSent = !empty($sendRes['sent']) || !empty($sendRes['smtp_delivered']) || !empty($sendRes['success']);
            if ($emailSent) {
                return ['status' => 'sent', 'error' => null];
            }
            $errMsg = trim((string)($sendRes['error'] ?? ($sendRes['message'] ?? 'SMTP dispatch failed')));
            return [
                'status' => 'failed',
                'error' => substr($errMsg !== '' ? $errMsg : 'SMTP dispatch failed', 0, 240),
            ];
        } catch (Throwable $e) {
            return [
                'status' => 'failed',
                'error' => substr($e->getMessage(), 0, 240),
            ];
        }
    }

    private static function isDuplicateKeyException(Throwable $e): bool
    {
        $code = (string)$e->getCode();
        $msg = strtolower($e->getMessage());
        return $code === '23000'
            || str_contains($msg, 'duplicate entry')
            || str_contains($msg, '1062');
    }

    private static function writeAudit(Database $db, string $userId, string $action, array $details): void
    {
        try {
            $db->execute(
                'INSERT INTO audit_logs (id, user_id, action, ip_address, details) VALUES (:id, :uid, :act, :ip, :det)',
                [
                    'id' => Security::generateUuid(),
                    'uid' => $userId !== '' ? $userId : null,
                    'act' => $action,
                    'ip' => Security::resolveClientIp(),
                    'det' => json_encode($details, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ]
            );
        } catch (Throwable) {
        }
    }
}
