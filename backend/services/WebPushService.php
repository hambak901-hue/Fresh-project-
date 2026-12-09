<?php
/**
 * @file WebPushService.php
 * HAMBAK — Pure PHP 8.3 Web Push Engine (RFC 8291 aes128gcm + RFC 8292 VAPID ES256).
 *
 * - Zero external Composer dependencies (uses native OpenSSL prime256v1, HKDF, AES-128-GCM, cURL).
 * - Auto-generates & stores VAPID keypair securely in `system_settings` (private PEM never leaves server).
 * - Respects customer notification preferences (essential security/financial notices cannot be muted).
 * - Tracks every delivery in `push_delivery_logs`, supports safe retry, and auto-deactivates expired 404/410 endpoints.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;

class WebPushService
{
    private Database $db;
    private ?array $vapidCache = null;

    public const DEFAULT_SUBJECT = 'mailto:support@hambaktech.com.ng';

    /** Essential categories that customers cannot disable for financial/security compliance. */
    public const ESSENTIAL_CATEGORIES = [
        'security',
        'wallet',
        'transaction',
        'transactions',
        'refund',
        'refunds',
        'account',
    ];

    /** Optional categories that customers may mute in their notification preferences. */
    public const OPTIONAL_CATEGORIES = [
        'offer',
        'promotional',
        'announcement',
        'announcements',
        'general',
        'update',
        'academy',
    ];

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        try {
            SchemaSync::syncWebPushAndAnnouncementsSchema($this->db);
        } catch (Throwable) {
        }
    }

    // -------------------------------------------------------------------------
    // 1. VAPID Key Management (Private key stays strictly server-side)
    // -------------------------------------------------------------------------

    public function getPublicKey(): string
    {
        $keys = $this->ensureVapidKeys();
        return (string)$keys['public_key'];
    }

    private function ensureVapidKeys(): array
    {
        if ($this->vapidCache !== null) {
            return $this->vapidCache;
        }

        $rows = $this->db->fetchAll(
            "SELECT setting_key, setting_value FROM system_settings
             WHERE setting_key IN ('webpush_vapid_public_key', 'webpush_vapid_private_pem', 'webpush_vapid_subject')"
        );
        $map = [];
        foreach ($rows as $r) {
            $map[(string)$r['setting_key']] = (string)($r['setting_value'] ?? '');
        }

        if (!empty($map['webpush_vapid_public_key']) && !empty($map['webpush_vapid_private_pem'])) {
            $this->vapidCache = [
                'public_key' => trim($map['webpush_vapid_public_key']),
                'private_pem' => $map['webpush_vapid_private_pem'],
                'subject' => trim($map['webpush_vapid_subject'] ?? '') ?: self::DEFAULT_SUBJECT,
            ];
            return $this->vapidCache;
        }

        $ec = openssl_pkey_new([
            'curve_name' => 'prime256v1',
            'private_key_type' => OPENSSL_KEYTYPE_EC,
        ]);
        if (!$ec) {
            throw new \RuntimeException('Unable to generate EC prime256v1 VAPID keypair.');
        }
        $details = openssl_pkey_get_details($ec);
        $x = str_pad((string)($details['ec']['x'] ?? ''), 32, "\x00", STR_PAD_LEFT);
        $y = str_pad((string)($details['ec']['y'] ?? ''), 32, "\x00", STR_PAD_LEFT);
        $uncompressedPub = "\x04" . $x . $y;
        $pubB64 = self::b64uEncode($uncompressedPub);

        $privPem = '';
        if (!openssl_pkey_export($ec, $privPem) || $privPem === '') {
            throw new \RuntimeException('Unable to export VAPID private key PEM.');
        }

        $this->upsertSetting('webpush_vapid_public_key', $pubB64);
        $this->upsertSetting('webpush_vapid_private_pem', $privPem);
        $this->upsertSetting('webpush_vapid_subject', self::DEFAULT_SUBJECT);

        $this->vapidCache = [
            'public_key' => $pubB64,
            'private_pem' => $privPem,
            'subject' => self::DEFAULT_SUBJECT,
        ];
        return $this->vapidCache;
    }

    private function upsertSetting(string $key, string $val): void
    {
        $exists = $this->db->fetchOne('SELECT setting_key FROM system_settings WHERE setting_key = ? LIMIT 1', [$key]);
        if ($exists) {
            $this->db->execute('UPDATE system_settings SET setting_value = ?, updated_at = NOW() WHERE setting_key = ?', [$val, $key]);
        } else {
            $id = sprintf(
                'set_%s_%s',
                substr(bin2hex(random_bytes(8)), 0, 12),
                substr(hash('sha256', $key), 0, 8)
            );
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at) VALUES (?, ?, ?, ?, ?, NOW())',
                [$id, $key, $val, 'notifications', 'Web Push VAPID configuration']
            );
        }
    }

    // -------------------------------------------------------------------------
    // 2. Subscription Management
    // -------------------------------------------------------------------------

    public function subscribe(string $userId, array $sub, string $userAgent = ''): array
    {
        $endpoint = trim((string)($sub['endpoint'] ?? ''));
        $keys = is_array($sub['keys'] ?? null) ? $sub['keys'] : [];
        $p256dh = trim((string)($keys['p256dh'] ?? ($sub['p256dh'] ?? '')));
        $auth = trim((string)($keys['auth'] ?? ($sub['auth'] ?? '')));
        $encoding = strtolower(trim((string)($sub['contentEncoding'] ?? ($sub['content_encoding'] ?? 'aes128gcm'))));
        if ($encoding === '') {
            $encoding = 'aes128gcm';
        }

        if ($endpoint === '' || !filter_var($endpoint, FILTER_VALIDATE_URL) || !str_starts_with(strtolower($endpoint), 'https://')) {
            throw new \InvalidArgumentException('Valid HTTPS push subscription endpoint is required.', 422);
        }
        $rawPub = self::b64uDecode($p256dh);
        $rawAuth = self::b64uDecode($auth);
        if (strlen($rawPub) !== 65 || $rawPub[0] !== "\x04" || strlen($rawAuth) < 16) {
            throw new \InvalidArgumentException('Invalid Web Push encryption keys (p256dh/auth).', 422);
        }

        $platform = self::detectPlatform($userAgent, (string)($sub['platform'] ?? ''));
        $deviceLabel = substr(trim((string)($sub['device_label'] ?? self::buildDeviceLabel($userAgent, $platform))), 0, 155);
        $hash = hash('sha256', $endpoint);

        $existing = $this->db->fetchOne('SELECT id FROM push_subscriptions WHERE endpoint_hash = ? LIMIT 1', [$hash]);
        if ($existing) {
            $this->db->execute(
                "UPDATE push_subscriptions
                 SET user_id = ?, endpoint = ?, p256dh = ?, auth_token = ?, content_encoding = ?,
                     platform = ?, device_label = ?, user_agent = ?, is_active = 1, failure_count = 0,
                     last_error = NULL, updated_at = NOW()
                 WHERE id = ?",
                [$userId, $endpoint, $p256dh, $auth, $encoding, $platform, $deviceLabel, substr($userAgent, 0, 290), $existing['id']]
            );
            $id = (string)$existing['id'];
        } else {
            $id = self::uuid();
            $this->db->execute(
                "INSERT INTO push_subscriptions
                    (id, user_id, endpoint_hash, endpoint, p256dh, auth_token, content_encoding, platform, device_label, user_agent, is_active)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
                [$id, $userId, $hash, $endpoint, $p256dh, $auth, $encoding, $platform, $deviceLabel, substr($userAgent, 0, 290)]
            );
        }

        return [
            'id' => $id,
            'platform' => $platform,
            'device_label' => $deviceLabel,
            'active_count' => $this->countUserActiveSubscriptions($userId),
        ];
    }

    public function unsubscribe(string $userId, ?string $endpoint = null): int
    {
        if ($endpoint !== null && trim($endpoint) !== '') {
            $hash = hash('sha256', trim($endpoint));
            $this->db->execute(
                'UPDATE push_subscriptions SET is_active = 0, updated_at = NOW() WHERE user_id = ? AND endpoint_hash = ?',
                [$userId, $hash]
            );
        } else {
            $this->db->execute(
                'UPDATE push_subscriptions SET is_active = 0, updated_at = NOW() WHERE user_id = ?',
                [$userId]
            );
        }
        return $this->countUserActiveSubscriptions($userId);
    }

    public function countUserActiveSubscriptions(string $userId): int
    {
        $row = $this->db->fetchOne('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ? AND is_active = 1', [$userId]);
        return (int)($row['c'] ?? 0);
    }

    public function listUserSubscriptions(string $userId): array
    {
        return $this->db->fetchAll(
            'SELECT id, platform, device_label, is_active, last_success_at, created_at
             FROM push_subscriptions
             WHERE user_id = ? AND is_active = 1
             ORDER BY updated_at DESC',
            [$userId]
        );
    }

    // -------------------------------------------------------------------------
    // 3. Preference Check & Dispatch
    // -------------------------------------------------------------------------

    public function isAllowedByUserPreferences(string $userId, string $category): bool
    {
        $cat = strtolower(trim($category));
        // Essential financial & security notices CANNOT be disabled
        if (in_array($cat, self::ESSENTIAL_CATEGORIES, true)) {
            return true;
        }
        try {
            $row = $this->db->fetchOne(
                'SELECT notification_preferences FROM user_profiles WHERE user_id = ? LIMIT 1',
                [$userId]
            );
            if (!$row || empty($row['notification_preferences'])) {
                return true;
            }
            $prefs = json_decode((string)$row['notification_preferences'], true);
            if (!is_array($prefs)) {
                return true;
            }
            if (array_key_exists('push_enabled', $prefs) && $prefs['push_enabled'] === false) {
                return false;
            }
            if (in_array($cat, ['offer', 'promotional'], true) && array_key_exists('promotional_alerts', $prefs) && $prefs['promotional_alerts'] === false) {
                return false;
            }
            if (in_array($cat, ['announcement', 'announcements', 'general', 'update'], true) && array_key_exists('announcement_alerts', $prefs) && $prefs['announcement_alerts'] === false) {
                return false;
            }
            if ($cat === 'academy' && array_key_exists('academy_alerts', $prefs) && $prefs['academy_alerts'] === false) {
                return false;
            }
        } catch (Throwable) {
        }
        return true;
    }

    public function sendToUser(string $userId, array $payload): array
    {
        $title = trim((string)($payload['title'] ?? 'HAMBAK TECH'));
        $body = trim((string)($payload['body'] ?? ($payload['message'] ?? '')));
        $category = strtolower(trim((string)($payload['category'] ?? 'general')));
        $actionLink = trim((string)($payload['url'] ?? ($payload['action_link'] ?? '/dashboard/notifications')));
        $eventKey = trim((string)($payload['event_key'] ?? ''));

        $stats = ['targeted' => 0, 'sent' => 0, 'failed' => 0, 'expired' => 0, 'skipped' => 0];
        if ($userId === '' || $title === '') {
            return $stats;
        }

        if (!$this->isAllowedByUserPreferences($userId, $category)) {
            $stats['skipped']++;
            return $stats;
        }

        $subs = $this->db->fetchAll(
            'SELECT * FROM push_subscriptions WHERE user_id = ? AND is_active = 1 LIMIT 10',
            [$userId]
        );
        if (empty($subs)) {
            return $stats;
        }

        $jsonPayload = json_encode([
            'title' => substr($title, 0, 120),
            'body' => substr($body, 0, 260),
            'category' => $category,
            'url' => $actionLink !== '' ? $actionLink : '/dashboard/notifications',
            'tag' => $eventKey !== '' ? substr($eventKey, 0, 64) : ('hambak-' . $category . '-' . time()),
            'timestamp' => time() * 1000,
            'icon' => '/pwa-192x192.png',
            'badge' => '/pwa-192x192.png',
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        foreach ($subs as $sub) {
            $stats['targeted']++;
            if ($eventKey !== '') {
                $dup = $this->db->fetchOne(
                    "SELECT id FROM push_delivery_logs WHERE subscription_id = ? AND event_key = ? AND status = 'sent' LIMIT 1",
                    [$sub['id'], substr($eventKey, 0, 175)]
                );
                if ($dup) {
                    $stats['skipped']++;
                    continue;
                }
            }

            $res = $this->dispatchSingle($sub, (string)$jsonPayload);
            $logStatus = $res['status'];
            $this->logDelivery(
                (string)$sub['id'],
                $userId,
                $eventKey !== '' ? substr($eventKey, 0, 175) : null,
                $title,
                $body,
                $category,
                $actionLink,
                (int)($res['http_status'] ?? 0),
                $logStatus,
                $res['error'] ?? null
            );

            if ($logStatus === 'sent') {
                $stats['sent']++;
                $this->db->execute(
                    'UPDATE push_subscriptions SET failure_count = 0, last_error = NULL, last_success_at = NOW() WHERE id = ?',
                    [$sub['id']]
                );
            } elseif ($logStatus === 'expired') {
                $stats['expired']++;
                $this->db->execute(
                    'UPDATE push_subscriptions SET is_active = 0, failure_count = failure_count + 1, last_error = ? WHERE id = ?',
                    [substr((string)($res['error'] ?? 'HTTP 410 Gone'), 0, 380), $sub['id']]
                );
            } else {
                $stats['failed']++;
                $newFails = (int)($sub['failure_count'] ?? 0) + 1;
                $deactivate = $newFails >= 8 ? 0 : 1;
                $this->db->execute(
                    'UPDATE push_subscriptions SET failure_count = ?, is_active = ?, last_error = ? WHERE id = ?',
                    [$newFails, $deactivate, substr((string)($res['error'] ?? 'Push failed'), 0, 380), $sub['id']]
                );
            }
        }

        return $stats;
    }

    public function sendToUsers(array $userIds, array $payload): array
    {
        $totals = ['users' => 0, 'targeted' => 0, 'sent' => 0, 'failed' => 0, 'expired' => 0, 'skipped' => 0];
        $unique = array_values(array_unique(array_filter(array_map('strval', $userIds))));
        foreach ($unique as $uid) {
            $totals['users']++;
            $r = $this->sendToUser($uid, $payload);
            $totals['targeted'] += $r['targeted'];
            $totals['sent'] += $r['sent'];
            $totals['failed'] += $r['failed'];
            $totals['expired'] += $r['expired'];
            $totals['skipped'] += $r['skipped'];
        }
        return $totals;
    }

    public function retryDelivery(string $logId): array
    {
        $log = $this->db->fetchOne('SELECT * FROM push_delivery_logs WHERE id = ? LIMIT 1', [$logId]);
        if (!$log) {
            throw new \RuntimeException('Push delivery log not found.', 404);
        }
        if (($log['status'] ?? '') === 'sent') {
            return ['retried' => false, 'status' => 'sent'];
        }
        $sub = $this->db->fetchOne('SELECT * FROM push_subscriptions WHERE id = ? AND is_active = 1 LIMIT 1', [$log['subscription_id']]);
        if (!$sub) {
            $this->db->execute("UPDATE push_delivery_logs SET status = 'expired', error_message = 'Subscription inactive or removed.' WHERE id = ?", [$logId]);
            return ['retried' => false, 'status' => 'expired', 'error' => 'Subscription inactive or removed.'];
        }

        $jsonPayload = json_encode([
            'title' => substr((string)$log['title'], 0, 120),
            'body' => substr((string)($log['body'] ?? ''), 0, 260),
            'category' => (string)($log['category'] ?? 'general'),
            'url' => (string)($log['action_link'] ?? '/dashboard/notifications'),
            'tag' => (string)($log['event_key'] ?? ('hambak-retry-' . $logId)),
            'timestamp' => time() * 1000,
            'icon' => '/pwa-192x192.png',
            'badge' => '/pwa-192x192.png',
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        $res = $this->dispatchSingle($sub, (string)$jsonPayload);
        $attempts = (int)($log['attempts'] ?? 1) + 1;
        $this->db->execute(
            "UPDATE push_delivery_logs
             SET status = ?, http_status = ?, attempts = ?, error_message = ?,
                 sent_at = CASE WHEN ? = 'sent' THEN NOW() ELSE sent_at END, updated_at = NOW()
             WHERE id = ?",
            [$res['status'], (int)($res['http_status'] ?? 0), $attempts, $res['error'] ?? null, $res['status'], $logId]
        );
        if ($res['status'] === 'expired') {
            $this->db->execute('UPDATE push_subscriptions SET is_active = 0, last_error = ? WHERE id = ?', [$res['error'] ?? 'Expired', $sub['id']]);
        }
        return ['retried' => true, 'status' => $res['status'], 'http_status' => $res['http_status'] ?? 0, 'attempts' => $attempts, 'error' => $res['error'] ?? null];
    }

    public function getAdminStats(): array
    {
        $subs = $this->db->fetchOne(
            "SELECT
                COUNT(*) AS total_subscriptions,
                SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_subscriptions,
                COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_id ELSE NULL END) AS subscribed_users,
                SUM(CASE WHEN is_active = 1 AND platform = 'android' THEN 1 ELSE 0 END) AS android_active,
                SUM(CASE WHEN is_active = 1 AND platform = 'ios' THEN 1 ELSE 0 END) AS ios_active,
                SUM(CASE WHEN is_active = 1 AND platform NOT IN ('android','ios') THEN 1 ELSE 0 END) AS desktop_active
             FROM push_subscriptions"
        ) ?: [];

        $logs = $this->db->fetchOne(
            "SELECT
                COUNT(*) AS total_push,
                SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_push,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_push,
                SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) AS expired_push,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_push
             FROM push_delivery_logs"
        ) ?: [];

        $recentErrors = $this->db->fetchAll(
            "SELECT id, user_id, title, category, http_status, status, attempts, error_message, created_at
             FROM push_delivery_logs
             WHERE status IN ('failed', 'expired')
             ORDER BY created_at DESC
             LIMIT 30"
        );

        return [
            'vapid_ready' => $this->getPublicKey() !== '',
            'subscriptions' => [
                'total' => (int)($subs['total_subscriptions'] ?? 0),
                'active' => (int)($subs['active_subscriptions'] ?? 0),
                'subscribed_users' => (int)($subs['subscribed_users'] ?? 0),
                'android' => (int)($subs['android_active'] ?? 0),
                'ios' => (int)($subs['ios_active'] ?? 0),
                'desktop' => (int)($subs['desktop_active'] ?? 0),
            ],
            'deliveries' => [
                'total' => (int)($logs['total_push'] ?? 0),
                'sent' => (int)($logs['sent_push'] ?? 0),
                'failed' => (int)($logs['failed_push'] ?? 0),
                'expired' => (int)($logs['expired_push'] ?? 0),
                'pending' => (int)($logs['pending_push'] ?? 0),
            ],
            'recent_errors' => $recentErrors,
        ];
    }

    // -------------------------------------------------------------------------
    // 4. Low-Level RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256) Transport
    // -------------------------------------------------------------------------

    private function dispatchSingle(array $sub, string $plaintextJson): array
    {
        try {
            $endpoint = (string)$sub['endpoint'];
            $parsed = parse_url($endpoint);
            if (!$parsed || empty($parsed['scheme']) || empty($parsed['host'])) {
                return ['status' => 'expired', 'http_status' => 0, 'error' => 'Malformed endpoint URL'];
            }
            $aud = $parsed['scheme'] . '://' . $parsed['host'] . (isset($parsed['port']) ? ':' . $parsed['port'] : '');

            $vapid = $this->ensureVapidKeys();
            $jwt = $this->buildVapidJwt($aud, $vapid['subject'], $vapid['private_pem']);
            $ciphertext = $this->encryptAes128Gcm($plaintextJson, (string)$sub['p256dh'], (string)$sub['auth_token']);

            $ch = curl_init($endpoint);
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $ciphertext,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 10,
                CURLOPT_CONNECTTIMEOUT => 5,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_HTTPHEADER => [
                    'Content-Type: application/octet-stream',
                    'Content-Encoding: aes128gcm',
                    'TTL: 86400',
                    'Urgency: normal',
                    'Authorization: vapid t=' . $jwt . ', k=' . $vapid['public_key'],
                    'Content-Length: ' . strlen($ciphertext),
                ],
            ]);
            $raw = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $err = curl_error($ch);
            curl_close($ch);

            if ($code >= 200 && $code < 300) {
                return ['status' => 'sent', 'http_status' => $code, 'error' => null];
            }
            if (in_array($code, [404, 410], true)) {
                return ['status' => 'expired', 'http_status' => $code, 'error' => "HTTP {$code} Subscription expired"];
            }
            $detail = trim($err !== '' ? $err : (is_string($raw) ? substr(strip_tags($raw), 0, 180) : ''));
            return ['status' => 'failed', 'http_status' => $code, 'error' => "HTTP {$code}" . ($detail !== '' ? ": {$detail}" : '')];
        } catch (Throwable $e) {
            return ['status' => 'failed', 'http_status' => 0, 'error' => substr($e->getMessage(), 0, 280)];
        }
    }

    /**
     * Encrypts plaintext using RFC 8291 (aes128gcm) for Web Push.
     */
    public function encryptAes128Gcm(string $plaintext, string $userPubB64u, string $userAuthB64u): string
    {
        $uaPublic = self::b64uDecode($userPubB64u);
        $authSecret = self::b64uDecode($userAuthB64u);
        if (strlen($uaPublic) !== 65 || $uaPublic[0] !== "\x04") {
            throw new \RuntimeException('Invalid subscriber p256dh public key length.');
        }

        // Convert uncompressed P-256 point (0x04 || X || Y) into SPKI PEM for openssl_pkey_derive()
        $spkiDer = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $uaPublic;
        $uaPem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spkiDer), 64, "\n") . "-----END PUBLIC KEY-----\n";
        $uaKey = openssl_pkey_get_public($uaPem);
        if (!$uaKey) {
            throw new \RuntimeException('Failed to parse subscriber EC public key.');
        }

        // Ephemeral server P-256 keypair
        $asKey = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        if (!$asKey) {
            throw new \RuntimeException('Failed to create ephemeral EC keypair.');
        }
        $asDet = openssl_pkey_get_details($asKey);
        $asX = str_pad((string)$asDet['ec']['x'], 32, "\x00", STR_PAD_LEFT);
        $asY = str_pad((string)$asDet['ec']['y'], 32, "\x00", STR_PAD_LEFT);
        $asPublic = "\x04" . $asX . $asY;

        $ecdhSecret = openssl_pkey_derive($uaKey, $asKey, 32);
        if (!is_string($ecdhSecret) || strlen($ecdhSecret) !== 32) {
            throw new \RuntimeException('ECDH shared secret derivation failed.');
        }

        $salt = random_bytes(16);

        // RFC 8291 Section 3.3 Key Derivation
        $ikmInfo = "WebPush: info\x00" . $uaPublic . $asPublic;
        $ikm = hash_hkdf('sha256', $ecdhSecret, 32, $ikmInfo, $authSecret);
        $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\x00", $salt);
        $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\x00", $salt);

        // Single final record delimiter 0x02
        $padded = $plaintext . "\x02";
        $tag = '';
        $encrypted = openssl_encrypt($padded, 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
        if (!is_string($encrypted) || strlen($tag) !== 16) {
            throw new \RuntimeException('AES-128-GCM encryption failed.');
        }

        // RFC 8188 header: salt (16) || rs (4, uint32 BE = 4096) || idlen (1 = 65) || keyid (65)
        $header = $salt . pack('N', 4096) . chr(strlen($asPublic)) . $asPublic;
        return $header . $encrypted . $tag;
    }

    /**
     * Builds RFC 8292 VAPID ES256 JWT.
     */
    public function buildVapidJwt(string $audience, string $subject, string $privatePem): string
    {
        $header = self::b64uEncode(json_encode(['typ' => 'JWT', 'alg' => 'ES256']));
        $claims = self::b64uEncode(json_encode([
            'aud' => $audience,
            'exp' => time() + 43200,
            'sub' => $subject,
        ], JSON_UNESCAPED_SLASHES));
        $signingInput = $header . '.' . $claims;

        $privKey = openssl_pkey_get_private($privatePem);
        if (!$privKey) {
            throw new \RuntimeException('Invalid VAPID private key PEM.');
        }
        $derSig = '';
        if (!openssl_sign($signingInput, $derSig, $privKey, OPENSSL_ALGO_SHA256)) {
            throw new \RuntimeException('Failed to sign VAPID JWT.');
        }
        $rawSig = self::derToRawEcdsa($derSig, 32);
        return $signingInput . '.' . self::b64uEncode($rawSig);
    }

    private static function derToRawEcdsa(string $der, int $partLen = 32): string
    {
        $pos = 0;
        if (ord($der[$pos++]) !== 0x30) {
            throw new \RuntimeException('Invalid DER ECDSA sequence.');
        }
        $seqLen = ord($der[$pos++]);
        if ($seqLen & 0x80) {
            $pos += ($seqLen & 0x7f);
        }
        if (ord($der[$pos++]) !== 0x02) {
            throw new \RuntimeException('Invalid DER R integer.');
        }
        $rLen = ord($der[$pos++]);
        $r = substr($der, $pos, $rLen);
        $pos += $rLen;

        if (ord($der[$pos++]) !== 0x02) {
            throw new \RuntimeException('Invalid DER S integer.');
        }
        $sLen = ord($der[$pos++]);
        $s = substr($der, $pos, $sLen);

        $r = ltrim($r, "\x00");
        $s = ltrim($s, "\x00");
        return str_pad($r, $partLen, "\x00", STR_PAD_LEFT) . str_pad($s, $partLen, "\x00", STR_PAD_LEFT);
    }

    private function logDelivery(
        ?string $subscriptionId,
        string $userId,
        ?string $eventKey,
        string $title,
        string $body,
        string $category,
        string $actionLink,
        int $httpStatus,
        string $status,
        ?string $error
    ): void {
        try {
            $this->db->execute(
                "INSERT INTO push_delivery_logs
                    (id, subscription_id, user_id, event_key, title, body, category, action_link, http_status, status, attempts, error_message, sent_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
                [
                    self::uuid(),
                    $subscriptionId,
                    $userId,
                    $eventKey,
                    substr($title, 0, 190),
                    $body,
                    substr($category, 0, 40),
                    substr($actionLink, 0, 250),
                    $httpStatus > 0 ? $httpStatus : null,
                    $status,
                    $error !== null ? substr($error, 0, 390) : null,
                    $status === 'sent' ? gmdate('Y-m-d H:i:s') : null,
                ]
            );
        } catch (Throwable) {
        }
    }

    private static function detectPlatform(string $ua, string $hint): string
    {
        $h = strtolower($ua . ' ' . $hint);
        if (str_contains($h, 'iphone') || str_contains($h, 'ipad') || str_contains($h, 'ipod')) {
            return 'ios';
        }
        if (str_contains($h, 'android')) {
            return 'android';
        }
        if (str_contains($h, 'windows')) {
            return 'windows';
        }
        if (str_contains($h, 'mac os') || str_contains($h, 'macintosh')) {
            return 'macos';
        }
        if (str_contains($h, 'linux')) {
            return 'linux';
        }
        return 'web';
    }

    private static function buildDeviceLabel(string $ua, string $platform): string
    {
        $browser = 'Browser';
        if (stripos($ua, 'Edg/') !== false) $browser = 'Edge';
        elseif (stripos($ua, 'Chrome/') !== false) $browser = 'Chrome';
        elseif (stripos($ua, 'Firefox/') !== false) $browser = 'Firefox';
        elseif (stripos($ua, 'Safari/') !== false) $browser = 'Safari';
        return ucfirst($platform) . ' • ' . $browser;
    }

    private static function b64uEncode(string $bin): string
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    private static function b64uDecode(string $str): string
    {
        $pad = strlen($str) % 4;
        if ($pad > 0) {
            $str .= str_repeat('=', 4 - $pad);
        }
        return base64_decode(strtr($str, '-_', '+/'), true) ?: '';
    }

    private static function uuid(): string
    {
        $d = random_bytes(16);
        $d[6] = chr((ord($d[6]) & 0x0f) | 0x40);
        $d[8] = chr((ord($d[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($d), 4));
    }
}
