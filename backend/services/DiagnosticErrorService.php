<?php
/**
 * @file DiagnosticErrorService.php
 * Centralized error handling, secret redaction, customer-safe HAMBAK messaging,
 * and Super Admin technical diagnostics logging.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Security;
use Throwable;

class DiagnosticErrorService
{
    public const VALID_ORIGINS = [
        'hambak_internal',
        'provider_api',
        'network_timeout',
        'configuration',
        'insufficient_balance',
        'validation',
    ];

    public const VALID_OUTCOMES = [
        'accepted',
        'pending',
        'failed',
        'uncertain',
    ];

    private static bool $schemaEnsured = false;

    public static function ensureSchema(Database $db): void
    {
        if (self::$schemaEnsured) {
            return;
        }
        try {
            $db->execute(
                "CREATE TABLE IF NOT EXISTS `system_error_diagnostics` (
                    `id` VARCHAR(64) NOT NULL,
                    `reference` VARCHAR(96) NULL,
                    `user_id` VARCHAR(64) NULL,
                    `service_key` VARCHAR(80) NULL,
                    `provider_id` VARCHAR(64) NULL,
                    `endpoint_path` VARCHAR(190) NULL,
                    `http_status` INT NOT NULL DEFAULT 500,
                    `error_code` VARCHAR(64) NULL,
                    `failure_origin` VARCHAR(48) NOT NULL DEFAULT 'hambak_internal',
                    `request_outcome` VARCHAR(32) NOT NULL DEFAULT 'failed',
                    `debit_status` VARCHAR(32) NOT NULL DEFAULT 'not_debited',
                    `refund_status` VARCHAR(32) NOT NULL DEFAULT 'none',
                    `final_outcome` VARCHAR(64) NOT NULL DEFAULT 'failed',
                    `customer_message` VARCHAR(255) NOT NULL,
                    `original_error` TEXT NULL,
                    `redacted_provider_response` MEDIUMTEXT NULL,
                    `failover_trace_json` TEXT NULL,
                    `providers_attempted` VARCHAR(255) NULL,
                    `severity` VARCHAR(16) NOT NULL DEFAULT 'error',
                    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (`id`),
                    KEY `idx_sed_ref` (`reference`),
                    KEY `idx_sed_provider` (`provider_id`),
                    KEY `idx_sed_origin` (`failure_origin`),
                    KEY `idx_sed_outcome` (`request_outcome`),
                    KEY `idx_sed_service` (`service_key`),
                    KEY `idx_sed_created` (`created_at`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
            );
            self::$schemaEnsured = true;
        } catch (Throwable $e) {
            error_log('[DiagnosticErrorService::ensureSchema] ' . $e->getMessage());
        }
    }

    /**
     * Strictly redacts credentials, secrets, tokens, cookies, auth headers, and sensitive keys
     * from plain strings — enforced EVEN for Super Admin diagnostic records.
     */
    public static function redactText(?string $text, int $maxLength = 2000): ?string
    {
        if ($text === null) {
            return null;
        }
        $clean = trim($text);
        if ($clean === '') {
            return '';
        }

        // Auth headers, cookies, bearer/basic tokens
        $patterns = [
            '/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=\-]{6,}/i' => '$1 [REDACTED]',
            '/((?:authorization|x[-_]api[-_]key|x[-_]auth[-_]token|cookie|set-cookie)\s*[:=]\s*)[^\r\n;,}]+/i' => '$1[REDACTED]',
            '/((?:api[_-]?key|secret(?:[_-]?key)?|private[_-]?key|public[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|auth[_-]?token|webhook[_-]?(?:secret|hash)|password|passwd|pass|pin|transaction[_-]?pin|db_pass|smtp_pass|token)\s*["\']?\s*[:=]\s*["\']?)[^"\'\s,&;}\r\n]+/i' => '$1[REDACTED]',
            '/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9_\-]{8,}/i' => '[REDACTED_KEY]',
            '/\bbs_(?:live|test)_[A-Za-z0-9_\-]{6,}/i' => '[REDACTED_KEY]',
            '/\bFLW(?:SECK|PUBK|SEC_HASH)[-_A-Za-z0-9]{6,}/i' => '[REDACTED_KEY]',
            '/([?&](?:api[_-]?key|secret|token|key|password|pin|nin|bvn|auth)=)[^&\s]+/i' => '$1[REDACTED]',
            '/data:[a-z0-9\/+-]+;base64,[A-Za-z0-9+\/=_\-]+/i' => '[REDACTED_BASE64_URI]',
            '/(mysql|pgsql|mariadb):\/\/[^:\s]+:[^@\s]+@/i' => '$1://[REDACTED]:[REDACTED]@',
        ];
        foreach ($patterns as $regex => $replacement) {
            $clean = preg_replace($regex, $replacement, $clean) ?? $clean;
        }

        if (mb_strlen($clean) > $maxLength) {
            $clean = mb_substr($clean, 0, $maxLength) . '...[TRUNCATED]';
        }
        return $clean;
    }

    /**
     * Recursively redacts structured arrays/JSON responses for Super Admin diagnostics.
     */
    public static function redactStructured(mixed $payload, int $maxLength = 4000): ?string
    {
        if ($payload === null) {
            return null;
        }
        $sanitized = Security::sanitizeProviderLogPayload($payload, $maxLength);
        if ($sanitized === null) {
            return null;
        }
        return self::redactText($sanitized, $maxLength);
    }

    /**
     * Classifies a failure into a standardized origin bucket.
     */
    public static function classifyOrigin(
        string $rawError,
        ?string $providerId = null,
        int $httpStatus = 500,
        ?string $errorCode = null
    ): string {
        $codeUpper = strtoupper(trim((string)$errorCode));
        $lower = strtolower($rawError);

        if (in_array($codeUpper, ['VALIDATION_ERROR', 'INVALID_INPUT', 'OPTION_UNSUPPORTED'], true)
            || ($httpStatus === 422 && $providerId === null)
        ) {
            return 'validation';
        }
        if (in_array($codeUpper, ['NO_FUNDED_PROVIDER', 'INSUFFICIENT_BALANCE', 'INSUFFICIENT_FUNDS'], true)
            || preg_match('/\b(?:insufficient\s+(?:balance|funds|wallet)|low\s+balance|no\s+funded\s+provider|wallet\s+balance)\b/i', $rawError) === 1
        ) {
            return 'insufficient_balance';
        }
        if (in_array($codeUpper, ['TIMEOUT_UNKNOWN', 'NETWORK_TIMEOUT', 'GATEWAY_TIMEOUT'], true)
            || $httpStatus === 504
            || preg_match('/\b(?:timed?\s*out|timeout|curl\s*error\s*28|connection\s+(?:refused|reset|failed)|could\s+not\s+resolve\s+host|empty\s+reply|network\s+error)\b/i', $rawError) === 1
        ) {
            return 'network_timeout';
        }
        if (in_array($codeUpper, ['CREDENTIALS_ERROR', 'NOT_CONFIGURED', 'MARGIN_SAFEGUARD_BLOCKED', 'SANDBOX_ONLY'], true)
            || preg_match('/\b(?:not\s+configured|credentials?\s+(?:missing|invalid)|invalid\s+api[_\s-]?key|secret[_\s-]?key\s+is\s+not|sandbox|pricing\s+safeguard|margin\s+safeguard|negative\s+margin|ip\s+(?:address\s+)?not\s+whitelisted|unauthorized\s+ip)\b/i', $rawError) === 1
        ) {
            return 'configuration';
        }
        if ($providerId !== null && $providerId !== '' && $providerId !== 'hambak_internal'
            || in_array($codeUpper, ['PRE_ACCEPTANCE_FAILURE', 'TERMINAL_REJECTION', 'PROVIDER_ERROR', 'PROVIDER_REJECTED'], true)
            || str_contains($lower, 'provider')
            || str_contains($lower, 'upstream')
        ) {
            return 'provider_api';
        }
        return 'hambak_internal';
    }

    /**
     * Produces a clear, professional, HAMBAK-branded customer error message
     * with zero raw backend, provider, SQL, path, or credential leaks.
     */
    public static function toCustomerMessage(
        string $rawMessage,
        int $httpStatus = 500,
        ?string $origin = null,
        ?string $reference = null
    ): string {
        $refNote = ($reference !== null && trim($reference) !== '')
            ? ' Reference: ' . trim($reference) . '.'
            : '';

        if ($origin === 'network_timeout' || $httpStatus === 504) {
            return 'We are confirming the status of your request with our service network. Please check your transaction history shortly before retrying.' . $refNote;
        }
        if ($origin === 'insufficient_balance' || $origin === 'configuration') {
            return 'This HAMBAK service is temporarily unavailable. No funds were charged. Please try again shortly or contact HAMBAK Support.' . $refNote;
        }

        $fallback = match (true) {
            $httpStatus === 401 => 'Your session has expired. Please sign in to your HAMBAK account again.',
            $httpStatus === 403 => 'You do not have permission to access this HAMBAK feature.',
            $httpStatus === 404 => 'We could not find the requested HAMBAK record.',
            $httpStatus === 422 => 'Please review your details and try again.',
            $httpStatus === 429 => 'Too many requests were received. Please wait a moment and try again.',
            $httpStatus >= 500 => 'HAMBAK could not complete your request right now. Please try again shortly or contact HAMBAK Support.' . $refNote,
            default => Security::ERR_PROVIDER_UNAVAILABLE,
        };

        $sanitized = Security::sanitizeCustomerError($rawMessage, $fallback);
        // Never leak references into duplicate plain messages
        return $sanitized;
    }

    /**
     * Records a redacted technical diagnostic row for Super Admin visibility.
     * Always fail-safe so diagnostic logging can never interrupt customer flows.
     *
     * @param array<string, mixed> $entry
     */
    public static function record(array $entry, ?Database $db = null): ?string
    {
        $rawError = (string)($entry['original_error'] ?? '');
        $providerId = isset($entry['provider_id']) && $entry['provider_id'] !== ''
            ? strtolower(trim((string)$entry['provider_id']))
            : null;
        $httpStatus = (int)($entry['http_status'] ?? 500);
        $errorCode = isset($entry['error_code']) && $entry['error_code'] !== ''
            ? strtoupper(mb_substr(trim((string)$entry['error_code']), 0, 64))
            : null;

        $origin = strtolower(trim((string)($entry['failure_origin'] ?? '')));
        if (!in_array($origin, self::VALID_ORIGINS, true)) {
            $origin = self::classifyOrigin($rawError, $providerId, $httpStatus, $errorCode);
        }

        $outcome = strtolower(trim((string)($entry['request_outcome'] ?? 'failed')));
        if (!in_array($outcome, self::VALID_OUTCOMES, true)) {
            $outcome = 'failed';
        }

        $reference = isset($entry['reference']) && trim((string)$entry['reference']) !== ''
            ? mb_substr(trim((string)$entry['reference']), 0, 96)
            : null;

        $endpointPath = isset($entry['endpoint_path']) && trim((string)$entry['endpoint_path']) !== ''
            ? mb_substr(Security::sanitizeProviderUrl((string)$entry['endpoint_path']), 0, 190)
            : mb_substr(Security::sanitizeProviderUrl((string)(parse_url((string)($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH) ?: '')), 0, 190);

        $custMsg = trim((string)($entry['customer_message'] ?? ''));
        if ($custMsg === '') {
            $custMsg = self::toCustomerMessage($rawError, $httpStatus, $origin, $reference);
        } else {
            $custMsg = Security::sanitizeCustomerError($custMsg, self::toCustomerMessage($rawError, $httpStatus, $origin, $reference));
        }
        $custMsg = mb_substr($custMsg, 0, 255);

        $redactedError = self::redactText($rawError, 2000);
        $redactedResp = array_key_exists('redacted_provider_response', $entry)
            ? self::redactStructured($entry['redacted_provider_response'], 4000)
            : null;

        $traceJson = null;
        if (!empty($entry['failover_trace'])) {
            $traceJson = self::redactStructured($entry['failover_trace'], 3500);
        }

        $providersAttempted = null;
        if (!empty($entry['providers_attempted'])) {
            $providersAttempted = is_array($entry['providers_attempted'])
                ? implode(' -> ', array_map('strval', $entry['providers_attempted']))
                : (string)$entry['providers_attempted'];
            $providersAttempted = mb_substr(trim($providersAttempted), 0, 255);
        } elseif ($providerId !== null) {
            $providersAttempted = $providerId;
        }

        $severity = strtolower(trim((string)($entry['severity'] ?? ($httpStatus >= 500 || $outcome === 'uncertain' ? 'critical' : ($httpStatus >= 400 ? 'warning' : 'error')))));
        if (!in_array($severity, ['warning', 'error', 'critical'], true)) {
            $severity = 'error';
        }

        $diagId = 'diag_' . bin2hex(random_bytes(12));

        try {
            $conn = $db ?? Database::getInstance();
            self::ensureSchema($conn);
            $conn->execute(
                'INSERT INTO system_error_diagnostics (
                    id, reference, user_id, service_key, provider_id, endpoint_path,
                    http_status, error_code, failure_origin, request_outcome,
                    debit_status, refund_status, final_outcome, customer_message,
                    original_error, redacted_provider_response, failover_trace_json,
                    providers_attempted, severity
                ) VALUES (
                    :id, :ref, :uid, :sk, :pid, :ep,
                    :hs, :ec, :orig, :outc,
                    :deb, :rfnd, :fout, :cmsg,
                    :oerr, :pres, :ftrace,
                    :patt, :sev
                )',
                [
                    'id' => $diagId,
                    'ref' => $reference,
                    'uid' => isset($entry['user_id']) && $entry['user_id'] !== '' ? mb_substr((string)$entry['user_id'], 0, 64) : null,
                    'sk' => isset($entry['service_key']) && $entry['service_key'] !== '' ? mb_substr(strtolower(trim((string)$entry['service_key'])), 0, 80) : null,
                    'pid' => $providerId !== null ? mb_substr($providerId, 0, 64) : null,
                    'ep' => $endpointPath !== '' ? $endpointPath : null,
                    'hs' => $httpStatus,
                    'ec' => $errorCode,
                    'orig' => $origin,
                    'outc' => $outcome,
                    'deb' => mb_substr(strtolower(trim((string)($entry['debit_status'] ?? 'not_debited'))), 0, 32),
                    'rfnd' => mb_substr(strtolower(trim((string)($entry['refund_status'] ?? 'none'))), 0, 32),
                    'fout' => mb_substr(strtolower(trim((string)($entry['final_outcome'] ?? $outcome))), 0, 64),
                    'cmsg' => $custMsg,
                    'oerr' => $redactedError,
                    'pres' => $redactedResp,
                    'ftrace' => $traceJson,
                    'patt' => $providersAttempted,
                    'sev' => $severity,
                ]
            );
            return $diagId;
        } catch (Throwable $e) {
            error_log('[DiagnosticErrorService::record fallback] ' . ($redactedError ?? '') . ' | DB: ' . $e->getMessage());
            return null;
        }
    }

    /**
     * Searchable Super Admin technical diagnostics query (strictly parameterized).
     *
     * @param array<string, mixed> $filters
     * @return array<string, mixed>
     */
    public static function searchDiagnostics(Database $db, array $filters = [], int $limit = 50, int $offset = 0): array
    {
        self::ensureSchema($db);
        $limit = max(1, min(200, $limit));
        $offset = max(0, $offset);

        $where = ['1=1'];
        $params = [];

        if (!empty($filters['reference'])) {
            $where[] = 'reference LIKE :ref';
            $params['ref'] = '%' . trim((string)$filters['reference']) . '%';
        }
        if (!empty($filters['provider_id']) && strtolower((string)$filters['provider_id']) !== 'all') {
            $where[] = 'provider_id = :pid';
            $params['pid'] = strtolower(trim((string)$filters['provider_id']));
        }
        if (!empty($filters['failure_origin']) && strtolower((string)$filters['failure_origin']) !== 'all') {
            $where[] = 'failure_origin = :orig';
            $params['orig'] = strtolower(trim((string)$filters['failure_origin']));
        }
        if (!empty($filters['request_outcome']) && strtolower((string)$filters['request_outcome']) !== 'all') {
            $where[] = 'request_outcome = :outc';
            $params['outc'] = strtolower(trim((string)$filters['request_outcome']));
        }
        if (!empty($filters['service_key'])) {
            $where[] = 'service_key = :sk';
            $params['sk'] = strtolower(trim((string)$filters['service_key']));
        }
        if (!empty($filters['severity']) && strtolower((string)$filters['severity']) !== 'all') {
            $where[] = 'severity = :sev';
            $params['sev'] = strtolower(trim((string)$filters['severity']));
        }
        if (!empty($filters['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}/', (string)$filters['date_from'])) {
            $where[] = 'created_at >= :df';
            $params['df'] = substr((string)$filters['date_from'], 0, 10) . ' 00:00:00';
        }
        if (!empty($filters['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}/', (string)$filters['date_to'])) {
            $where[] = 'created_at <= :dt';
            $params['dt'] = substr((string)$filters['date_to'], 0, 10) . ' 23:59:59';
        }
        if (!empty($filters['q'])) {
            $q = '%' . trim((string)$filters['q']) . '%';
            $where[] = '(reference LIKE :q OR service_key LIKE :q OR provider_id LIKE :q OR original_error LIKE :q OR customer_message LIKE :q OR error_code LIKE :q OR endpoint_path LIKE :q)';
            $params['q'] = $q;
        }

        $whereSql = implode(' AND ', $where);
        $totalRow = $db->fetchOne("SELECT COUNT(*) AS cnt FROM system_error_diagnostics WHERE {$whereSql}", $params);
        $total = (int)($totalRow['cnt'] ?? 0);

        $rows = $db->fetchAll(
            "SELECT * FROM system_error_diagnostics WHERE {$whereSql} ORDER BY created_at DESC LIMIT {$limit} OFFSET {$offset}",
            $params
        );

        foreach ($rows as &$r) {
            $r['failover_trace'] = !empty($r['failover_trace_json']) ? json_decode((string)$r['failover_trace_json'], true) : [];
            if (!empty($r['redacted_provider_response'])) {
                $decoded = json_decode((string)$r['redacted_provider_response'], true);
                $r['provider_response_parsed'] = is_array($decoded) ? $decoded : null;
            } else {
                $r['provider_response_parsed'] = null;
            }
        }
        unset($r);

        return [
            'items' => $rows,
            'total' => $total,
            'limit' => $limit,
            'offset' => $offset,
        ];
    }

    /**
     * Summary counts for Super Admin Technical Diagnostics dashboard.
     *
     * @return array<string, mixed>
     */
    public static function getSummary(Database $db, int $hours = 24): array
    {
        self::ensureSchema($db);
        $hours = max(1, min(720, $hours));
        $since = date('Y-m-d H:i:s', time() - ($hours * 3600));

        $totals = $db->fetchOne(
            'SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN request_outcome = "failed" THEN 1 ELSE 0 END) AS failed_count,
                SUM(CASE WHEN request_outcome = "uncertain" THEN 1 ELSE 0 END) AS uncertain_count,
                SUM(CASE WHEN refund_status = "refunded" THEN 1 ELSE 0 END) AS refunded_count,
                SUM(CASE WHEN refund_status = "refund_pending" THEN 1 ELSE 0 END) AS refund_pending_count,
                SUM(CASE WHEN severity = "critical" THEN 1 ELSE 0 END) AS critical_count
             FROM system_error_diagnostics
             WHERE created_at >= :since',
            ['since' => $since]
        ) ?: [];

        $byOrigin = $db->fetchAll(
            'SELECT failure_origin, COUNT(*) AS cnt
             FROM system_error_diagnostics
             WHERE created_at >= :since
             GROUP BY failure_origin
             ORDER BY cnt DESC',
            ['since' => $since]
        );

        $byProvider = $db->fetchAll(
            'SELECT COALESCE(provider_id, "hambak_internal") AS provider_id, COUNT(*) AS cnt
             FROM system_error_diagnostics
             WHERE created_at >= :since
             GROUP BY COALESCE(provider_id, "hambak_internal")
             ORDER BY cnt DESC
             LIMIT 10',
            ['since' => $since]
        );

        return [
            'window_hours' => $hours,
            'total' => (int)($totals['total'] ?? 0),
            'failed_count' => (int)($totals['failed_count'] ?? 0),
            'uncertain_count' => (int)($totals['uncertain_count'] ?? 0),
            'refunded_count' => (int)($totals['refunded_count'] ?? 0),
            'refund_pending_count' => (int)($totals['refund_pending_count'] ?? 0),
            'critical_count' => (int)($totals['critical_count'] ?? 0),
            'by_origin' => $byOrigin,
            'by_provider' => $byProvider,
        ];
    }
}
