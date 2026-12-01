<?php
/**
 * @file AdminAuditService.php
 * Phase 7E — Centralized Append-Only Administrative & Security Audit Logger
 *
 * Guarantees:
 * - Append-only INSERT semantics against audit_logs (never exposes UPDATE/DELETE).
 * - Captures actor_user_id, actor_email, actor_role, action, entity_type, entity_id,
 *   outcome, request_reference, safe IP/User-Agent, and redacted details/before-after diffs.
 * - Strictly strips secrets, passwords, PINs, API/webhook credentials, tokens, headers,
 *   full identity numbers (NIN/BVN/vNIN), and binary/document payloads before storage.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use Throwable;

class AdminAuditService
{
    private const SECRET_KEY_EXACT = [
        'password', 'password_hash', 'current_password', 'new_password', 'confirm_password',
        'pin', 'pin_hash', 'current_pin', 'new_pin', 'transaction_pin',
        'secret', 'secret_key', 'api_key', 'apikey', 'x_api_key', 'x-api-key',
        'public_key', 'private_key', 'webhook_secret', 'webhook_hash', 'flw_secret_hash',
        'encryption_key', 'jwt_secret', 'app_salt', 'smtp_pass', 'smtp_password',
        'authorization', 'bearer', 'token', 'access_token', 'refresh_token',
        'auth_token', 'session_token', 'cookie', 'headers', 'http_headers',
        'cvv', 'cvc', 'card_number', 'pan', 'bank_credentials',
    ];

    private const IDENTITY_KEYS = [
        'nin', 'bvn', 'vnin', 'nin_number', 'bvn_number', 'tracking_id', 'trackingid',
        'user_nin', 'user_bvn', 'applicant_nin', 'applicant_bvn',
    ];

    private const BINARY_KEYS = [
        'pdf_base64', 'report_pdf_base64', 'premium_slip_base64', 'certificate_base64',
        'publication_base64', 'slip_pdf_base64', 'document_base64', 'result_pdf_base64',
        'nin_slip_base64', 'bvn_slip_base64', 'photo', 'image', 'base64image',
        'passport', 'signature', 'raw_pdf', 'file_bytes', 'file_content', 'binary',
    ];

    private static ?bool $hasStructuredColumns = null;

    /**
     * Recursively redact secrets, tokens, PINs, full identity numbers, and binary blobs.
     */
    public static function redactDetails(mixed $data, int $depth = 0): mixed
    {
        if ($depth > 6) {
            return '[TRUNCATED_DEPTH]';
        }
        if ($data === null || is_bool($data) || is_int($data) || is_float($data)) {
            return $data;
        }
        if (is_string($data)) {
            return self::sanitizeStringValue($data);
        }
        if (!is_array($data)) {
            return '[UNSUPPORTED_TYPE]';
        }

        $clean = [];
        foreach ($data as $k => $v) {
            $keyNorm = is_string($k) ? strtolower(trim($k)) : '';
            if ($keyNorm !== '' && self::isSecretKey($keyNorm)) {
                $clean[$k] = '[REDACTED]';
                continue;
            }
            if ($keyNorm !== '' && in_array($keyNorm, self::IDENTITY_KEYS, true) && is_scalar($v)) {
                $rawId = trim((string)$v);
                $clean[$k] = $rawId !== '' ? Security::maskId($rawId) : '';
                continue;
            }
            if ($keyNorm !== '' && self::isBinaryKey($keyNorm) && is_string($v)) {
                $len = strlen($v);
                $clean[$k] = $len > 0 ? '[BINARY_OMITTED len=' . $len . ']' : '';
                continue;
            }
            $clean[$k] = self::redactDetails($v, $depth + 1);
        }
        return $clean;
    }

    /**
     * Compute redacted before/after snapshot diff for audited mutations.
     *
     * @return array{previous_value: array<string, mixed>, new_value: array<string, mixed>, changed_fields: array<int, string>}
     */
    public static function buildDiff(array $previous, array $new, array $onlyKeys = []): array
    {
        $keys = !empty($onlyKeys)
            ? $onlyKeys
            : array_values(array_unique(array_merge(array_keys($previous), array_keys($new))));

        $prevSnap = [];
        $newSnap = [];
        $changed = [];

        foreach ($keys as $key) {
            $pVal = $previous[$key] ?? null;
            $nVal = $new[$key] ?? null;
            $pRedacted = self::redactDetails($pVal);
            $nRedacted = self::redactDetails($nVal);
            if ($pRedacted !== $nRedacted) {
                $changed[] = (string)$key;
            }
            $prevSnap[$key] = $pRedacted;
            $newSnap[$key] = $nRedacted;
        }

        return [
            'previous_value' => $prevSnap,
            'new_value' => $newSnap,
            'changed_fields' => $changed,
        ];
    }

    /**
     * Resolve or generate a safe correlation/request reference.
     */
    public static function resolveRequestReference(?Request $request = null, ?string $explicitRef = null): string
    {
        $candidate = trim((string)($explicitRef ?? ($request ? ($request->header('x-request-id') ?? $request->header('x-correlation-id') ?? '') : '')));
        if ($candidate !== '' && preg_match('/^[A-Za-z0-9._:-]{4,100}$/', $candidate)) {
            return $candidate;
        }
        return 'REQ_' . strtoupper(bin2hex(random_bytes(8)));
    }

    /**
     * Append a structured audit event to audit_logs.
     */
    public static function record(
        Database $db,
        ?array $actor,
        string $action,
        string $entityType = 'system',
        ?string $entityId = null,
        array $details = [],
        string $outcome = 'success',
        ?Request $request = null,
        ?string $requestReference = null
    ): void {
        try {
            $cleanAction = substr(strtoupper(trim($action)), 0, 100) ?: 'UNKNOWN_EVENT';
            $cleanEntityType = substr(strtolower(trim($entityType)), 0, 64) ?: 'system';
            $cleanEntityId = $entityId !== null && trim($entityId) !== '' ? substr(trim($entityId), 0, 128) : null;
            $cleanOutcome = substr(strtolower(trim($outcome)), 0, 32) ?: 'success';
            $actorRole = $actor ? substr(strtolower(trim((string)($actor['role'] ?? 'user'))), 0, 32) : 'system';
            $actorId = $actor && !empty($actor['id']) ? substr((string)$actor['id'], 0, 36) : null;
            $actorEmail = $actor && !empty($actor['email']) ? substr((string)$actor['email'], 0, 191) : null;
            $reqRef = self::resolveRequestReference($request, $requestReference);

            $redactedDetails = self::redactDetails($details);
            if (!is_array($redactedDetails)) {
                $redactedDetails = ['summary' => $redactedDetails];
            }

            $enrichedDetails = array_merge($redactedDetails, [
                'actor_role' => $actorRole,
                'entity_type' => $cleanEntityType,
                'entity_id' => $cleanEntityId,
                'outcome' => $cleanOutcome,
                'request_reference' => $reqRef,
                'recorded_at' => date('c'),
            ]);

            $ip = $request ? $request->getIp() : Security::resolveClientIp();
            $ua = $request ? $request->getUserAgent() : (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
            $id = Security::generateUuid();
            $jsonDetails = json_encode($enrichedDetails, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}';

            if (self::supportsStructuredColumns($db)) {
                $db->execute(
                    'INSERT INTO audit_logs
                     (id, user_id, user_email, actor_role, action, entity_type, entity_id, outcome, request_reference, details, ip_address, user_agent, created_at)
                     VALUES (:id, :uid, :email, :role, :act, :etype, :eid, :outc, :rref, :det, :ip, :ua, NOW())',
                    [
                        'id' => $id,
                        'uid' => $actorId,
                        'email' => $actorEmail,
                        'role' => $actorRole,
                        'act' => $cleanAction,
                        'etype' => $cleanEntityType,
                        'eid' => $cleanEntityId,
                        'outc' => $cleanOutcome,
                        'rref' => $reqRef,
                        'det' => $jsonDetails,
                        'ip' => substr((string)$ip, 0, 50),
                        'ua' => substr((string)$ua, 0, 255),
                    ]
                );
                return;
            }

            $db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, user_agent, created_at)
                 VALUES (:id, :uid, :email, :act, :det, :ip, :ua, NOW())',
                [
                    'id' => $id,
                    'uid' => $actorId,
                    'email' => $actorEmail,
                    'act' => $cleanAction,
                    'det' => $jsonDetails,
                    'ip' => substr((string)$ip, 0, 50),
                    'ua' => substr((string)$ua, 0, 255),
                ]
            );
        } catch (Throwable $e) {
            Security::logPrivateError('AdminAuditServiceRecord', $e, [
                'action' => $action,
                'entity_type' => $entityType,
                'entity_id' => $entityId,
            ]);
        }
    }

    /**
     * Convenience wrapper for system/webhook security alerts (no user session).
     */
    public static function recordSecurityEvent(
        Database $db,
        string $action,
        string $entityType,
        ?string $entityId,
        array $details = [],
        string $outcome = 'rejected',
        ?Request $request = null,
        ?array $actor = null
    ): void {
        self::record($db, $actor, $action, $entityType, $entityId, $details, $outcome, $request);
    }

    /**
     * Reset cached schema check (useful in SchemaSync or tests).
     */
    public static function resetSchemaCache(): void
    {
        self::$hasStructuredColumns = null;
    }

    private static function supportsStructuredColumns(Database $db): bool
    {
        if (self::$hasStructuredColumns !== null) {
            return self::$hasStructuredColumns;
        }
        try {
            $col = $db->fetchOne('SHOW COLUMNS FROM audit_logs LIKE "actor_role"');
            self::$hasStructuredColumns = (bool)$col;
        } catch (Throwable) {
            self::$hasStructuredColumns = false;
        }
        return self::$hasStructuredColumns;
    }

    private static function isSecretKey(string $key): bool
    {
        if (in_array($key, self::SECRET_KEY_EXACT, true)) {
            return true;
        }
        return str_contains($key, 'password')
            || str_contains($key, 'passwd')
            || str_contains($key, 'secret')
            || str_contains($key, 'api_key')
            || str_contains($key, 'apikey')
            || str_contains($key, 'private_key')
            || str_contains($key, 'authorization')
            || str_contains($key, 'pin_hash')
            || str_ends_with($key, '_pin')
            || str_ends_with($key, '_token');
    }

    private static function isBinaryKey(string $key): bool
    {
        if (in_array($key, self::BINARY_KEYS, true)) {
            return true;
        }
        return str_ends_with($key, '_base64') || str_ends_with($key, '_bytes');
    }

    private static function sanitizeStringValue(string $val): string
    {
        $trimmed = trim($val);
        if ($trimmed === '') {
            return '';
        }
        if (preg_match('/<\s*(script|iframe|object|embed|\?php)/i', $trimmed)) {
            $trimmed = strip_tags($trimmed);
        }
        $trimmed = preg_replace('/\b(Bearer|Basic)\s+[A-Za-z0-9._\-\/=:+]{8,}/i', '$1 [REDACTED]', $trimmed) ?? $trimmed;
        if (str_starts_with($trimmed, 'data:') || (strlen($trimmed) > 256 && preg_match('/^[A-Za-z0-9+\/\r\n=_-]{256,}$/', $trimmed))) {
            return '[BINARY_OMITTED len=' . strlen($trimmed) . ']';
        }
        if (strlen($trimmed) > 1500) {
            return substr($trimmed, 0, 1480) . '...[TRUNCATED]';
        }
        return $trimmed;
    }
}
