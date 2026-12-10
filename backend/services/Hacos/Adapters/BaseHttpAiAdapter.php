<?php
/**
 * @file BaseHttpAiAdapter.php
 * Shared HTTPS transport, SSRF enforcement, Retry-After parsing, and safe response normalization.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

use HambakTech\Services\Hacos\HacosAiProviderService;

abstract class BaseHttpAiAdapter implements AiProviderAdapterInterface
{
    /**
     * Execute an SSRF-checked, TLS-verified HTTP request (or call injected mock transport).
     *
     * @param array<int, string> $headers
     * @param callable|null $httpTransport
     * @return array{ok: bool, http_status: int, headers: array<string, string>, body: string, errno: int, error: string, latency_ms: int}
     */
    protected function sendHttp(
        string $method,
        string $url,
        array $headers,
        ?string $body,
        int $timeoutSec,
        ?callable $httpTransport = null
    ): array {
        if ($httpTransport !== null) {
            $start = microtime(true);
            $res = $httpTransport($method, $url, $headers, $body, $timeoutSec);
            $latency = isset($res['latency_ms']) ? (int)$res['latency_ms'] : (int)round((microtime(true) - $start) * 1000);
            return [
                'ok' => (bool)($res['ok'] ?? ((int)($res['http_status'] ?? 0) >= 200 && (int)($res['http_status'] ?? 0) < 300)),
                'http_status' => (int)($res['http_status'] ?? 0),
                'headers' => is_array($res['headers'] ?? null) ? array_change_key_case($res['headers'], CASE_LOWER) : [],
                'body' => (string)($res['body'] ?? ''),
                'errno' => (int)($res['errno'] ?? 0),
                'error' => (string)($res['error'] ?? ''),
                'latency_ms' => max(0, $latency),
            ];
        }

        // Strict SSRF check (with DNS resolution) on every live outbound call without aborting failover chain
        try {
            HacosAiProviderService::validateSafeProviderUrl($url, true);
        } catch (\InvalidArgumentException $e) {
            return [
                'ok' => false,
                'http_status' => 422,
                'headers' => [],
                'body' => '',
                'errno' => -1,
                'error' => $e->getMessage(),
                'ssrf_blocked' => true,
                'latency_ms' => 0,
            ];
        }

        $timeout = max(5, min(120, $timeoutSec));
        $respHeaders = [];
        $ch = curl_init($url);
        $opts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CUSTOMREQUEST => strtoupper($method),
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => min(5, $timeout),
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HEADERFUNCTION => static function ($curl, $headerLine) use (&$respHeaders) {
                $len = strlen($headerLine);
                $parts = explode(':', $headerLine, 2);
                if (count($parts) === 2) {
                    $respHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                }
                return $len;
            },
        ];
        if ($body !== null) {
            $opts[CURLOPT_POSTFIELDS] = $body;
        }
        if (strtoupper($method) === 'HEAD') {
            $opts[CURLOPT_NOBODY] = true;
        }
        curl_setopt_array($ch, $opts);

        $start = microtime(true);
        $rawBody = curl_exec($ch);
        $latencyMs = (int)round((microtime(true) - $start) * 1000);
        $errno = curl_errno($ch);
        $errStr = curl_error($ch);
        $httpStatus = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        return [
            'ok' => ($errno === 0 && $httpStatus >= 200 && $httpStatus < 300),
            'http_status' => $httpStatus,
            'headers' => $respHeaders,
            'body' => is_string($rawBody) ? $rawBody : '',
            'errno' => $errno,
            'error' => $this->sanitizeTransportMessage($errStr),
            'ssrf_blocked' => false,
            'latency_ms' => max(0, $latencyMs),
        ];
    }

    protected function extractRetryAfterSeconds(array $headers, ?int $bodyRetryAfter = null): int
    {
        if ($bodyRetryAfter !== null && $bodyRetryAfter > 0) {
            return min(30, $bodyRetryAfter);
        }
        $hdr = $headers['retry-after'] ?? null;
        if ($hdr !== null && is_numeric($hdr)) {
            return max(1, min(30, (int)ceil((float)$hdr)));
        }
        return 0;
    }

    protected function sanitizeTransportMessage(string $message): string
    {
        $clean = preg_replace('/([?&](?:key|api_?key|token|secret)=)[^&\s]+/i', '$1[REDACTED]', $message);
        $clean = preg_replace('/(Bearer\s+)[A-Za-z0-9._-]+/i', '$1[REDACTED]', (string)$clean);
        return (string)$clean;
    }

    protected function isTransientHttpStatus(int $httpStatus, int $errno): bool
    {
        if ($errno === -1) {
            return false;
        }
        if ($errno !== 0) {
            return true;
        }
        return in_array($httpStatus, [408, 429, 500, 502, 503, 504], true);
    }

    protected function normalizeFailure(
        string $vendorType,
        string $category,
        string $errorCode,
        string $message,
        int $httpStatus = 0,
        int $latencyMs = 0,
        bool $retryable = false,
        int $retryAfterSec = 0,
        ?string $taskUuid = null
    ): array {
        return [
            'ok' => false,
            'vendor_type' => $vendorType,
            'category' => $category,
            'status' => 'failed',
            'task_uuid' => $taskUuid,
            'output_text' => '',
            'tool_calls' => [],
            'media' => [],
            'input_tokens' => 0,
            'output_tokens' => 0,
            'media_units' => 0,
            'actual_cost_usd' => null,
            'cost_basis' => 'estimated',
            'latency_ms' => $latencyMs,
            'http_status' => $httpStatus,
            'finish_reason' => 'error',
            'error_code' => $errorCode,
            'message' => mb_substr($message, 0, 250),
            'retryable' => $retryable,
            'retry_after_sec' => $retryAfterSec,
        ];
    }

    protected function generateUuidV4(): string
    {
        $data = random_bytes(16);
        $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
        $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
    }

    /**
     * Build safe auth headers according to provider auth_mode without ever logging secrets.
     *
     * @return array<int, string>
     */
    protected function buildAuthHeaders(array $provider, ?string $apiKey, string $defaultHeader = 'Authorization'): array
    {
        $headers = [
            'Accept: application/json',
            'Content-Type: application/json',
        ];
        if ($apiKey === null || $apiKey === '') {
            return $headers;
        }
        $mode = strtolower((string)($provider['auth_mode'] ?? 'bearer'));
        $headerName = trim((string)($provider['auth_header_name'] ?? '')) ?: $defaultHeader;
        if ($mode === 'bearer') {
            $headers[] = 'Authorization: Bearer ' . $apiKey;
        } elseif ($mode === 'header_key') {
            $headers[] = $headerName . ': ' . $apiKey;
        }
        return $headers;
    }

    protected function appendQueryApiKeyIfNeeded(string $url, array $provider, ?string $apiKey): string
    {
        $mode = strtolower((string)($provider['auth_mode'] ?? 'bearer'));
        if ($mode === 'query_key' && $apiKey !== null && $apiKey !== '') {
            $sep = str_contains($url, '?') ? '&' : '?';
            $param = trim((string)($provider['auth_header_name'] ?? '')) ?: 'key';
            return $url . $sep . rawurlencode($param) . '=' . rawurlencode($apiKey);
        }
        return $url;
    }
}
