<?php
/**
 * @file AbstractOutboundAdapter.php
 * HACOS Phase P — Base HTTP & Credential-Scrubbed Reusable Outbound Adapter.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Outbound;

use HambakTech\Services\Hacos\HacosAiProviderService;

abstract class AbstractOutboundAdapter implements OutboundProviderAdapterInterface
{
    public function validateRequest(array $provider, string $operation, array $requestPayload): array
    {
        $supportedOps = is_array($provider['supported_operations'] ?? null)
            ? $provider['supported_operations']
            : (json_decode((string)($provider['supported_operations_json'] ?? '[]'), true) ?: []);

        if (!empty($supportedOps) && !in_array($operation, $supportedOps, true)) {
            return [
                'valid' => false,
                'error' => "Operation '{$operation}' is not enabled in provider '{$provider['provider_key']}' capability catalog.",
            ];
        }

        $limits = is_array($provider['operational_limits'] ?? null)
            ? $provider['operational_limits']
            : (json_decode((string)($provider['operational_limits_json'] ?? '{}'), true) ?: []);

        if (isset($limits['max_single_amount_ngn'], $requestPayload['amount_ngn'])) {
            $maxAmt = (float)$limits['max_single_amount_ngn'];
            if ($maxAmt > 0 && (float)$requestPayload['amount_ngn'] > $maxAmt) {
                return [
                    'valid' => false,
                    'error' => "Requested amount NGN {$requestPayload['amount_ngn']} exceeds provider operational ceiling (NGN {$maxAmt}).",
                ];
            }
        }

        return ['valid' => true, 'error' => null];
    }

    /**
     * Normalize HTTP status or transport errors into deterministic Phase P error codes.
     */
    protected function normalizeErrorCode(?int $httpStatus, string $message = ''): string
    {
        if ($httpStatus === null || $httpStatus === 0) {
            return str_contains(strtolower($message), 'timed out') ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NETWORK_ERROR';
        }
        if ($httpStatus === 401 || $httpStatus === 403) {
            return 'PROVIDER_AUTH_FAILED';
        }
        if ($httpStatus === 404) {
            return 'RESOURCE_NOT_FOUND';
        }
        if ($httpStatus === 422 || $httpStatus === 400) {
            return 'PROVIDER_VALIDATION_ERROR';
        }
        if ($httpStatus === 429) {
            return 'PROVIDER_RATE_LIMITED';
        }
        if ($httpStatus >= 500) {
            return 'UPSTREAM_SERVER_ERROR';
        }
        return 'PROVIDER_REQUEST_FAILED';
    }

    protected function isRetryableError(?int $httpStatus, ?string $errorCode): bool
    {
        if (in_array($errorCode, ['UPSTREAM_TIMEOUT', 'UPSTREAM_NETWORK_ERROR', 'PROVIDER_RATE_LIMITED', 'UPSTREAM_SERVER_ERROR'], true)) {
            return true;
        }
        return $httpStatus !== null && ($httpStatus === 429 || $httpStatus >= 500 || $httpStatus === 0);
    }

    /**
     * Execute authenticated outbound HTTPS request with strict SSRF check & zero secret leakage.
     *
     * @param array<string, mixed> $provider
     * @param array<string, string> $credentials
     * @param array<string, mixed>|null $payload
     * @return array{ok: bool, http_status: int|null, latency_ms: int, body: mixed, raw_message: string}
     */
    protected function sendHttpRequest(array $provider, array $credentials, string $method, string $path, ?array $payload = null): array
    {
        $baseUrl = rtrim((string)($provider['base_url'] ?? ''), '/');
        HacosAiProviderService::assertSafeProviderUrl($baseUrl);

        $targetUrl = $baseUrl . (str_starts_with($path, '/') ? $path : '/' . $path);
        $authMethod = strtolower((string)($provider['auth_method'] ?? 'bearer'));
        $headerName = trim((string)($provider['auth_header_name'] ?? 'Authorization')) ?: 'Authorization';
        $secret = trim((string)($credentials['secret_key'] ?? $credentials['api_key'] ?? ''));
        $timeoutSec = max(5, min(60, (int)ceil(((int)($provider['timeout_ms'] ?? 30000)) / 1000)));

        $headers = ['Accept: application/json', 'Content-Type: application/json'];
        if ($secret !== '' && $authMethod === 'bearer') {
            $headers[] = 'Authorization: Bearer ' . $secret;
        } elseif ($secret !== '' && $authMethod === 'header_key') {
            $headers[] = $headerName . ': ' . $secret;
        } elseif ($secret !== '' && $authMethod === 'basic') {
            $pub = trim((string)($credentials['public_key'] ?? ''));
            $headers[] = 'Authorization: Basic ' . base64_encode($pub . ':' . $secret);
        } elseif ($secret !== '' && $authMethod === 'query_key') {
            $sep = str_contains($targetUrl, '?') ? '&' : '?';
            $targetUrl .= $sep . urlencode($headerName) . '=' . urlencode($secret);
        }

        $start = microtime(true);
        $ch = curl_init($targetUrl);
        $opts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeoutSec,
            CURLOPT_CONNECTTIMEOUT => min(10, $timeoutSec),
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_USERAGENT => 'HambakTech-HACOS-Outbound/1.0',
        ];
        if (strtoupper($method) === 'POST') {
            $opts[CURLOPT_POST] = true;
            $opts[CURLOPT_POSTFIELDS] = json_encode($payload ?? []);
        } elseif (strtoupper($method) !== 'GET') {
            $opts[CURLOPT_CUSTOMREQUEST] = strtoupper($method);
            if ($payload !== null) {
                $opts[CURLOPT_POSTFIELDS] = json_encode($payload);
            }
        }
        curl_setopt_array($ch, $opts);
        $raw = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        $latencyMs = max(1, (int)round((microtime(true) - $start) * 1000));

        if ($raw === false) {
            return [
                'ok' => false,
                'http_status' => 0,
                'latency_ms' => $latencyMs,
                'body' => null,
                'raw_message' => $err ?: 'Transport connection failed.',
            ];
        }

        $decoded = json_decode((string)$raw, true);
        return [
            'ok' => $httpCode >= 200 && $httpCode < 300,
            'http_status' => $httpCode,
            'latency_ms' => $latencyMs,
            'body' => is_array($decoded) ? $decoded : null,
            'raw_message' => $httpCode >= 200 && $httpCode < 300 ? 'OK' : ('HTTP ' . $httpCode),
        ];
    }
}
