<?php
/**
 * @file ProviderResponseSanitizer.php
 * Redacts sensitive secrets, authorization headers, payment credentials, full identity numbers,
 * oversized base64/binary payloads, and executable content from stored provider responses,
 * while preserving bounded append-only event history across initial submit, polling, and webhooks.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Security;

class ProviderResponseSanitizer
{
    private const SECRET_KEYS = [
        'api_key', 'apikey', 'x_api_key', 'secret', 'secret_key', 'public_key', 'private_key',
        'authorization', 'auth', 'bearer', 'token', 'access_token', 'refresh_token', 'auth_token',
        'secret_token', 'client_secret', 'webhook_hash', 'encryption_key',
        'x-api-key', 'password', 'passwd', 'pin', 'cvv', 'cvc', 'card_number',
        'pan', 'bank_credentials', 'headers', 'http_headers', 'webhook_secret',
    ];

    private const IDENTITY_KEYS = [
        'nin', 'bvn', 'vnin', 'nin_number', 'bvn_number', 'tracking_id', 'trackingid',
        'user_nin', 'user_bvn', 'applicant_nin', 'applicant_bvn',
    ];

    private const BINARY_OR_DOCUMENT_KEYS = [
        'pdf_base64', 'report_pdf_base64', 'premium_slip_base64', 'certificate_base64',
        'publication_base64', 'slip_pdf_base64', 'document_base64', 'result_pdf_base64',
        'nin_slip_base64', 'bvn_slip_base64', 'photo', 'image', 'base64image',
        'passport', 'signature', 'raw_pdf', 'file_bytes', 'file_content', 'binary',
    ];

    /**
     * Sanitize and redact a provider payload safely for storage in provider_response / metadata.
     */
    public static function sanitizePayload(mixed $payload, int $depth = 0): mixed
    {
        if ($depth > 6) {
            return '[TRUNCATED_DEPTH]';
        }
        if ($payload === null || is_bool($payload) || is_int($payload) || is_float($payload)) {
            return $payload;
        }
        if (is_string($payload)) {
            return self::sanitizeScalarString($payload);
        }
        if (!is_array($payload)) {
            return '[UNSUPPORTED_TYPE]';
        }

        $out = [];
        foreach ($payload as $k => $v) {
            $keyStr = is_string($k) ? strtolower(trim($k)) : '';

            if ($keyStr !== '' && self::isSecretKey($keyStr)) {
                $out[$k] = '[REDACTED]';
                continue;
            }
            if ($keyStr !== '' && in_array($keyStr, self::IDENTITY_KEYS, true) && is_scalar($v)) {
                $strVal = trim((string)$v);
                $out[$k] = $strVal !== '' ? Security::maskId($strVal) : '';
                continue;
            }
            if ($keyStr !== '' && self::isBinaryKey($keyStr) && is_string($v)) {
                $out[$k] = self::summarizeBinary($v);
                continue;
            }

            $out[$k] = self::sanitizePayload($v, $depth + 1);
        }
        return $out;
    }

    /**
     * Append a new provider event (initial_submit, status_poll, webhook, requery) onto existing
     * provider_response JSON without erasing earlier provider history.
     */
    public static function appendEventHistory(
        ?string $existingJson,
        string $eventType,
        mixed $rawPayload,
        ?string $providerStatus = null,
        int $maxEvents = 20
    ): string {
        $existing = null;
        if ($existingJson !== null && trim($existingJson) !== '') {
            $decoded = json_decode($existingJson, true);
            if (is_array($decoded)) {
                $existing = $decoded;
            }
        }

        $events = [];
        if (is_array($existing)) {
            if (isset($existing['events']) && is_array($existing['events'])) {
                $events = $existing['events'];
            } elseif (!empty($existing)) {
                $events[] = [
                    'event_type' => 'initial_or_prior',
                    'recorded_at' => (string)($existing['recorded_at'] ?? $existing['updated_at'] ?? date('c')),
                    'provider_status' => isset($existing['provider_status']) ? (string)$existing['provider_status'] : (isset($existing['status']) ? (string)$existing['status'] : null),
                    'payload' => self::sanitizePayload($existing),
                ];
            }
        }

        $sanitizedNew = self::sanitizePayload($rawPayload);
        $resolvedProviderStatus = $providerStatus;
        if ($resolvedProviderStatus === null && is_array($sanitizedNew)) {
            $resolvedProviderStatus = (string)($sanitizedNew['provider_status'] ?? $sanitizedNew['status'] ?? $sanitizedNew['data']['status'] ?? '');
            if ($resolvedProviderStatus === '') {
                $resolvedProviderStatus = null;
            }
        }

        $events[] = [
            'event_type' => $eventType,
            'recorded_at' => date('c'),
            'provider_status' => $resolvedProviderStatus,
            'payload' => $sanitizedNew,
        ];

        // Keep initial event + most recent ($maxEvents - 1) events to bound JSON size safely
        if (count($events) > $maxEvents) {
            $first = $events[0];
            $tail = array_slice($events, -($maxEvents - 1));
            $events = array_merge([$first], $tail);
        }

        $envelope = [
            'provider_status' => $resolvedProviderStatus ?? ($existing['provider_status'] ?? null),
            'updated_at' => date('c'),
            'latest_event' => $eventType,
            'latest' => $sanitizedNew,
            'events' => $events,
        ];

        return json_encode(
            $envelope,
            JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
        ) ?: '{}';
    }

    private static function isSecretKey(string $key): bool
    {
        if (in_array($key, self::SECRET_KEYS, true)) {
            return true;
        }
        return str_contains($key, 'secret')
            || str_contains($key, 'password')
            || str_contains($key, 'api_key')
            || str_contains($key, 'authorization')
            || str_ends_with($key, '_token');
    }

    private static function isBinaryKey(string $key): bool
    {
        if (in_array($key, self::BINARY_OR_DOCUMENT_KEYS, true)) {
            return true;
        }
        return str_ends_with($key, '_base64') || str_ends_with($key, '_bytes');
    }

    private static function sanitizeScalarString(string $val): string
    {
        $trimmed = trim($val);
        if ($trimmed === '') {
            return '';
        }
        // Strip executable tags / scripts / PHP tags
        if (preg_match('/<\s*(script|iframe|object|embed|\?php)/i', $trimmed)) {
            $trimmed = strip_tags($trimmed);
        }
        // Redact Bearer / Basic tokens inline
        $trimmed = preg_replace('/\b(Bearer|Basic)\s+[A-Za-z0-9._\-\/=:+]{8,}/i', '$1 [REDACTED]', $trimmed) ?? $trimmed;

        // Collapse oversized base64 or data URIs
        if (str_starts_with($trimmed, 'data:') || (strlen($trimmed) > 200 && preg_match('/^[A-Za-z0-9+\/\r\n=_-]{200,}$/', $trimmed))) {
            return self::summarizeBinary($trimmed);
        }
        if (strlen($trimmed) > 2000) {
            return substr($trimmed, 0, 1980) . '...[TRUNCATED]';
        }
        return $trimmed;
    }

    private static function summarizeBinary(string $raw): string
    {
        $len = strlen($raw);
        if ($len === 0) {
            return '';
        }
        $hash = substr(hash('sha256', $raw), 0, 12);
        return "[BINARY_OMITTED len={$len} sha256={$hash}]";
    }
}
