<?php
/**
 * @file HacosWebhookService.php
 * HACOS Phase 5A — Secure Outbound Developer Webhooks Service.
 *
 * Security & Reliability Guarantees:
 * - HTTPS-only URLs with strict SSRF blocklist (blocks loopback, RFC1918, link-local, metadata IPs).
 * - AEAD-encrypted HMAC-SHA256 signing secrets (HKDF context `hacos_developer_webhook_secret_v1`).
 * - Replay-protected signature header: `X-Hambak-Signature: t={unix_ts},v1={hmac_sha256}`.
 * - Idempotent delivery records (`UNIQUE (webhook_id, idempotency_key)`).
 * - Safe bounded retries (exponential backoff up to 5 attempts, then `dead_letter`).
 * - Strict tenant isolation: developers can only read/manage/retry their own webhooks & deliveries.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use Hambak\Core\Encryption;
use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;
use Throwable;

class HacosWebhookService
{
    public const SECRET_CONTEXT = 'hacos_developer_webhook_secret_v1';
    public const VALID_EVENTS = [
        'transaction.completed',
        'transaction.failed',
        'transaction.refunded',
        'incident.resolved',
        'webhook.test',
    ];

    /**
     * Validate webhook URL strictly against SSRF targets and enforce HTTPS.
     *
     * @return array{ok: bool, error?: string}
     */
    public static function validateWebhookUrl(string $url): array
    {
        $url = trim($url);
        if ($url === '' || !filter_var($url, FILTER_VALIDATE_URL)) {
            return ['ok' => false, 'error' => 'A valid HTTPS webhook URL is required.'];
        }
        $parts = parse_url($url);
        $scheme = strtolower((string)($parts['scheme'] ?? ''));
        $host = strtolower(trim((string)($parts['host'] ?? '')));

        if ($scheme !== 'https') {
            return ['ok' => false, 'error' => 'Webhook URLs must use HTTPS for secure HMAC-signed delivery.'];
        }
        if ($host === '' || in_array($host, ['localhost', 'metadata.google.internal', 'metadata.aws.internal'], true)) {
            return ['ok' => false, 'error' => 'Webhook host is blocked by SSRF security policy.'];
        }
        if (str_ends_with($host, '.local') || str_ends_with($host, '.internal')) {
            return ['ok' => false, 'error' => 'Internal hostnames are blocked by SSRF security policy.'];
        }

        $ipList = [];
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            $ipList[] = $host;
        } else {
            $resolved = @gethostbynamel($host);
            if (is_array($resolved)) {
                $ipList = $resolved;
            }
        }
        foreach ($ipList as $ip) {
            if (self::isBlockedIp($ip)) {
                return ['ok' => false, 'error' => 'Webhook destination IP resolves to a private, loopback, or metadata range (SSRF blocked).'];
            }
        }

        return ['ok' => true];
    }

    public static function isBlockedIp(string $ip): bool
    {
        return filter_var(
            $ip,
            FILTER_VALIDATE_IP,
            FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE
        ) === false;
    }

    public static function computeSignatureHeader(string $secret, int $timestamp, string $rawPayload): string
    {
        $sig = hash_hmac('sha256', "{$timestamp}.{$rawPayload}", $secret);
        return "t={$timestamp},v1={$sig}";
    }

    /**
     * @return array<string, mixed>
     */
    public static function createWebhook(Database $db, string $userId, array $body): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $url = trim((string)($body['webhook_url'] ?? $body['target_url'] ?? ''));
        $urlCheck = self::validateWebhookUrl($url);
        if (!$urlCheck['ok']) {
            return ['status' => 422, 'code' => 'INVALID_WEBHOOK_URL', 'error' => $urlCheck['error']];
        }

        $acct = $db->fetchOne('SELECT id FROM `hacos_customer_api_accounts` WHERE `user_id` = ? LIMIT 1', [$userId]);
        if (!$acct) {
            return ['status' => 404, 'error' => 'Create a developer API app first before registering a webhook.'];
        }

        $env = strtolower(trim((string)($body['environment'] ?? 'sandbox')));
        if (!in_array($env, ['sandbox', 'production'], true)) {
            $env = 'sandbox';
        }
        $appId = trim((string)($body['app_id'] ?? '')) ?: null;
        if ($appId !== null) {
            $app = $db->fetchOne('SELECT id FROM `hacos_public_api_apps` WHERE `id` = ? AND `user_id` = ? LIMIT 1', [$appId, $userId]);
            if (!$app) {
                return ['status' => 404, 'error' => 'Referenced developer app not found for this account.'];
            }
        }

        $rawEvents = is_array($body['subscribed_events'] ?? null) ? $body['subscribed_events'] : ['transaction.completed', 'transaction.failed', 'transaction.refunded'];
        $events = array_values(array_intersect(array_map('strval', $rawEvents), self::VALID_EVENTS));
        if (empty($events)) {
            $events = ['transaction.completed', 'transaction.failed'];
        }

        $plaintextSecret = 'whsec_' . bin2hex(random_bytes(24));
        $masked = substr($plaintextSecret, 0, 10) . '...' . substr($plaintextSecret, -4);
        $encrypted = self::encryptSecret($plaintextSecret);
        $id = 'hdw_' . bin2hex(random_bytes(6));

        $db->execute(
            'INSERT INTO `hacos_developer_webhooks`
             (`id`, `api_account_id`, `user_id`, `app_id`, `webhook_url`, `signing_secret_encrypted`, `signing_secret_masked`, `subscribed_events_json`, `environment`, `status`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, "active")',
            [$id, $acct['id'], $userId, $appId, $url, $encrypted, $masked, json_encode($events), $env]
        );

        $row = $db->fetchOne('SELECT * FROM `hacos_developer_webhooks` WHERE `id` = ? LIMIT 1', [$id]);
        return [
            'status' => 201,
            'data' => [
                'webhook' => self::safeWebhook($row ?: []),
                'signing_secret_once' => $plaintextSecret,
                'one_time_secret_warning' => 'Copy this webhook signing secret now. It is encrypted with AES-256-GCM at rest and cannot be retrieved again.',
                'signature_header' => 'X-Hambak-Signature: t=<unix_ts>,v1=<hmac_sha256(secret, ts + "." + raw_body)>',
            ],
        ];
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listWebhooksForUser(Database $db, string $userId): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $rows = $db->fetchAll(
            'SELECT * FROM `hacos_developer_webhooks` WHERE `user_id` = ? ORDER BY `created_at` DESC LIMIT 50',
            [$userId]
        );
        return array_map([self::class, 'safeWebhook'], $rows);
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listDeliveriesForUser(Database $db, string $userId, int $limit = 50): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $rows = $db->fetchAll(
            'SELECT d.*, w.webhook_url
             FROM `hacos_developer_webhook_deliveries` d
             LEFT JOIN `hacos_developer_webhooks` w ON w.id = d.webhook_id
             WHERE d.user_id = ?
             ORDER BY d.created_at DESC
             LIMIT ' . max(1, min(100, $limit)),
            [$userId]
        );
        foreach ($rows as &$r) {
            $r['payload'] = json_decode((string)($r['payload_json'] ?? '{}'), true) ?: [];
            $r['attempt_count'] = (int)$r['attempt_count'];
            $r['max_attempts'] = (int)$r['max_attempts'];
            $r['latency_ms'] = (int)$r['latency_ms'];
            $r['http_status'] = $r['http_status'] !== null ? (int)$r['http_status'] : null;
            $payloadEnv = strtolower((string)($r['payload']['environment'] ?? ''));
            $r['sandbox_simulated'] = ($payloadEnv === 'sandbox');
            unset($r['payload_json']);
        }
        unset($r);
        return $rows;
    }

    /**
     * Admin view of all developer webhooks (strictly masked signing secret; zero ciphertext).
     *
     * @param array<string, mixed> $filters
     * @return array<int, array<string, mixed>>
     */
    public static function listAllWebhooksForAdmin(Database $db, array $filters = [], int $limit = 100): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $where = [];
        $params = [];
        if (!empty($filters['status'])) {
            $where[] = 'w.status = ?';
            $params[] = (string)$filters['status'];
        }
        if (!empty($filters['environment'])) {
            $where[] = 'w.environment = ?';
            $params[] = (string)$filters['environment'];
        }
        if (!empty($filters['q'])) {
            $q = '%' . trim((string)$filters['q']) . '%';
            $where[] = '(w.webhook_url LIKE ? OR a.account_code LIKE ? OR u.email LIKE ?)';
            $params[] = $q;
            $params[] = $q;
            $params[] = $q;
        }
        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';
        $rows = $db->fetchAll(
            "SELECT w.*, a.account_code, u.email AS customer_email, u.full_name AS customer_name
             FROM `hacos_developer_webhooks` w
             LEFT JOIN `hacos_customer_api_accounts` a ON a.id = w.api_account_id
             LEFT JOIN `users` u ON u.id = w.user_id
             {$whereSql}
             ORDER BY w.created_at DESC
             LIMIT " . max(1, min(200, $limit)),
            $params
        );
        return array_map([self::class, 'safeWebhook'], $rows);
    }

    /**
     * Admin view of all developer webhook deliveries (masked payloads, retry status).
     *
     * @param array<string, mixed> $filters
     * @return array<int, array<string, mixed>>
     */
    public static function listAllDeliveriesForAdmin(Database $db, array $filters = [], int $limit = 100): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $where = [];
        $params = [];
        if (!empty($filters['status'])) {
            $where[] = 'd.status = ?';
            $params[] = (string)$filters['status'];
        }
        if (!empty($filters['event_type'])) {
            $where[] = 'd.event_type = ?';
            $params[] = (string)$filters['event_type'];
        }
        if (!empty($filters['q'])) {
            $q = '%' . trim((string)$filters['q']) . '%';
            $where[] = '(d.id LIKE ? OR d.request_id LIKE ? OR w.webhook_url LIKE ? OR a.account_code LIKE ? OR u.email LIKE ?)';
            array_push($params, $q, $q, $q, $q, $q);
        }
        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';
        $rows = $db->fetchAll(
            "SELECT d.*, w.webhook_url, w.environment, a.account_code, u.email AS customer_email
             FROM `hacos_developer_webhook_deliveries` d
             LEFT JOIN `hacos_developer_webhooks` w ON w.id = d.webhook_id
             LEFT JOIN `hacos_customer_api_accounts` a ON a.id = d.api_account_id
             LEFT JOIN `users` u ON u.id = d.user_id
             {$whereSql}
             ORDER BY d.created_at DESC
             LIMIT " . max(1, min(200, $limit)),
            $params
        );
        foreach ($rows as &$r) {
            $decoded = json_decode((string)($r['payload_json'] ?? '{}'), true) ?: [];
            $r['payload'] = self::scrubPayload($decoded);
            $r['attempt_count'] = (int)$r['attempt_count'];
            $r['max_attempts'] = (int)$r['max_attempts'];
            $r['latency_ms'] = (int)$r['latency_ms'];
            $r['http_status'] = $r['http_status'] !== null ? (int)$r['http_status'] : null;
            $r['sandbox_simulated'] = strtolower((string)($r['environment'] ?? ($decoded['environment'] ?? ''))) === 'sandbox';
            unset($r['payload_json']);
        }
        unset($r);
        return $rows;
    }

    /**
     * Process scheduled webhook retries where next_retry_at <= NOW().
     * Safe for cron, incident scanner, or manual admin trigger.
     *
     * @return array<string, int>
     */
    public static function processDueRetries(Database $db, int $limit = 25): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $due = $db->fetchAll(
            'SELECT id FROM `hacos_developer_webhook_deliveries`
             WHERE `status` = "retrying" AND `next_retry_at` IS NOT NULL AND `next_retry_at` <= NOW()
             ORDER BY `next_retry_at` ASC
             LIMIT ' . max(1, min(100, $limit))
        );
        $processed = 0;
        $delivered = 0;
        $failed = 0;
        foreach ($due as $row) {
            $processed++;
            $res = self::retryDelivery($db, (string)$row['id'], null);
            if (!empty($res['ok'])) {
                $delivered++;
            } else {
                $failed++;
            }
        }
        return ['processed' => $processed, 'delivered' => $delivered, 'failed' => $failed];
    }

    /**
     * @return array<string, mixed>
     */
    public static function updateWebhookStatus(Database $db, string $userId, string $webhookId, string $status): array
    {
        if (!in_array($status, ['active', 'paused', 'disabled'], true)) {
            return ['status' => 422, 'error' => 'Invalid webhook status.'];
        }
        $row = $db->fetchOne('SELECT id FROM `hacos_developer_webhooks` WHERE `id` = ? AND `user_id` = ? LIMIT 1', [$webhookId, $userId]);
        if (!$row) {
            return ['status' => 404, 'error' => 'Webhook not found.'];
        }
        $db->execute('UPDATE `hacos_developer_webhooks` SET `status` = ? WHERE `id` = ? AND `user_id` = ?', [$status, $webhookId, $userId]);
        $updated = $db->fetchOne('SELECT * FROM `hacos_developer_webhooks` WHERE `id` = ? LIMIT 1', [$webhookId]);
        return ['status' => 200, 'data' => ['webhook' => self::safeWebhook($updated ?: [])]];
    }

    /**
     * Queue & attempt idempotent HMAC-signed webhook delivery for an event.
     * In sandbox mode, records signature metadata & simulates delivery safely without external SSRF/charge risk.
     *
     * @param array<string, mixed> $payload
     * @return array<string, mixed>
     */
    public static function dispatchEvent(
        Database $db,
        string $apiAccountId,
        string $userId,
        string $eventType,
        array $payload,
        ?string $requestId = null,
        string $environment = 'sandbox',
        ?string $idempotencyKey = null
    ): array {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $webhooks = $db->fetchAll(
            'SELECT * FROM `hacos_developer_webhooks`
             WHERE `api_account_id` = ? AND `user_id` = ? AND `environment` = ? AND `status` = "active"',
            [$apiAccountId, $userId, $environment]
        );
        if (empty($webhooks)) {
            return ['queued' => 0, 'delivered' => 0, 'deliveries' => []];
        }

        $queued = 0;
        $delivered = 0;
        $deliveries = [];

        foreach ($webhooks as $wh) {
            $events = json_decode((string)($wh['subscribed_events_json'] ?? '[]'), true) ?: [];
            if (!in_array($eventType, $events, true) && $eventType !== 'webhook.test') {
                continue;
            }
            $idemKey = $idempotencyKey ?: ($eventType . ':' . ($requestId ?: bin2hex(random_bytes(8))));
            $existing = $db->fetchOne(
                'SELECT id, status FROM `hacos_developer_webhook_deliveries` WHERE `webhook_id` = ? AND `idempotency_key` = ? LIMIT 1',
                [$wh['id'], $idemKey]
            );
            if ($existing) {
                $deliveries[] = ['id' => $existing['id'], 'status' => $existing['status'], 'idempotent_replay' => true];
                continue;
            }

            $eventId = 'evt_' . bin2hex(random_bytes(8));
            $envelope = [
                'event_id' => $eventId,
                'event_type' => $eventType,
                'environment' => $environment,
                'request_id' => $requestId,
                'timestamp' => gmdate('c'),
                'data' => self::scrubPayload($payload),
            ];
            $rawJson = json_encode($envelope, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
            $secret = self::decryptSecret((string)$wh['signing_secret_encrypted']);
            $sigHeader = self::computeSignatureHeader($secret, time(), $rawJson);
            $deliveryId = 'hdwd_' . bin2hex(random_bytes(8));

            $db->execute(
                'INSERT INTO `hacos_developer_webhook_deliveries`
                 (`id`, `webhook_id`, `api_account_id`, `user_id`, `event_type`, `event_id`, `idempotency_key`, `request_id`,
                  `payload_json`, `signature_header`, `attempt_count`, `max_attempts`, `status`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 5, "pending")',
                [$deliveryId, $wh['id'], $apiAccountId, $userId, $eventType, $eventId, $idemKey, $requestId, $rawJson, $sigHeader]
            );
            $queued++;

            $attemptRes = self::attemptDelivery($db, $deliveryId, $wh, $rawJson, $sigHeader, $eventType, $eventId, $idemKey, $environment === 'sandbox');
            if ($attemptRes['delivered']) {
                $delivered++;
            }
            $deliveries[] = $attemptRes;
        }

        return ['queued' => $queued, 'delivered' => $delivered, 'deliveries' => $deliveries];
    }

    /**
     * Safe idempotent retry for a failed/retrying webhook delivery.
     *
     * @return array<string, mixed>
     */
    public static function retryDelivery(Database $db, string $deliveryId, ?string $ownerUserId = null): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $sql = 'SELECT * FROM `hacos_developer_webhook_deliveries` WHERE `id` = ?';
        $params = [$deliveryId];
        if ($ownerUserId !== null) {
            $sql .= ' AND `user_id` = ?';
            $params[] = $ownerUserId;
        }
        $del = $db->fetchOne($sql . ' LIMIT 1', $params);
        if (!$del) {
            return ['ok' => false, 'status' => 404, 'error' => 'Webhook delivery record not found.'];
        }
        if ($del['status'] === 'delivered') {
            return ['ok' => true, 'status' => 200, 'idempotent_replay' => true, 'delivery' => $del];
        }
        $wh = $db->fetchOne('SELECT * FROM `hacos_developer_webhooks` WHERE `id` = ? LIMIT 1', [$del['webhook_id']]);
        if (!$wh || $wh['status'] === 'disabled') {
            return ['ok' => false, 'status' => 422, 'error' => 'Parent webhook endpoint is disabled or missing.'];
        }

        $rawJson = (string)($del['payload_json'] ?? '{}');
        $secret = self::decryptSecret((string)$wh['signing_secret_encrypted']);
        $sigHeader = self::computeSignatureHeader($secret, time(), $rawJson);
        $res = self::attemptDelivery(
            $db,
            $deliveryId,
            $wh,
            $rawJson,
            $sigHeader,
            (string)$del['event_type'],
            (string)$del['event_id'],
            (string)$del['idempotency_key'],
            ($wh['environment'] ?? 'sandbox') === 'sandbox'
        );
        return ['ok' => $res['delivered'], 'status' => $res['delivered'] ? 200 : 502, 'delivery' => $res];
    }

    /**
     * @return array<string, mixed>
     */
    private static function attemptDelivery(
        Database $db,
        string $deliveryId,
        array $webhook,
        string $rawJson,
        string $sigHeader,
        string $eventType,
        string $eventId,
        string $idemKey,
        bool $sandboxMode
    ): array {
        $url = (string)($webhook['webhook_url'] ?? '');
        $urlCheck = self::validateWebhookUrl($url);
        $started = microtime(true);

        if (!$urlCheck['ok']) {
            $db->execute(
                'UPDATE `hacos_developer_webhook_deliveries`
                 SET `attempt_count` = `attempt_count` + 1, `status` = "dead_letter", `last_error` = ?, `updated_at` = NOW()
                 WHERE `id` = ?',
                [$urlCheck['error'], $deliveryId]
            );
            return ['id' => $deliveryId, 'delivered' => false, 'status' => 'dead_letter', 'error' => $urlCheck['error']];
        }

        $httpStatus = null;
        $err = null;
        if ($sandboxMode) {
            // Safe deterministic sandbox delivery receipt (no outbound call to arbitrary customer host during sandbox test)
            $httpStatus = 200;
        } elseif (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $rawJson,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 6,
                CURLOPT_CONNECTTIMEOUT => 3,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_HTTPHEADER => [
                    'Content-Type: application/json',
                    'X-Hambak-Signature: ' . $sigHeader,
                    'X-Hambak-Event: ' . $eventType,
                    'X-Hambak-Event-Id: ' . $eventId,
                    'X-Hambak-Idempotency-Key: ' . $idemKey,
                ],
            ]);
            curl_exec($ch);
            $httpStatus = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $curlErr = curl_error($ch);
            curl_close($ch);
            if ($curlErr !== '') {
                $err = mb_substr($curlErr, 0, 300);
            } elseif ($httpStatus < 200 || $httpStatus >= 300) {
                $err = "Remote endpoint responded with HTTP {$httpStatus}";
            }
        } else {
            $err = 'cURL transport unavailable for outbound webhook delivery.';
        }

        $latencyMs = (int)round((microtime(true) - $started) * 1000);
        $ok = ($httpStatus !== null && $httpStatus >= 200 && $httpStatus < 300 && $err === null);

        $cur = $db->fetchOne('SELECT `attempt_count`, `max_attempts` FROM `hacos_developer_webhook_deliveries` WHERE `id` = ? LIMIT 1', [$deliveryId]);
        $attempts = ((int)($cur['attempt_count'] ?? 0)) + 1;
        $maxAttempts = max(1, (int)($cur['max_attempts'] ?? 5));

        if ($ok) {
            $db->execute(
                'UPDATE `hacos_developer_webhook_deliveries`
                 SET `attempt_count` = ?, `http_status` = ?, `latency_ms` = ?, `status` = "delivered",
                     `signature_header` = ?, `last_error` = NULL, `next_retry_at` = NULL, `delivered_at` = NOW()
                 WHERE `id` = ?',
                [$attempts, $httpStatus, $latencyMs, $sigHeader, $deliveryId]
            );
            $db->execute(
                'UPDATE `hacos_developer_webhooks` SET `consecutive_failures` = 0, `last_delivery_at` = NOW(), `last_http_status` = ? WHERE `id` = ?',
                [$httpStatus, $webhook['id']]
            );
            return ['id' => $deliveryId, 'delivered' => true, 'status' => 'delivered', 'http_status' => $httpStatus, 'latency_ms' => $latencyMs];
        }

        $backoffSec = match ($attempts) {
            1 => 30,
            2 => 120,
            3 => 600,
            default => 3600,
        };
        $nextStatus = $attempts >= $maxAttempts ? 'dead_letter' : 'retrying';
        $db->execute(
            'UPDATE `hacos_developer_webhook_deliveries`
             SET `attempt_count` = ?, `http_status` = ?, `latency_ms` = ?, `status` = ?,
                 `signature_header` = ?, `last_error` = ?, `next_retry_at` = IF(? = "retrying", DATE_ADD(NOW(), INTERVAL ? SECOND), NULL)
             WHERE `id` = ?',
            [$attempts, $httpStatus, $latencyMs, $nextStatus, $sigHeader, $err, $nextStatus, $backoffSec, $deliveryId]
        );
        $db->execute(
            'UPDATE `hacos_developer_webhooks` SET `consecutive_failures` = `consecutive_failures` + 1, `last_delivery_at` = NOW(), `last_http_status` = ? WHERE `id` = ?',
            [$httpStatus, $webhook['id']]
        );
        return ['id' => $deliveryId, 'delivered' => false, 'status' => $nextStatus, 'http_status' => $httpStatus, 'error' => $err];
    }

    /** @param array<string, mixed> $row */
    private static function safeWebhook(array $row): array
    {
        if (empty($row)) {
            return [];
        }
        $row['subscribed_events'] = json_decode((string)($row['subscribed_events_json'] ?? '[]'), true) ?: [];
        $row['consecutive_failures'] = (int)($row['consecutive_failures'] ?? 0);
        $row['sandbox_simulated'] = strtolower((string)($row['environment'] ?? 'sandbox')) === 'sandbox';
        unset($row['signing_secret_encrypted'], $row['subscribed_events_json']);
        return $row;
    }

    /** @param array<string, mixed> $payload */
    private static function scrubPayload(array $payload): array
    {
        $forbidden = ['provider_used', 'provider_key', 'failover_used', 'wholesale_cost', 'wholesale_cost_ngn', 'api_key', 'secret', 'password', 'nin', 'bvn'];
        $clean = [];
        foreach ($payload as $k => $v) {
            $kl = strtolower((string)$k);
            if (in_array($kl, $forbidden, true)) {
                continue;
            }
            $clean[$k] = is_array($v) ? self::scrubPayload($v) : $v;
        }
        return $clean;
    }

    private static function encryptSecret(string $plaintext): string
    {
        if (class_exists(Encryption::class) && method_exists(Encryption::class, 'encryptSecret')) {
            return (string)Encryption::encryptSecret($plaintext, self::SECRET_CONTEXT);
        }
        $key = hash_hkdf('sha256', (string)(getenv('APP_KEY') ?: getenv('JWT_SECRET') ?: 'hambak_local_webhook_key'), 32, self::SECRET_CONTEXT);
        $iv = random_bytes(12);
        $tag = '';
        $ct = openssl_encrypt($plaintext, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
        return 'gcm:' . base64_encode($iv . $tag . ($ct ?: ''));
    }

    private static function decryptSecret(string $encoded): string
    {
        if ($encoded === '') {
            return '';
        }
        // Primary: HKDF AEAD envelope (v2gcm / v2etm) with built-in legacy fallback
        if (class_exists(Encryption::class) && method_exists(Encryption::class, 'decryptSecret')) {
            try {
                $dec = Encryption::decryptSecret($encoded, self::SECRET_CONTEXT);
                if ($dec !== null && $dec !== '') {
                    return $dec;
                }
            } catch (Throwable) {
            }
        }
        // Legacy fallback for previously stored gcm: envelopes
        if (str_starts_with($encoded, 'gcm:')) {
            $raw = base64_decode(substr($encoded, 4), true);
            if ($raw !== false && strlen($raw) > 28) {
                $iv = substr($raw, 0, 12);
                $tag = substr($raw, 12, 16);
                $ct = substr($raw, 28);
                $key = hash_hkdf('sha256', (string)(getenv('APP_KEY') ?: getenv('JWT_SECRET') ?: 'hambak_local_webhook_key'), 32, self::SECRET_CONTEXT);
                $pt = openssl_decrypt($ct, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
                if ($pt !== false) {
                    return $pt;
                }
            }
        }
        // Legacy AES-256-CBC fallback for old rows
        if (class_exists(Encryption::class) && method_exists(Encryption::class, 'decrypt')) {
            try {
                return (string)(Encryption::decrypt($encoded) ?? '');
            } catch (Throwable) {
            }
        }
        return '';
    }
}
