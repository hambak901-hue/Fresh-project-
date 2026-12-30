<?php
/**
 * @file TheGreenDomeAdapter.php
 * Official TheGreenDome Identity & NIMC Services Adapter (HambakTech\Adapters\Verification)
 * Base Gateway: https://thegreendome.com.ng/api
 */

declare(strict_types=1);

namespace HambakTech\Adapters\Verification;

use HambakTech\Core\Database;
use HambakTech\Core\Security;
use HambakTech\Services\IdentityNormalizationService;
use Throwable;

class TheGreenDomeAdapter implements VerificationAdapterInterface
{
    private string $baseUrl;
    private string $apiKey;
    private int $timeout;
    private Database $db;

    public const SERVICE_COSTS = [
        '/bvn/' => 55.00,
        '/bvnfull/' => 65.00,
        '/nin/' => 90.00,
        '/phone/' => 90.00,
        '/demographic/' => 90.00,
        '/ipe/' => 295.00,
        '/ipe/ipe-webhook.php' => 0.00,
        '/validation/' => 350.00,
        '/validation/check.php' => 0.00,
        '/personalization/' => 140.00,
        '/expresspersonalization/' => 295.00,
        '/personalization/personalization_check.php' => 0.00,
    ];

    public function __construct(?string $baseUrl = null, ?string $apiKey = null, int $timeout = 30)
    {
        $this->db = Database::getInstance();
        $configFile = __DIR__ . '/../../config/config.php';
        $config = file_exists($configFile) ? require $configFile : [];
        $cfg = $config['providers']['thegreendome'] ?? [];

        $dbRow = null;
        try {
            $dbRow = $this->db->fetchOne('SELECT base_url, api_key, timeout_seconds FROM providers WHERE id = "thegreendome" LIMIT 1');
        } catch (Throwable) {
        }

        $envUrl = getenv('THEGREENDOME_BASE_URL') ?: '';
        $envKey = getenv('THEGREENDOME_API_KEY') ?: '';
        $rawDbUrl = !empty($dbRow['base_url']) ? trim((string)$dbRow['base_url']) : '';
        $dbUrl = ($rawDbUrl !== '' && !str_contains(strtolower($rawDbUrl), 'example.com')) ? $rawDbUrl : '';
        $dbKey = !empty($dbRow['api_key']) ? trim((string)$dbRow['api_key']) : '';

        $resolvedUrl = trim((string)($baseUrl ?: ($dbUrl ?: ($envUrl ?: ($cfg['base_url'] ?? 'https://thegreendome.com.ng/api')))));
        $cleanUrl = rtrim($resolvedUrl, '/');
        if ($cleanUrl !== '' && !str_ends_with(strtolower($cleanUrl), '/api')) {
            $cleanUrl .= '/api';
        }

        $this->baseUrl = $cleanUrl ?: 'https://thegreendome.com.ng/api';
        $this->apiKey = trim((string)($apiKey ?: ($dbKey ?: ($envKey ?: ($cfg['api_key'] ?? '')))));
        $this->timeout = $timeout > 0 ? $timeout : (int)($dbRow['timeout_seconds'] ?? ($cfg['timeout'] ?? 30));
        if ($this->timeout <= 0) {
            $this->timeout = 30;
        }
    }

    public function getName(): string
    {
        return 'thegreendome';
    }

    public function hasCredentials(): bool
    {
        $k = trim($this->apiKey);
        if (strlen($k) < 12) {
            return false;
        }
        $lower = strtolower($k);
        foreach (['your_', 'placeholder', 'example', 'changeme', 'dummy', 'replace_', 'xxxx'] as $bad) {
            if (str_contains($lower, $bad)) {
                return false;
            }
        }
        return true;
    }

    public function getAuthHeaders(): array
    {
        return !$this->hasCredentials() ? [] : [
            'Authorization: Bearer ' . $this->apiKey,
            'Accept: application/json',
        ];
    }

    public static function getAllAdditionalMappingSpecs(): array
    {
        return [
            'ipe_clearance' => [
                'endpoint' => '/ipe/',
                'status_endpoint' => '/ipe/ipe-webhook.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'wholesale_cost' => 295.00,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                    'ticket_id' => 'tracking_id',
                ],
                'files' => [],
            ],
            'validation' => [
                'endpoint' => '/validation/',
                'status_endpoint' => '/validation/check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'wholesale_cost' => 350.00,
                'fields' => [
                    'nin' => 'nin',
                ],
                'files' => [],
            ],
            'nin_validation' => [
                'endpoint' => '/validation/',
                'status_endpoint' => '/validation/check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'wholesale_cost' => 350.00,
                'fields' => [
                    'nin' => 'nin',
                ],
                'files' => [],
            ],
            'personalization' => [
                'endpoint' => '/personalization/',
                'status_endpoint' => '/personalization/personalization_check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'wholesale_cost' => 140.00,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                ],
                'files' => [],
            ],
            'nin_personalization' => [
                'endpoint' => '/personalization/',
                'status_endpoint' => '/personalization/personalization_check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'wholesale_cost' => 140.00,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                ],
                'files' => [],
            ],
            'personalization_2' => [
                'endpoint' => '/personalization/',
                'status_endpoint' => '/personalization/personalization_check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'wholesale_cost' => 140.00,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                ],
                'files' => [],
            ],
            'nin_personalization_2' => [
                'endpoint' => '/personalization/',
                'status_endpoint' => '/personalization/personalization_check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'wholesale_cost' => 140.00,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                ],
                'files' => [],
            ],
            'express_personalization' => [
                'endpoint' => '/expresspersonalization/',
                'status_endpoint' => '/personalization/personalization_check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'wholesale_cost' => 295.00,
                'documented' => true,
                'unconfirmed' => false,
                'price_verification_status' => 'live_api_verified',
                'fields' => [
                    'tracking_id' => 'tracking_id',
                ],
                'files' => [],
            ],
            'nin_express_personalization' => [
                'endpoint' => '/expresspersonalization/',
                'status_endpoint' => '/personalization/personalization_check.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'wholesale_cost' => 295.00,
                'documented' => true,
                'unconfirmed' => false,
                'price_verification_status' => 'live_api_verified',
                'fields' => [
                    'tracking_id' => 'tracking_id',
                ],
                'files' => [],
            ],
        ];
    }

    public static function getAdditionalMappingSpec(string $serviceKey): ?array
    {
        $specs = self::getAllAdditionalMappingSpecs();
        return $specs[strtolower(trim($serviceKey))] ?? null;
    }

    /**
     * Complete live-verified TheGreenDome Gateway tariff schedule (NGN per request).
     * Synchronized against GET https://thegreendome.com.ng/api/services/ (2026-12-28).
     *
     * @return array<string, array{endpoint: string, wholesale_cost: float, name: string, unconfirmed?: bool, no_record_price?: float}>
     */
    public static function getCatalogTariffs(): array
    {
        return [
            'bvn_v1' => ['endpoint' => '/bvn/', 'wholesale_cost' => 55.00, 'no_record_price' => 0.00, 'name' => 'BVN Verification'],
            'bvn_full' => ['endpoint' => '/bvnfull/', 'wholesale_cost' => 65.00, 'no_record_price' => 65.00, 'name' => 'BVN Full Details'],
            'nin_v1' => ['endpoint' => '/nin/', 'wholesale_cost' => 90.00, 'no_record_price' => 90.00, 'name' => 'NIN Verification'],
            'phone_v1' => ['endpoint' => '/phone/', 'wholesale_cost' => 90.00, 'no_record_price' => 0.00, 'name' => 'Phone Verification'],
            'demo_v1' => ['endpoint' => '/demographic/', 'wholesale_cost' => 90.00, 'no_record_price' => 90.00, 'name' => 'Demographic Search'],
            'ipe_clearance' => ['endpoint' => '/ipe/', 'wholesale_cost' => 295.00, 'name' => 'IPE Clearance'],
            'validation' => ['endpoint' => '/validation/', 'wholesale_cost' => 350.00, 'name' => 'NIN Validation'],
            'nin_validation' => ['endpoint' => '/validation/', 'wholesale_cost' => 350.00, 'name' => 'NIN Validation'],
            'personalization' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization'],
            'nin_personalization' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization'],
            'personalization_2' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization 2'],
            'nin_personalization_2' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization 2'],
            'express_personalization' => ['endpoint' => '/expresspersonalization/', 'wholesale_cost' => 295.00, 'name' => 'Express Personalization'],
            'nin_express_personalization' => ['endpoint' => '/expresspersonalization/', 'wholesale_cost' => 295.00, 'name' => 'Express Personalization'],
        ];
    }

    public static function getStatusEndpointForService(?string $serviceKey): string
    {
        $sk = strtolower(trim((string)$serviceKey));
        return match ($sk) {
            'ipe_clearance', 'ipe' => '/ipe/ipe-webhook.php',
            'nin_validation', 'validation' => '/validation/check.php',
            'personalization', 'personalization_2', 'nin_personalization', 'nin_personalization_2', 'express_personalization', 'nin_express_personalization', 'expresspersonalization' => '/personalization/personalization_check.php',
            default => '',
        };
    }

    /**
     * Health ping using documented FREE endpoints:
     * 1) GET /api/user/ (primary — verifies bearer auth and live wallet balance in one call)
     * 2) POST /ipe/ipe-webhook.php & POST /validation/check.php (fallbacks)
     */
    public function ping(): array
    {
        if (!$this->hasCredentials()) {
            return [
                'provider' => 'thegreendome',
                'status' => 'unconfigured',
                'latency_ms' => 0,
                'message' => 'TheGreenDome API bearer token is not configured.',
                'timestamp' => date('c'),
            ];
        }

        // Primary free read-only health & balance probe (verified HTTP 200 live on 2026-12-28)
        $balProbe = $this->queryBalance();
        if (!empty($balProbe['success'])) {
            $bal = $balProbe['balance'];
            $cur = (string)($balProbe['currency'] ?? 'NGN');
            return [
                'provider' => 'thegreendome',
                'status' => 'operational',
                'http_code' => (int)($balProbe['code'] ?? 200),
                'latency_ms' => (int)($balProbe['latency_ms'] ?? 0),
                'balance' => $bal,
                'currency' => $cur,
                'diagnostics' => [
                    'endpoint' => '/user/',
                    'http_code' => (int)($balProbe['code'] ?? 200),
                    'latency_ms' => (int)($balProbe['latency_ms'] ?? 0),
                    'balance' => $bal,
                    'currency' => $cur,
                ],
                'message' => sprintf('TheGreenDome gateway reachable & authenticated via GET /user/ (HTTP %d, balance %s %.2f).', (int)($balProbe['code'] ?? 200), $cur, (float)$bal),
                'timestamp' => date('c'),
            ];
        }
        if (($balProbe['status'] ?? '') === 'auth_error') {
            return [
                'provider' => 'thegreendome',
                'status' => 'error',
                'http_code' => (int)($balProbe['code'] ?? 401),
                'latency_ms' => (int)($balProbe['latency_ms'] ?? 0),
                'diagnostics' => [
                    'endpoint' => '/user/',
                    'http_code' => (int)($balProbe['code'] ?? 401),
                    'latency_ms' => (int)($balProbe['latency_ms'] ?? 0),
                ],
                'message' => 'TheGreenDome authentication failed (HTTP ' . (int)($balProbe['code'] ?? 401) . '): Invalid Bearer token.',
                'timestamp' => date('c'),
            ];
        }

        $probes = [
            ['/ipe/ipe-webhook.php', ['tracking_id' => 'PING_HEALTH_CHECK']],
            ['/validation/check.php', ['nin' => '00000000000']],
        ];
        $res = null;
        $endpoint = '/ipe/ipe-webhook.php';
        foreach ($probes as [$ep, $reqBody]) {
            $endpoint = $ep;
            $attempt = $this->executeJsonPost($ep, $reqBody, 'TGD_PING_' . time(), min($this->timeout, 15), true);
            $res = $attempt;
            $code = (int)($attempt['code'] ?? 0);
            if ($code === 401 || $code === 403) {
                break;
            }
            if (empty($attempt['transport_error']) && empty($attempt['upstream_failed_text']) && empty($attempt['invalid_json']) && $code < 500) {
                break;
            }
        }

        $diagnostics = [
            'endpoint' => $endpoint,
            'http_code' => (int)($res['code'] ?? 0),
            'curl_errno' => (int)($res['curl_errno'] ?? 0),
            'failure_stage' => (string)($res['failure_stage'] ?? ''),
            'latency_ms' => (int)($res['latency_ms'] ?? 0),
        ];

        if (!empty($res['upstream_failed_text'])) {
            return [
                'provider' => 'thegreendome',
                'status' => 'error',
                'upstream_unavailable' => true,
                'http_code' => $res['code'],
                'latency_ms' => $res['latency_ms'],
                'diagnostics' => $diagnostics,
                'message' => $res['error_message'] . ' — upstream thegreendome.com.ng PHP/database layer returned an HTTP ' . (int)$res['code'] . ' failure; automatic failover to 2SureVerify protects customer traffic when configured.',
                'timestamp' => date('c'),
            ];
        }

        if (!empty($res['transport_error']) || !empty($res['invalid_json'])) {
            return [
                'provider' => 'thegreendome',
                'status' => 'error',
                'upstream_unavailable' => true,
                'http_code' => $res['code'],
                'latency_ms' => $res['latency_ms'],
                'diagnostics' => $diagnostics,
                'message' => $res['error_message'],
                'timestamp' => date('c'),
            ];
        }

        $code = (int)$res['code'];
        if ($code === 401 || $code === 403) {
            return [
                'provider' => 'thegreendome',
                'status' => 'error',
                'http_code' => $code,
                'latency_ms' => $res['latency_ms'],
                'diagnostics' => $diagnostics,
                'message' => 'TheGreenDome authentication failed (HTTP ' . $code . '): Invalid Bearer token.',
                'timestamp' => date('c'),
            ];
        }

        if ($code >= 500) {
            return [
                'provider' => 'thegreendome',
                'status' => 'error',
                'http_code' => $code,
                'latency_ms' => $res['latency_ms'],
                'diagnostics' => $diagnostics,
                'message' => $res['error_message'] ?: ("TheGreenDome gateway error (HTTP {$code})."),
                'timestamp' => date('c'),
            ];
        }

        return [
            'provider' => 'thegreendome',
            'status' => 'operational',
            'http_code' => $code,
            'latency_ms' => $res['latency_ms'],
            'diagnostics' => $diagnostics,
            'message' => "TheGreenDome gateway reachable & authenticated via {$endpoint} (HTTP {$code}).",
            'timestamp' => date('c'),
        ];
    }

    /**
     * Query documented wallet balance endpoint (GET /api/user/).
     * Verified live HTTP 200 JSON on 2026-12-28 (balance & currency nested under data.*).
     */
    public function queryBalance(): array
    {
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'status' => 'unconfigured',
                'balance' => null,
                'code' => 503,
                'message' => 'TheGreenDome API bearer token is not configured.',
            ];
        }

        $url = $this->baseUrl . '/user/';
        $start = microtime(true);
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPGET => true,
            CURLOPT_HTTPHEADER => [
                'Accept: application/json',
                'Authorization: Bearer ' . $this->apiKey,
                'User-Agent: HambakTech-Platform/1.0',
            ],
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => min(20, max(10, $this->timeout)),
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_FOLLOWLOCATION => false,
        ]);
        $raw = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errno = curl_errno($ch);
        $err = curl_error($ch);
        curl_close($ch);
        $latencyMs = (int)round((microtime(true) - $start) * 1000);

        $this->logTransaction('/user/', 'GET', [], $raw === false ? "cURL errno {$errno}: {$err}" : (string)$raw, $code, $latencyMs, 'BALANCE_CHECK');

        if ($raw === false) {
            return [
                'success' => false,
                'status' => 'network_error',
                'balance' => null,
                'code' => $errno === CURLE_OPERATION_TIMEDOUT ? 504 : 502,
                'latency_ms' => $latencyMs,
                'message' => 'Unable to reach TheGreenDome balance endpoint.',
            ];
        }

        $decoded = $this->extractJsonPayload((string)$raw);
        if (!is_array($decoded)) {
            $status = ($code === 404 || $code === 405) ? 'endpoint_unavailable' : 'invalid_response';
            return [
                'success' => false,
                'status' => $status,
                'balance' => null,
                'code' => $code,
                'latency_ms' => $latencyMs,
                'message' => $status === 'endpoint_unavailable'
                    ? 'TheGreenDome /api/user/ balance endpoint returned HTTP ' . $code . ' on the provider server (provider-side limitation).'
                    : 'TheGreenDome balance endpoint returned a non-JSON response.',
            ];
        }

        $rawBal = $decoded['balance'] ?? $decoded['wallet_balance'] ?? ($decoded['data']['balance'] ?? null);
        $rawCur = $decoded['data']['currency'] ?? $decoded['currency'] ?? 'NGN';
        if ($code >= 200 && $code < 300 && $rawBal !== null && is_numeric($rawBal)) {
            return [
                'success' => true,
                'status' => 'ok',
                'balance' => round((float)$rawBal, 2),
                'currency' => (string)(is_string($rawCur) && trim($rawCur) !== '' ? trim($rawCur) : 'NGN'),
                'code' => $code,
                'latency_ms' => $latencyMs,
                'message' => 'Wallet balance retrieved.',
                'raw' => $decoded,
            ];
        }

        return [
            'success' => false,
            'status' => $code === 401 || $code === 403 ? 'auth_error' : 'error',
            'balance' => null,
            'code' => $code,
            'latency_ms' => $latencyMs,
            'message' => trim((string)($decoded['message'] ?? $decoded['error'] ?? "TheGreenDome returned HTTP {$code}")),
            'raw' => $decoded,
        ];
    }

    public function verify(string $endpoint, array $payload): array
    {
        $reference = (string)($payload['reference'] ?? ('TGD_' . strtoupper(bin2hex(random_bytes(6)))));
        if (!$this->hasCredentials()) {
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'code' => 503,
                'message' => 'TheGreenDome API key is not configured.',
                'reference' => $reference,
            ];
        }

        $resolvedEndpoint = $this->resolveEndpoint($endpoint, $payload);
        if ($resolvedEndpoint === '/expresspersonalization/' && $this->getConfiguredExpressWholesaleCost() <= 0.0) {
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'pre_acceptance_failure' => true,
                'confirmed_no_charge' => true,
                'code' => 503,
                'message' => 'Express Personalisation endpoint is live, but remains paused until a positive wholesale tariff is confirmed in Service Routing.',
                'reference' => $reference,
            ];
        }
        $requestBody = $this->buildPayload($resolvedEndpoint, $payload);

        $validationError = $this->validateRequestPayload($resolvedEndpoint, $requestBody);
        if ($validationError !== null) {
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'code' => 422,
                'message' => $validationError,
                'reference' => $reference,
            ];
        }

        // Official docs state identity lookups (/nin/, /bvn/, /phone/, /demographic/) may take up to 90s
        $isIdentityLookup = in_array($resolvedEndpoint, ['/nin/', '/bvn/', '/phone/', '/demographic/'], true);
        $effectiveTimeout = $isIdentityLookup ? max($this->timeout, 90) : $this->timeout;
        $http = $this->executeJsonPost($resolvedEndpoint, $requestBody, $reference, $effectiveTimeout);
        if (!empty($http['transport_error']) || !empty($http['upstream_failed_text']) || !empty($http['invalid_json'])) {
            $isConfirmedNoCharge = !empty($http['confirmed_no_charge']);
            $isUncertain = !$isConfirmedNoCharge && !empty($http['uncertain_outcome']);
            return [
                'status' => $isUncertain ? 'pending' : 'failed',
                'success' => false,
                'accepted' => $isUncertain ? null : false,
                'pending' => $isUncertain,
                'uncertain_outcome' => $isUncertain,
                'confirmed_no_charge' => $isConfirmedNoCharge,
                'pre_acceptance_failure' => !$isUncertain,
                'upstream_unavailable' => true,
                'code' => (int)($http['code'] ?: ($isUncertain ? 504 : 503)),
                'provider_cost' => $isConfirmedNoCharge ? 0.0 : null,
                'message' => $isUncertain ? Security::ERR_COMM_UNKNOWN : Security::ERR_SERVICE_UNAVAILABLE,
                'diagnostic_message' => (string)($http['diagnostic_message'] ?? $http['error_message'] ?? ''),
                'response_meta' => $http['response_meta'] ?? null,
                'reference' => $reference,
                'raw_error' => $http['raw_body'],
            ];
        }

        $code = (int)$http['code'];
        $decoded = $http['decoded'];
        $statusLower = strtolower(trim((string)($decoded['status'] ?? '')));
        $reportId = trim((string)($decoded['reportID'] ?? $decoded['report_id'] ?? $decoded['reference'] ?? ''));

        if ($resolvedEndpoint === '/ipe/' && ($statusLower === 'duplicate' || !empty($decoded['duplicate']))) {
            $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
            $lookupKey = trim((string)($nested['tracking_id'] ?? $requestBody['tracking_id'] ?? ''));
            $polled = $this->checkStatus($lookupKey, 'ipe_clearance', $reportId);
            $price = $this->resolveReportedCost($decoded, $resolvedEndpoint);
            if (!empty($polled['success']) || !empty($polled['pending'])) {
                return [
                    'status' => !empty($polled['pending']) ? 'pending' : 'success',
                    'provider_status' => (string)($polled['provider_status'] ?? 'pending'),
                    'success' => true,
                    'accepted' => true,
                    'pending' => !empty($polled['pending']),
                    'code' => $code,
                    'message' => (string)($polled['message'] ?? $decoded['message'] ?? 'IPE status checked from webhook.'),
                    'reference' => $lookupKey !== '' ? $lookupKey : ($reportId !== '' ? $reportId : $reference),
                    'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                    'provider_cost' => $price,
                    'actual_cost_available' => $price !== null,
                    'data' => is_array($polled['data'] ?? null) ? $polled['data'] : $nested,
                    'raw' => ['submit' => $decoded, 'webhook' => $polled['raw'] ?? null],
                ];
            }
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => true,
                'pending' => false,
                'code' => 422,
                'message' => (string)($polled['message'] ?? $decoded['message'] ?? 'Duplicate tracking ID check returned failed status.'),
                'reference' => $lookupKey !== '' ? $lookupKey : ($reportId !== '' ? $reportId : $reference),
                'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                'provider_cost' => $price,
                'actual_cost_available' => $price !== null,
                'raw_error' => ['submit' => $decoded, 'webhook' => $polled['raw'] ?? null],
                'raw' => $decoded,
            ];
        }

        if ($resolvedEndpoint === '/validation/' && ($statusLower === 'duplicate' || !empty($decoded['duplicate']))) {
            $ninVal = trim((string)($requestBody['nin'] ?? ''));
            $polled = strlen($ninVal) === 11 ? $this->checkStatus($ninVal, 'nin_validation', $reportId, $payload) : [];
            $isResolvedDone = !empty($polled['success']) && empty($polled['pending']);
            $isFailed = (($polled['status'] ?? '') === 'failed') && empty($polled['lookup_not_found']) && empty($polled['check_error']);
            if (!$isFailed) {
                return [
                    'status' => $isResolvedDone ? 'success' : 'pending',
                    'provider_status' => (string)($polled['provider_status'] ?? 'duplicate'),
                    'success' => true,
                    'accepted' => true,
                    'duplicate' => true,
                    'pending' => !$isResolvedDone,
                    'code' => $code,
                    'message' => (string)($polled['message'] ?? $decoded['message'] ?? 'This NIN was already submitted for validation.'),
                    'reference' => $ninVal !== '' ? $ninVal : ($reportId !== '' ? $reportId : $reference),
                    'provider_transaction_id' => $reportId !== '' ? $reportId : ($polled['provider_transaction_id'] ?? null),
                    'provider_cost' => 0.0,
                    'actual_cost_available' => false,
                    'provider_refunded' => $polled['provider_refunded'] ?? null,
                    'data' => is_array($polled['data'] ?? null) ? $polled['data'] : (is_array($decoded['data'] ?? null) ? $decoded['data'] : []),
                    'raw' => ['submit' => $decoded, 'check' => $polled['raw'] ?? null],
                ];
            }
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => true,
                'duplicate' => true,
                'pending' => false,
                'code' => 422,
                'message' => (string)($polled['message'] ?? $decoded['message'] ?? 'Duplicate validation check returned failed status.'),
                'reference' => $ninVal !== '' ? $ninVal : ($reportId !== '' ? $reportId : $reference),
                'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                'provider_cost' => 0.0,
                'actual_cost_available' => false,
                'raw_error' => ['submit' => $decoded, 'check' => $polled['raw'] ?? null],
                'raw' => $decoded,
            ];
        }

        $isPersonalizationEp = in_array($resolvedEndpoint, ['/personalization/', '/expresspersonalization/'], true);
        // Official docs: HTTP 409 or duplicate:true on personalization means tracking ID was already submitted (no duplicate charge!)
        if ($isPersonalizationEp && ($code === 409 || !empty($decoded['duplicate']))) {
            $trackingId = trim((string)($requestBody['tracking_id'] ?? ''));
            $svcKey = $resolvedEndpoint === '/expresspersonalization/' ? 'express_personalization' : 'nin_personalization';
            $polled = $trackingId !== '' ? $this->checkStatus($trackingId, $svcKey, $reportId, $payload) : [];
            $providerSvc = (string)($polled['provider_service'] ?? $decoded['service'] ?? ($resolvedEndpoint === '/expresspersonalization/' ? 'express_personalization' : 'personalization'));
            $dupNested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
            $dupOuterSuccessful = in_array($statusLower, ['successful', 'completed', 'complete'], true) && !empty($dupNested);
            $mergedData = array_merge($dupNested, is_array($polled['data'] ?? null) ? $polled['data'] : [], [
                'tracking_id' => $trackingId,
                'service' => $providerSvc,
            ]);
            $isResolvedDone = (!empty($polled['success']) && empty($polled['pending'])) || ($dupOuterSuccessful && empty($polled['pending']) && !empty($polled['check_error']));
            return [
                'status' => $isResolvedDone ? 'success' : 'pending',
                'provider_status' => (string)($polled['provider_status'] ?? ($dupOuterSuccessful ? 'successful' : 'pending')),
                'provider_service' => $providerSvc,
                'success' => true,
                'accepted' => true,
                'duplicate' => true,
                'pending' => !$isResolvedDone,
                'code' => $code,
                'message' => (string)($polled['message'] ?? $decoded['message'] ?? 'Tracking ID is already being processed.'),
                'reference' => $trackingId !== '' ? $trackingId : ($reportId !== '' ? $reportId : $reference),
                'provider_transaction_id' => $reportId !== '' ? $reportId : ($polled['provider_transaction_id'] ?? null),
                'provider_cost' => 0.0,
                'actual_cost_available' => false,
                'provider_refunded' => $polled['provider_refunded'] ?? null,
                'data' => $mergedData,
                'raw' => ['submit' => $decoded, 'check' => $polled['raw'] ?? null],
            ];
        }

        if ($code === 401 || $code === 403 || $code === 402 || $code === 400 || $code === 404 || $code === 405 || $code === 409 || $code === 422 || $code >= 500 || ($code >= 200 && $code < 300 && $statusLower !== 'success' && empty($decoded['success']) && !$isPersonalizationEp)) {
            $errMsg = trim((string)($decoded['message'] ?? $decoded['error'] ?? ''));
            if ($errMsg === '') {
                $errMsg = match ($code) {
                    401, 403 => 'Unauthorized – Invalid API key',
                    402 => 'Insufficient balance',
                    404 => 'No record found',
                    405 => 'Method not allowed',
                    409 => 'Request already processing',
                    422 => 'Invalid input',
                    503 => 'Service temporarily unavailable (no charge)',
                    400 => 'Bad request',
                    default => "TheGreenDome returned HTTP {$code}",
                };
            }
            $isConfirmed503 = $code === 503;
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'uncertain_outcome' => false,
                'confirmed_no_charge' => $isConfirmed503,
                'pre_acceptance_failure' => $isConfirmed503,
                'upstream_unavailable' => $code >= 500,
                'provider_cost' => $isConfirmed503 ? 0.0 : null,
                'code' => $code >= 400 ? $code : 422,
                'message' => $errMsg,
                'reference' => $reportId !== '' ? $reportId : $reference,
                'raw_error' => $decoded,
                'raw' => $decoded,
            ];
        }

        // Asynchronous additional endpoints handled cleanly if routed via verify()
        if ($isPersonalizationEp) {
            $trackingId = trim((string)($requestBody['tracking_id'] ?? ''));
            $price = $this->resolveReportedCost($decoded, $resolvedEndpoint);
            $providerSvc = (string)($decoded['service'] ?? ($resolvedEndpoint === '/expresspersonalization/' ? 'express_personalization' : 'personalization'));
            return [
                'status' => 'pending',
                'provider_status' => $statusLower !== '' ? $statusLower : 'pending',
                'provider_service' => $providerSvc,
                'success' => true,
                'accepted' => true,
                'pending' => true,
                'code' => $code,
                'message' => (string)($decoded['message'] ?? ($resolvedEndpoint === '/expresspersonalization/' ? 'Express personalization accepted' : 'Personalization accepted')),
                'reference' => $trackingId !== '' ? $trackingId : ($reportId !== '' ? $reportId : $reference),
                'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                'provider_cost' => $price,
                'actual_cost_available' => $price !== null,
                'data' => array_merge(is_array($decoded['data'] ?? null) ? $decoded['data'] : [], [
                    'tracking_id' => $trackingId,
                    'service' => $providerSvc,
                    'status' => 'pending',
                    'pending' => true,
                ]),
                'raw' => $decoded,
            ];
        }

        if ($resolvedEndpoint === '/ipe/' || $resolvedEndpoint === '/validation/') {
            $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
            $deepResp = is_array($nested['response'] ?? null) ? $nested['response'] : [];
            $innerStatus = strtolower(trim((string)($deepResp['status'] ?? $nested['status'] ?? $decoded['status'] ?? '')));
            $msgLower = strtolower(trim((string)($decoded['message'] ?? '')));
            $isDone = in_array($innerStatus, ['completed', 'complete', 'cleared', 'validated', 'ready', 'done', 'delivered', 'approved'], true);
            $price = $this->resolveReportedCost($decoded, $resolvedEndpoint);
            $lookupKey = trim((string)($requestBody['tracking_id'] ?? $requestBody['nin'] ?? ''));

            if (!$isDone) {
                return [
                    'status' => 'pending',
                    'provider_status' => $innerStatus !== '' ? $innerStatus : 'pending',
                    'success' => true,
                    'accepted' => true,
                    'pending' => true,
                    'code' => $code,
                    'message' => (string)($decoded['message'] ?? 'Request accepted and queued for processing.'),
                    'reference' => $lookupKey !== '' ? $lookupKey : ($reportId !== '' ? $reportId : $reference),
                    'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                    'provider_cost' => $price,
                    'actual_cost_available' => $price !== null,
                    'data' => array_merge($nested, ['status' => 'pending', 'pending' => true]),
                    'raw' => $decoded,
                ];
            }
        }

        // Standard identity verification (/bvn/, /nin/, /phone/, /demographic/)
        $rawData = $decoded['data'] ?? null;
        if (!is_array($rawData) || empty($rawData)) {
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'code' => 404,
                'message' => (string)($decoded['message'] ?? 'No matching identity record found.'),
                'reference' => $reportId !== '' ? $reportId : $reference,
                'raw_error' => $decoded,
                'raw' => $decoded,
            ];
        }

        // Normalize single RecordObject OR MultiResultResponse RecordObject[]
        $matchedRecords = [];
        if (array_is_list($rawData)) {
            foreach ($rawData as $item) {
                if (is_array($item) && !empty($item)) {
                    $matchedRecords[] = $item;
                }
            }
            if (empty($matchedRecords)) {
                return [
                    'status' => 'failed',
                    'success' => false,
                    'accepted' => false,
                    'pending' => false,
                    'code' => 404,
                    'message' => 'No matching identity record found.',
                    'reference' => $reportId !== '' ? $reportId : $reference,
                    'raw_error' => $decoded,
                    'raw' => $decoded,
                ];
            }
            $primaryRaw = $matchedRecords[0];
        } else {
            $primaryRaw = $rawData;
            $matchedRecords[] = $rawData;
        }

        $inner = IdentityNormalizationService::unwrapPayload($primaryRaw);
        if (empty($inner)) {
            $inner = $primaryRaw;
        }

        $deepStatus = strtolower(trim((string)($inner['status'] ?? '')));
        if (in_array($deepStatus, ['failed', 'error', 'not_found', 'no_record', 'rejected'], true)) {
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'code' => 404,
                'message' => (string)($inner['message'] ?? $decoded['message'] ?? 'No matching identity record found.'),
                'reference' => $reportId !== '' ? $reportId : $reference,
                'raw_error' => $decoded,
                'raw' => $decoded,
            ];
        }

        $rawPhoto = $inner['photo'] ?? $inner['base64Image'] ?? $inner['image'] ?? null;
        if (!empty($rawPhoto) && is_string($rawPhoto)) {
            $normPhoto = IdentityNormalizationService::normalizePhotoValue($rawPhoto);
            if ($normPhoto !== null) {
                $inner['photo'] = $normPhoto;
            }
        }

        if ($reportId !== '' && empty($inner['reportID'])) {
            $inner['reportID'] = $reportId;
        }
        $inner['provider'] = 'thegreendome';
        $inner['verified_at'] = $inner['verified_at'] ?? date('c');

        if (isset($decoded['multiple_results']) || count($matchedRecords) > 1) {
            $inner['multiple_results'] = (bool)($decoded['multiple_results'] ?? (count($matchedRecords) > 1));
            $inner['results_count'] = (int)($decoded['results_count'] ?? count($matchedRecords));
            $inner['matched_records'] = $matchedRecords;
        }

        $reportedCost = $this->resolveReportedCost($decoded, $resolvedEndpoint);

        return [
            'status' => 'success',
            'success' => true,
            'accepted' => true,
            'pending' => false,
            'code' => 200,
            'message' => (string)($decoded['message'] ?? 'Identity verified successfully.'),
            'reference' => $reportId !== '' ? $reportId : $reference,
            'provider_transaction_id' => $reportId !== '' ? $reportId : null,
            'provider_cost' => $reportedCost,
            'actual_cost_available' => $reportedCost !== null,
            'data' => $inner,
            'raw' => $decoded,
        ];
    }

    public function submitAdditionalService(
        string $serviceKey,
        array $fields,
        array $files = [],
        ?string $endpointOverride = null
    ): array {
        $sk = strtolower(trim($serviceKey));
        $spec = self::getAdditionalMappingSpec($sk);
        $ref = trim((string)($fields['reference'] ?? ('TGD_ADD_' . strtoupper(bin2hex(random_bytes(5))))));

        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 503,
                'message' => 'TheGreenDome API key is not configured on this server.',
                'reference' => $ref,
            ];
        }

        if (!$spec) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 422,
                'message' => 'Service is not supported on TheGreenDome gateway: ' . $serviceKey,
                'reference' => $ref,
            ];
        }

        $resolvedEndpoint = $this->resolveEndpoint((string)($endpointOverride ?: $spec['endpoint']), array_merge($fields, ['service_key' => $sk]));
        if ($resolvedEndpoint === '/expresspersonalization/' && max((float)($spec['wholesale_cost'] ?? 0.0), $this->getConfiguredExpressWholesaleCost()) <= 0.0) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'pre_acceptance_failure' => true,
                'confirmed_no_charge' => true,
                'status' => 'failed',
                'code' => 503,
                'message' => 'Express Personalisation endpoint is live, but remains paused until a positive wholesale tariff is confirmed in Service Routing.',
                'reference' => $ref,
            ];
        }
        $requestBody = $this->buildPayload($resolvedEndpoint, $fields);

        $validationError = $this->validateRequestPayload($resolvedEndpoint, $requestBody);
        if ($validationError !== null) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 422,
                'message' => $validationError,
                'reference' => $ref,
            ];
        }

        $reqTimeout = in_array($resolvedEndpoint, ['/personalization/', '/expresspersonalization/'], true)
            ? max(90, $this->timeout)
            : $this->timeout;
        $http = $this->executeJsonPost($resolvedEndpoint, $requestBody, $ref, $reqTimeout);
        if (!empty($http['transport_error']) || !empty($http['upstream_failed_text']) || !empty($http['invalid_json'])) {
            $isConfirmedNoCharge = !empty($http['confirmed_no_charge']);
            $isUncertain = !$isConfirmedNoCharge && !empty($http['uncertain_outcome']);
            return [
                'success' => false,
                'accepted' => $isUncertain ? null : false,
                'pending' => $isUncertain,
                'uncertain_outcome' => $isUncertain,
                'confirmed_no_charge' => $isConfirmedNoCharge,
                'pre_acceptance_failure' => !$isUncertain,
                'upstream_unavailable' => true,
                'status' => $isUncertain ? 'pending' : 'failed',
                'provider_status' => $isUncertain ? 'unknown_pending_reconciliation' : ($isConfirmedNoCharge ? 'service_unavailable' : 'unavailable'),
                'code' => (int)($http['code'] ?: ($isUncertain ? 504 : 503)),
                'provider_cost' => $isConfirmedNoCharge ? 0.0 : null,
                'message' => $isUncertain ? Security::ERR_COMM_UNKNOWN : Security::ERR_SERVICE_UNAVAILABLE,
                'diagnostic_message' => (string)($http['diagnostic_message'] ?? $http['error_message'] ?? ''),
                'response_meta' => $http['response_meta'] ?? null,
                'reference' => $ref,
                'raw_error' => $http['raw_body'],
            ];
        }

        $code = (int)$http['code'];
        $decoded = $http['decoded'];
        $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
        $deepResp = is_array($nested['response'] ?? null) ? $nested['response'] : [];
        $statusLower = strtolower(trim((string)($deepResp['status'] ?? $nested['status'] ?? $decoded['status'] ?? '')));
        $outerStatusLower = strtolower(trim((string)($decoded['status'] ?? '')));
        $msg = trim((string)($decoded['message'] ?? $nested['message'] ?? $decoded['error'] ?? ''));
        $msgLower = strtolower($msg);
        $reportId = trim((string)($decoded['reportID'] ?? $decoded['report_id'] ?? $decoded['reference'] ?? $nested['reference'] ?? ''));
        $lookupValue = trim((string)($requestBody['tracking_id'] ?? $requestBody['nin'] ?? ''));
        $provRefToStore = $lookupValue !== '' ? $lookupValue : ($reportId !== '' ? $reportId : $ref);
        $price = $this->resolveReportedCost($decoded, $resolvedEndpoint);

        // /ipe/ duplicate tracking ID automatically resolves via /ipe/ipe-webhook.php
        if ($resolvedEndpoint === '/ipe/' && ($outerStatusLower === 'duplicate' || !empty($decoded['duplicate']))) {
            $polled = $this->checkStatus($provRefToStore, 'ipe_clearance', $reportId, $fields);
            if (!empty($polled['success']) || !empty($polled['pending'])) {
                $mappedSt = !empty($polled['pending']) ? 'pending' : 'completed';
                return [
                    'success' => true,
                    'accepted' => true,
                    'pending' => $mappedSt !== 'completed',
                    'status' => $mappedSt,
                    'provider_status' => (string)($polled['provider_status'] ?? $mappedSt),
                    'reference' => $provRefToStore,
                    'provider_reference' => $provRefToStore,
                    'provider_transaction_id' => $reportId !== '' ? $reportId : ($polled['provider_transaction_id'] ?? null),
                    'provider_cost' => $price ?? 295.00,
                    'actual_cost_available' => $price !== null,
                    'provider_refunded' => null,
                    'message' => (string)($polled['message'] ?? $msg ?: 'Duplicate tracking ID resolved from IPE webhook.'),
                    'data' => $polled['data'] ?? $nested,
                    'raw' => ['submit' => $decoded, 'webhook' => $polled['raw'] ?? null],
                ];
            }
            return [
                'success' => false,
                'accepted' => true,
                'pending' => false,
                'status' => 'failed',
                'code' => 422,
                'reference' => $provRefToStore,
                'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                'provider_cost' => $price ?? 295.00,
                'provider_refunded' => null,
                'message' => (string)($polled['message'] ?? $msg ?: 'Duplicate tracking ID failed upstream.'),
                'raw' => ['submit' => $decoded, 'webhook' => $polled['raw'] ?? null],
            ];
        }

        // Guard against TheGreenDome /validation/ HTTP 400 quirk ("Validation record created successfully." with reportID)
        // Reconcile read-only against /validation/check.php BEFORE assuming rejection or acceptance!
        if ($resolvedEndpoint === '/validation/' && $code === 400 && $reportId !== '' && preg_match('/created\s+successfully|already\s+exists|duplicate/i', $msgLower) === 1 && strlen((string)($requestBody['nin'] ?? '')) === 11) {
            $polled = $this->checkStatus((string)$requestBody['nin'], 'nin_validation', $reportId, $fields);
            if (!empty($polled['success']) || (!empty($polled['pending']) && empty($polled['lookup_not_found']) && empty($polled['check_error']))) {
                $mappedSt = !empty($polled['pending']) ? 'pending' : 'completed';
                return [
                    'success' => true,
                    'accepted' => true,
                    'pending' => $mappedSt !== 'completed',
                    'status' => $mappedSt,
                    'provider_status' => (string)($polled['provider_status'] ?? $mappedSt),
                    'reference' => $provRefToStore,
                    'provider_reference' => $provRefToStore,
                    'provider_transaction_id' => $reportId,
                    'provider_cost' => $price ?? 0.0,
                    'actual_cost_available' => $price !== null,
                    'provider_refunded' => null,
                    'message' => $mappedSt === 'completed' ? 'Validation completed.' : 'Your validation request has been accepted and is currently being processed.',
                    'data' => $polled['data'] ?? $nested,
                    'raw' => ['submit' => $decoded, 'check' => $polled['raw'] ?? null],
                ];
            }
            if (!empty($polled['check_error'])) {
                // Status check couldn't confirm — treat as uncertain rather than risking duplicate submission!
                return [
                    'success' => false,
                    'accepted' => null,
                    'pending' => true,
                    'uncertain_outcome' => true,
                    'pre_acceptance_failure' => false,
                    'upstream_unavailable' => true,
                    'status' => 'pending',
                    'provider_status' => 'unknown_pending_reconciliation',
                    'code' => 202,
                    'reference' => $provRefToStore,
                    'provider_reference' => $provRefToStore,
                    'provider_transaction_id' => $reportId,
                    'provider_cost' => 0.0,
                    'actual_cost_available' => false,
                    'provider_refunded' => null,
                    'message' => Security::ERR_COMM_UNKNOWN,
                    'diagnostic_message' => 'Validation submit returned HTTP 400 with created message and status check failed.',
                    'raw' => ['submit' => $decoded, 'check' => $polled['raw'] ?? null],
                ];
            }
        }

        // /validation/ duplicate response: treat as existing request (never a new billable transaction) and check /validation/check.php
        if ($resolvedEndpoint === '/validation/' && ($outerStatusLower === 'duplicate' || !empty($decoded['duplicate']))) {
            $ninVal = (string)($requestBody['nin'] ?? '');
            $polled = strlen($ninVal) === 11 ? $this->checkStatus($ninVal, 'nin_validation', $reportId, $fields) : [];
            $mappedSt = (!empty($polled['success']) && empty($polled['pending']))
                ? 'completed'
                : (((($polled['status'] ?? '') === 'failed') && empty($polled['lookup_not_found']) && empty($polled['check_error'])) ? 'failed' : 'pending');
            return [
                'success' => $mappedSt !== 'failed',
                'accepted' => true,
                'pending' => $mappedSt === 'pending',
                'duplicate' => true,
                'status' => $mappedSt,
                'provider_status' => (string)($polled['provider_status'] ?? 'duplicate'),
                'reference' => $provRefToStore,
                'provider_reference' => $provRefToStore,
                'provider_transaction_id' => $reportId !== '' ? $reportId : ($polled['provider_transaction_id'] ?? null),
                'provider_cost' => 0.0,
                'actual_cost_available' => false,
                'provider_refunded' => $polled['provider_refunded'] ?? null,
                'message' => (string)($polled['message'] ?? $msg ?: 'This NIN was already submitted for validation.'),
                'data' => is_array($polled['data'] ?? null) ? $polled['data'] : $nested,
                'raw' => ['submit' => $decoded, 'check' => $polled['raw'] ?? null],
            ];
        }

        $isPersonalizationEp = in_array($resolvedEndpoint, ['/personalization/', '/expresspersonalization/'], true);
        $defaultProviderSvc = $resolvedEndpoint === '/expresspersonalization/' ? 'express_personalization' : 'personalization';
        $providerSvc = trim((string)($decoded['service'] ?? $nested['service'] ?? $defaultProviderSvc)) ?: $defaultProviderSvc;

        // Official docs: personalization HTTP 409 or duplicate:true means tracking ID is already submitted (not charged again!).
        // Reconcile via shared /personalization/personalization_check.php and preserve any returned completed data.
        if ($isPersonalizationEp && ($code === 409 || !empty($decoded['duplicate']))) {
            $polled = $lookupValue !== '' ? $this->checkStatus($lookupValue, $sk, $reportId, $fields) : [];
            $dupOuterSuccessful = in_array($outerStatusLower, ['successful', 'completed', 'complete'], true) && !empty($nested);
            $mappedSt = (!empty($polled['success']) && empty($polled['pending']))
                ? 'completed'
                : (($dupOuterSuccessful && empty($polled['pending']) && !empty($polled['check_error']))
                    ? 'completed'
                    : (!empty($polled['lookup_not_found']) ? 'pending' : ((($polled['status'] ?? '') === 'failed') ? 'failed' : 'pending')));
            $resolvedSvc = trim((string)($polled['provider_service'] ?? $providerSvc)) ?: $defaultProviderSvc;
            return [
                'success' => $mappedSt !== 'failed',
                'accepted' => true,
                'pending' => $mappedSt === 'pending',
                'duplicate' => true,
                'status' => $mappedSt,
                'provider_status' => (string)($polled['provider_status'] ?? ($dupOuterSuccessful ? 'successful' : 'pending')),
                'provider_service' => $resolvedSvc,
                'reference' => $provRefToStore,
                'provider_reference' => $provRefToStore,
                'provider_transaction_id' => $reportId !== '' ? $reportId : (string)($polled['provider_transaction_id'] ?? ($decoded['id'] ?? '')),
                'provider_cost' => 0.0,
                'actual_cost_available' => false,
                'provider_refunded' => $polled['provider_refunded'] ?? null,
                'message' => (string)($polled['message'] ?? $msg ?: 'Tracking ID is already being processed.'),
                'data' => array_merge($nested, is_array($polled['data'] ?? null) ? $polled['data'] : [], [
                    'id' => $decoded['id'] ?? null,
                    'tracking_id' => $lookupValue,
                    'service' => $resolvedSvc,
                ]),
                'raw' => ['submit' => $decoded, 'check' => $polled['raw'] ?? null],
            ];
        }

        $explicitSuccess = $decoded['success'] ?? null;
        $isHttpErr = $code < 200 || $code >= 300;
        $isRejected = $isHttpErr
            || $explicitSuccess === false
            || strtolower((string)$explicitSuccess) === 'false'
            || in_array($outerStatusLower, ['failed', 'error', 'rejected', 'declined', 'not_found'], true)
            || in_array($statusLower, ['failed', 'error', 'rejected', 'declined', 'not_found'], true);

        if ($isRejected) {
            // Official docs: HTTP 503 explicitly indicates the service is down and NO charge was applied.
            if ($code === 503) {
                $errMsg = $msg !== '' ? $msg : 'TheGreenDome service is temporarily unavailable (no charge).';
                return [
                    'success' => false,
                    'accepted' => false,
                    'pending' => false,
                    'uncertain_outcome' => false,
                    'confirmed_no_charge' => true,
                    'pre_acceptance_failure' => true,
                    'upstream_unavailable' => true,
                    'status' => 'failed',
                    'provider_status' => 'service_unavailable',
                    'code' => 503,
                    'reference' => $reportId !== '' ? $reportId : $ref,
                    'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                    'provider_cost' => 0.0,
                    'provider_refunded' => null,
                    'message' => Security::sanitizeCustomerError($errMsg, Security::ERR_SERVICE_UNAVAILABLE),
                    'diagnostic_message' => $errMsg,
                    'raw' => $decoded,
                ];
            }
            // Other HTTP 5xx on submit is uncertain — upstream may have queued it before failing!
            if ($code >= 500) {
                return [
                    'success' => false,
                    'accepted' => null,
                    'pending' => true,
                    'uncertain_outcome' => true,
                    'pre_acceptance_failure' => false,
                    'upstream_unavailable' => true,
                    'status' => 'pending',
                    'provider_status' => 'unknown_pending_reconciliation',
                    'code' => $code,
                    'reference' => $reportId !== '' ? $reportId : $ref,
                    'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                    'provider_cost' => 0.0,
                    'provider_refunded' => null,
                    'message' => Security::ERR_COMM_UNKNOWN,
                    'diagnostic_message' => $msg !== '' ? $msg : "TheGreenDome returned HTTP {$code}",
                    'raw' => $decoded,
                ];
            }
            $defaultHttpMsg = match ($code) {
                405 => 'Method not allowed by provider.',
                409 => 'Request is already being processed.',
                422 => 'Invalid input rejected by provider.',
                default => "TheGreenDome returned HTTP {$code}",
            };
            $errMsg = $msg !== '' ? $msg : $defaultHttpMsg;
            $acceptedAndCharged = !$isHttpErr && ($price !== null && $price > 0 && $code === 200);
            return [
                'success' => false,
                'accepted' => $acceptedAndCharged,
                'pending' => false,
                'uncertain_outcome' => false,
                'pre_acceptance_failure' => !$acceptedAndCharged,
                'status' => 'failed',
                'code' => $code >= 400 ? $code : 422,
                'reference' => $reportId !== '' ? $reportId : $ref,
                'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                'provider_cost' => $acceptedAndCharged ? $price : 0.0,
                'provider_refunded' => null,
                'message' => Security::sanitizeCustomerError($errMsg, Security::ERR_SERVICE_UNAVAILABLE),
                'diagnostic_message' => $errMsg,
                'raw' => $decoded,
            ];
        }

        if ($isPersonalizationEp) {
            return [
                'success' => true,
                'accepted' => true,
                'pending' => true,
                'status' => 'pending',
                'provider_status' => $outerStatusLower !== '' ? $outerStatusLower : 'pending',
                'provider_service' => $providerSvc,
                'reference' => $provRefToStore,
                'provider_reference' => $provRefToStore,
                'provider_transaction_id' => $reportId !== '' ? $reportId : (string)($decoded['id'] ?? ''),
                // Never invent a fallback cost for Express Personalization until confirmed by merchant dashboard
                'provider_cost' => $price ?? ($resolvedEndpoint === '/personalization/' ? 140.00 : 0.00),
                'actual_cost_available' => $price !== null,
                'provider_refunded' => null,
                'message' => $msg !== '' ? $msg : ($resolvedEndpoint === '/expresspersonalization/' ? 'Express personalization accepted' : 'Personalization accepted'),
                'data' => array_merge($nested, ['id' => $decoded['id'] ?? null, 'tracking_id' => $lookupValue, 'service' => $providerSvc, 'pending' => true]),
                'raw' => $decoded,
            ];
        }

        // /validation/ returns status: "success", message: "Validation inprogress", data: { nin, response: { status: "New" } }
        $isExplicitPending = !empty($decoded['pending'])
            || !empty($nested['pending'])
            || in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'accepted'], true)
            || in_array($outerStatusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'accepted'], true)
            || preg_match('/accepted|pending|queued|processing|in\s*progress|saved/i', $msgLower) === 1;

        $isExplicitCompleted = !$isExplicitPending && (
            in_array($statusLower, ['completed', 'complete', 'cleared', 'validated', 'ready', 'done', 'delivered', 'approved'], true)
            || ($resolvedEndpoint !== '/validation/' && $resolvedEndpoint !== '/ipe/' && $outerStatusLower === 'success' && !empty($nested))
        );

        $mappedStatus = $isExplicitCompleted ? 'completed' : 'pending';

        return [
            'success' => true,
            'accepted' => true,
            'pending' => $mappedStatus !== 'completed',
            'status' => $mappedStatus,
            'provider_status' => $statusLower !== '' ? $statusLower : $mappedStatus,
            'reference' => $provRefToStore,
            'provider_reference' => $provRefToStore,
            'provider_transaction_id' => $reportId !== '' ? $reportId : null,
            'provider_cost' => $price ?? (self::SERVICE_COSTS[$resolvedEndpoint] ?? 0.0),
            'actual_cost_available' => $price !== null,
            'provider_refunded' => null,
            'message' => $msg !== '' ? $msg : ($mappedStatus === 'completed' ? 'Service request completed.' : 'Service request submitted to TheGreenDome.'),
            'data' => $nested ?: $decoded,
            'raw' => $decoded,
        ];
    }

    /**
     * Poll FREE webhook/check endpoints:
     * - IPE Clearance: /ipe/ipe-webhook.php {"tracking_id": "..."}
     * - NIN Validation: /validation/check.php {"nin": "..."}
     * - Personalization: /personalization/personalization_check.php {"tracking_id": "..."}
     */
    public function checkStatus(
        string $providerReference,
        ?string $serviceKey = null,
        ?string $transactionId = null,
        array $submittedFields = []
    ): array {
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'code' => 503,
                'status' => 'pending',
                'pending' => true,
                'check_error' => true,
                'upstream_unavailable' => true,
                'message' => Security::ERR_COMM_UNKNOWN,
                'diagnostic_message' => 'TheGreenDome API key is not configured.',
                'raw' => null,
            ];
        }

        $sk = strtolower(trim((string)$serviceKey));
        $statusEndpoint = self::getStatusEndpointForService($sk);
        if ($statusEndpoint === '') {
            return [
                'success' => false,
                'code' => 422,
                'status' => 'pending',
                'pending' => true,
                'poll_unsupported' => true,
                'message' => 'This service does not expose an automated status endpoint and requires administrator reconciliation.',
                'raw' => null,
            ];
        }

        if ($statusEndpoint === '/validation/check.php') {
            $rawNinCandidate = trim((string)($submittedFields['nin'] ?? ''));
            if ($rawNinCandidate === '') {
                $rawNinCandidate = trim((string)($submittedFields['search_value'] ?? ''));
            }
            if ($rawNinCandidate === '' && preg_match('/^\d{11}$/', trim($providerReference)) === 1) {
                $rawNinCandidate = trim($providerReference);
            }
            $nin = preg_replace('/\D/', '', $rawNinCandidate) ?? '';
            if (strlen($nin) !== 11) {
                return [
                    'success' => false,
                    'code' => 422,
                    'status' => 'pending',
                    'message' => 'Missing 11-digit NIN required for TheGreenDome validation status check.',
                    'raw' => null,
                ];
            }
            $reqBody = ['nin' => $nin];
        } else {
            $trackingId = trim((string)($submittedFields['tracking_id'] ?? ''));
            if ($trackingId === '') {
                $trackingId = trim((string)($submittedFields['ticket_id'] ?? ''));
            }
            if ($trackingId === '') {
                $trackingId = trim((string)($submittedFields['search_value'] ?? ''));
            }
            if ($trackingId === '') {
                $trackingId = trim($providerReference);
            }
            if ($trackingId === '') {
                return [
                    'success' => false,
                    'code' => 422,
                    'status' => 'pending',
                    'message' => 'Missing tracking_id required for TheGreenDome status check.',
                    'raw' => null,
                ];
            }
            $reqBody = ['tracking_id' => $trackingId];
        }

        $pollTimeout = $statusEndpoint === '/personalization/personalization_check.php' ? max(90, $this->timeout) : $this->timeout;
        $http = $this->executeJsonPost($statusEndpoint, $reqBody, $providerReference, $pollTimeout, true);
        $decodedRaw = is_array($http['decoded'] ?? null) ? $http['decoded'] : null;
        $upstreamCfgMsg = strtolower(trim((string)($decodedRaw['message'] ?? '')));
        if ($statusEndpoint === '/personalization/personalization_check.php' && (((int)($http['code'] ?? 0) >= 500) || str_contains($upstreamCfgMsg, 's8v credentials') || str_contains($upstreamCfgMsg, 'service configuration error'))) {
            return [
                'success' => false,
                'code' => (int)($http['code'] ?: 500),
                'status' => 'pending',
                'pending' => true,
                'check_error' => true,
                'upstream_unavailable' => true,
                'message' => Security::ERR_COMM_UNKNOWN,
                'diagnostic_message' => 'Personalization status checker returned upstream configuration error (HTTP ' . (int)($http['code'] ?? 500) . ').',
                'response_meta' => $http['response_meta'] ?? null,
                'raw' => $decodedRaw ?? ($http['raw_body'] ?? null),
            ];
        }

        if (!empty($http['transport_error']) || !empty($http['upstream_failed_text']) || !empty($http['invalid_json']) || (int)($http['code'] ?? 0) >= 500) {
            return [
                'success' => false,
                'code' => (int)($http['code'] ?: 503),
                'status' => 'pending',
                'pending' => true,
                'check_error' => true,
                'upstream_unavailable' => true,
                'message' => Security::ERR_COMM_UNKNOWN,
                'diagnostic_message' => (string)($http['diagnostic_message'] ?? $http['error_message'] ?? 'TheGreenDome status check temporarily unavailable.'),
                'response_meta' => $http['response_meta'] ?? null,
                'raw' => $decodedRaw ?? $http['raw_body'],
            ];
        }

        $code = (int)$http['code'];
        $decoded = $http['decoded'];
        $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
        $deepResp = is_array($nested['response'] ?? null) ? $nested['response'] : [];
        $rawStatus = strtolower(trim((string)($deepResp['status'] ?? $nested['status'] ?? $decoded['status'] ?? '')));

        $pickNonEmpty = static function (array $candidates): string {
            foreach ($candidates as $cand) {
                if (is_string($cand)) {
                    $t = trim($cand);
                    if ($t !== '') {
                        return $t;
                    }
                }
            }
            return '';
        };

        $msg = $pickNonEmpty([
            $decoded['message'] ?? null,
            $decoded['reply'] ?? null,
            $decoded['remarks'] ?? null,
            $decoded['remark'] ?? null,
            $decoded['comment'] ?? null,
            $decoded['reason'] ?? null,
            $decoded['admin_note'] ?? null,
            is_string($decoded['response'] ?? null) ? $decoded['response'] : null,
            $nested['message'] ?? null,
            $nested['reply'] ?? null,
            $nested['remarks'] ?? null,
            $nested['remark'] ?? null,
            $nested['comment'] ?? null,
            $nested['reason'] ?? null,
            $nested['admin_note'] ?? null,
            is_string($nested['response'] ?? null) ? $nested['response'] : null,
            $deepResp['message'] ?? null,
            $deepResp['reply'] ?? null,
            $deepResp['remarks'] ?? null,
            $deepResp['remark'] ?? null,
            $deepResp['comment'] ?? null,
            $deepResp['reason'] ?? null,
            $deepResp['admin_note'] ?? null,
        ]);
        $msgLower = strtolower($msg);
        $reportId = trim((string)($decoded['reportID'] ?? $decoded['report_id'] ?? $transactionId ?? ''));

        $trackingCandidate = $pickNonEmpty([
            $deepResp['tracking_id'] ?? null,
            $deepResp['new_tracking_id'] ?? null,
            $deepResp['nimc_tracking_id'] ?? null,
            $nested['tracking_id'] ?? null,
            $nested['new_tracking_id'] ?? null,
            $nested['nimc_tracking_id'] ?? null,
            $decoded['tracking_id'] ?? null,
            $decoded['new_tracking_id'] ?? null,
            $decoded['nimc_tracking_id'] ?? null,
        ]);
        $hasSubstantiveData = $trackingCandidate !== '';
        if (!$hasSubstantiveData) {
            foreach (['name', 'full_name', 'fullname', 'firstname', 'firstName', 'first_name', 'surname', 'lastName', 'last_name', 'middleName', 'idNumber', 'nin', 'dob', 'birthdate', 'date_of_birth', 'dateOfBirth'] as $subKey) {
                $val = $pickNonEmpty([
                    $deepResp[$subKey] ?? null,
                    $nested[$subKey] ?? null,
                    $decoded[$subKey] ?? null,
                ]);
                if ($val !== '') {
                    $hasSubstantiveData = true;
                    break;
                }
            }
        }

        if ($code === 401 || $code === 403) {
            return [
                'success' => false,
                'code' => $code,
                'status' => 'pending',
                'pending' => true,
                'message' => 'TheGreenDome authentication error while polling status.',
                'raw' => $decoded,
            ];
        }

        $hasDocumentPayload = false;
        foreach (['pdf_base64', 'report_pdf_base64', 'premium_slip_base64', 'slip_pdf_base64', 'certificate_base64', 'publication_base64', 'pdf_url', 'slip_url', 'report_url', 'document_url', 'file_url', 'download_url'] as $docKey) {
            if (!empty($deepResp[$docKey]) && is_string($deepResp[$docKey])) {
                $hasDocumentPayload = true;
                break;
            }
            if (!empty($nested[$docKey]) && is_string($nested[$docKey])) {
                $hasDocumentPayload = true;
                break;
            }
            if (!empty($decoded[$docKey]) && is_string($decoded[$docKey])) {
                $hasDocumentPayload = true;
                break;
            }
        }

        // Preserve provider_refunded strictly without coercing missing values (keeps provider refund status separate from HAMBAK wallet refund)
        $providerRefunded = null;
        if (array_key_exists('refunded', $decoded)) {
            $rawRefVal = $decoded['refunded'];
            if (is_bool($rawRefVal)) {
                $providerRefunded = $rawRefVal;
            } elseif (is_int($rawRefVal) && ($rawRefVal === 0 || $rawRefVal === 1)) {
                $providerRefunded = $rawRefVal === 1;
            } elseif (is_string($rawRefVal) && in_array(strtolower(trim($rawRefVal)), ['true', 'false', '1', '0'], true)) {
                $providerRefunded = filter_var($rawRefVal, FILTER_VALIDATE_BOOLEAN);
            }
        }

        // Official docs: for IPE check (/ipe/ipe-webhook.php), status "error" indicates a temporary problem — check again later.
        $isIpeTemporaryError = $statusEndpoint === '/ipe/ipe-webhook.php' && $rawStatus === 'error' && $providerRefunded !== true;

        $isMissingRequestLookupMsg = preg_match('/\b(no validation request found|no ipe request found|personalization not found)\b/i', $msgLower) === 1;
        $isExplicitTerminalFailure = !$isIpeTemporaryError && (
            $providerRefunded === true
            || in_array($rawStatus, ['failed', 'rejected', 'declined', 'cancelled', 'canceled', 'invalid'], true)
            || (($decoded['success'] ?? null) === false && $code !== 404 && $rawStatus !== 'not_found' && !$isMissingRequestLookupMsg)
            || ($rawStatus === 'error' && preg_match('/\b(rejected|declined|failed|invalid|invalid nin|invalid tracking|cannot process)\b/i', $msgLower) === 1)
        );

        // Only treat as lookup_not_found when the provider did NOT explicitly report a terminal failure/refund.
        // TheGreenDome returns HTTP 200 {"status":"failed","refunded":true,"response":"No record found."} for failed validations.
        $isNotFoundLookup = !$isExplicitTerminalFailure && (
            $code === 404
            || $rawStatus === 'not_found'
            || preg_match('/\b(no record found|record not found|not found|does not exist|no matching record|no validation request found|no ipe request found|personalization not found)\b/i', $msgLower) === 1
        );

        $isPending = !$isExplicitTerminalFailure && (
            !empty($decoded['pending'])
            || !empty($nested['pending'])
            || in_array($rawStatus, ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'waiting', 'in_review'], true)
            || preg_match('/pending|processing|queued|in\s*progress|not ready|saved|not available at the moment|please check back later|check back later|try again later/i', $msgLower) === 1
        );

        $isFailed = !$isPending && !$isIpeTemporaryError && !$isNotFoundLookup && !$hasDocumentPayload && $isExplicitTerminalFailure;

        $isCompleted = !$isPending && !$isFailed && !$isNotFoundLookup && $code >= 200 && $code < 300 && (
            in_array($rawStatus, ['completed', 'complete', 'cleared', 'validated', 'verified', 'successful', 'ready', 'done', 'delivered', 'approved'], true)
            || $hasDocumentPayload
            || ($rawStatus === 'success' && (
                !empty($nested)
                || $hasSubstantiveData
                || preg_match('/\b(cleared|completed|verified|validated|retrieved|updated|synchroni[sz]ed|success)\b/i', $msgLower) === 1
            ))
        );

        $mappedStatus = $isCompleted ? 'completed' : ($isFailed ? 'failed' : 'pending');
        $enrichedData = $nested ?: $decoded;
        // Preserve top-level validation, photo, and document/slip fields from /validation/check.php and /personalization_check.php alongside nested data
        foreach ([
            'name', 'dob', 'tracking_id', 'response', 'reply', 'nin',
            'photo', 'base64Image', 'base64_image', 'photo_base64', 'image', 'picture', 'passport', 'passport_photo', 'avatar', 'face', 'img',
            'photo_url', 'image_url', 'passport_url', 'picture_url', 'avatar_url',
            'pdf_base64', 'report_pdf_base64', 'premium_slip_base64', 'slip_pdf_base64', 'certificate_base64', 'publication_base64',
            'pdf_url', 'slip_url', 'report_url', 'document_url', 'file_url', 'download_url', 'doc_url',
        ] as $topKey) {
            if (array_key_exists($topKey, $decoded) && !array_key_exists($topKey, $enrichedData) && (is_scalar($decoded[$topKey]) || $decoded[$topKey] === null)) {
                $enrichedData[$topKey] = $decoded[$topKey];
            }
        }
        // Strictly parse "FULL NAME : DD-MM-YYYY" format when name/dob are missing top-level
        if (empty($enrichedData['name']) || empty($enrichedData['dob'])) {
            $summaryCandidate = is_string($enrichedData['reply'] ?? null) && trim($enrichedData['reply']) !== ''
                ? trim($enrichedData['reply'])
                : (is_string($enrichedData['response'] ?? null) ? trim($enrichedData['response']) : '');
            if ($summaryCandidate !== '' && preg_match('/^([A-Za-z][A-Za-z\s\-\'\.]{2,90}?)\s*:\s*(\d{2}[-\/]\d{2}[-\/]\d{4}|\d{4}[-\/]\d{2}[-\/]\d{2})\s*$/', $summaryCandidate, $nm)) {
                if (empty($enrichedData['name'])) {
                    $enrichedData['name'] = trim($nm[1]);
                }
                if (empty($enrichedData['dob'])) {
                    $enrichedData['dob'] = trim($nm[2]);
                }
            }
        }

        $providerService = null;
        if (isset($decoded['service']) && is_string($decoded['service']) && trim($decoded['service']) !== '') {
            $providerService = trim($decoded['service']);
            if (!array_key_exists('service', $enrichedData)) {
                $enrichedData['service'] = $providerService;
            }
        }

        return [
            'success' => $isCompleted,
            'code' => $code,
            'status' => $mappedStatus,
            'pending' => $mappedStatus === 'pending',
            'lookup_not_found' => $isNotFoundLookup && !$isCompleted && !$isFailed,
            'provider_status' => $rawStatus !== '' ? $rawStatus : ($isNotFoundLookup ? 'not_found' : $mappedStatus),
            'provider_service' => $providerService,
            'provider_refunded' => $providerRefunded,
            'provider_transaction_id' => $reportId !== '' ? $reportId : null,
            'message' => $msg !== '' ? $msg : ($isCompleted ? 'Your request has been completed.' : ($isFailed ? 'Request could not be completed.' : 'Your request is being processed. Please check back shortly.')),
            'data' => $enrichedData,
            'raw' => $decoded,
        ];
    }

    private function resolveEndpoint(string $endpoint, array $payload = []): string
    {
        $serviceKey = strtolower(trim((string)($payload['service_key'] ?? '')));
        if ($serviceKey !== '') {
            if ($serviceKey === 'bvn_full' || $serviceKey === 'bvnfull') {
                return '/bvnfull/';
            }
            if (str_starts_with($serviceKey, 'bvn_') && $serviceKey !== 'bvn_retrieval') {
                return '/bvn/';
            }
            if (str_starts_with($serviceKey, 'nin_') && !in_array($serviceKey, ['nin_validation', 'nin_personalization', 'nin_personalization_2', 'nin_express_personalization'], true)) {
                return '/nin/';
            }
            if ($serviceKey === 'vnin_verification') {
                return '/nin/';
            }
            if (str_starts_with($serviceKey, 'phone_')) {
                return '/phone/';
            }
            if (str_starts_with($serviceKey, 'demo_')) {
                return '/demographic/';
            }
            if ($serviceKey === 'ipe_clearance' || $serviceKey === 'ipe') {
                return '/ipe/';
            }
            if ($serviceKey === 'nin_validation' || $serviceKey === 'validation') {
                return '/validation/';
            }
            // Check Express Personalization strictly BEFORE Regular Personalization so they never cross-route
            if (in_array($serviceKey, ['express_personalization', 'nin_express_personalization', 'expresspersonalization'], true)) {
                return '/expresspersonalization/';
            }
            if (in_array($serviceKey, ['personalization', 'personalization_2', 'nin_personalization', 'nin_personalization_2'], true)) {
                return '/personalization/';
            }
        }

        $ep = strtolower(trim($endpoint));
        if (str_contains($ep, 'ipe-webhook')) {
            return '/ipe/ipe-webhook.php';
        }
        if (str_contains($ep, 'val-webhook') || str_contains($ep, '/validation/check.php')) {
            return '/validation/check.php';
        }
        if (str_contains($ep, 'personalization_check')) {
            return '/personalization/personalization_check.php';
        }
        if (str_contains($ep, 'ipe')) {
            return '/ipe/';
        }
        if (str_contains($ep, 'validation')) {
            return '/validation/';
        }
        if (str_contains($ep, 'expresspersonalization') || str_contains($ep, 'express_personalization')) {
            return '/expresspersonalization/';
        }
        if (str_contains($ep, 'personalization')) {
            return '/personalization/';
        }
        if (str_contains($ep, 'bvnfull') || str_contains($ep, 'bvn_full')) {
            return '/bvnfull/';
        }
        if (str_contains($ep, 'bvn')) {
            return '/bvn/';
        }
        if (str_contains($ep, 'phone')) {
            return '/phone/';
        }
        if (str_contains($ep, 'demo')) {
            return '/demographic/';
        }
        return '/nin/';
    }

    private function buildPayload(string $resolvedEndpoint, array $payload): array
    {
        $cleanDigits = static fn (mixed $v): string => preg_replace('/\D/', '', (string)($v ?? '')) ?? '';

        return match ($resolvedEndpoint) {
            '/bvn/', '/bvnfull/' => [
                'number' => $cleanDigits($payload['number'] ?? $payload['bvn'] ?? $payload['search_value'] ?? ''),
            ],
            '/nin/' => [
                'number' => strtolower((string)($payload['service_key'] ?? '')) === 'vnin_verification'
                    ? (preg_replace('/[^A-Za-z0-9]/', '', (string)($payload['number'] ?? $payload['nin'] ?? $payload['vnin'] ?? $payload['search_value'] ?? '')) ?? '')
                    : $cleanDigits($payload['number'] ?? $payload['nin'] ?? $payload['vnin'] ?? $payload['search_value'] ?? ''),
            ],
            '/phone/' => [
                'number' => $this->normalizeNigerianPhone((string)($payload['number'] ?? $payload['phone'] ?? $payload['phone_number'] ?? $payload['telephoneno'] ?? $payload['search_value'] ?? '')),
            ],
            '/demographic/' => [
                'firstName' => trim((string)($payload['firstName'] ?? $payload['firstname'] ?? $payload['first_name'] ?? '')),
                'lastName' => trim((string)($payload['lastName'] ?? $payload['lastname'] ?? $payload['surname'] ?? $payload['last_name'] ?? '')),
                'gender' => $this->normalizeGender((string)($payload['gender'] ?? '')),
                'dob' => $this->normalizeDobToDmy((string)($payload['dob'] ?? $payload['birthdate'] ?? '')),
            ],
            '/ipe/', '/ipe/ipe-webhook.php', '/personalization/', '/expresspersonalization/', '/personalization/personalization_check.php' => [
                'tracking_id' => trim((string)($payload['tracking_id'] ?? $payload['ticket_id'] ?? $payload['reference'] ?? '')),
            ],
            '/validation/', '/validation/check.php' => [
                'nin' => $cleanDigits($payload['nin'] ?? $payload['number'] ?? $payload['search_value'] ?? ''),
            ],
            default => [
                'number' => $cleanDigits($payload['number'] ?? $payload['nin'] ?? $payload['search_value'] ?? ''),
            ],
        };
    }

    private function validateRequestPayload(string $endpoint, array $body): ?string
    {
        return match ($endpoint) {
            '/bvn/', '/bvnfull/' => strlen((string)($body['number'] ?? '')) === 11 ? null : 'A valid 11-digit BVN is required.',
            '/nin/' => strlen((string)($body['number'] ?? '')) >= 11 ? null : 'A valid 11-digit NIN or VNIN is required.',
            '/phone/' => strlen((string)($body['number'] ?? '')) >= 10 ? null : 'A valid Nigerian phone number is required.',
            '/demographic/' => (
                trim((string)($body['firstName'] ?? '')) === ''
                || trim((string)($body['lastName'] ?? '')) === ''
                || !in_array($body['gender'] ?? '', ['m', 'f'], true)
                || !preg_match('/^\d{2}-\d{2}-\d{4}$/', (string)($body['dob'] ?? ''))
            ) ? 'First name, last name, gender (m/f), and date of birth (DD-MM-YYYY) are required for demographic search.' : null,
            '/ipe/', '/ipe/ipe-webhook.php', '/personalization/', '/expresspersonalization/', '/personalization/personalization_check.php' => (
                trim((string)($body['tracking_id'] ?? '')) !== ''
                && preg_match('/^[A-Za-z0-9\-_]{5,60}$/', trim((string)($body['tracking_id'] ?? ''))) === 1
            )
                ? null
                : 'A single valid tracking ID (5–60 alphanumeric characters) is required per upstream request.',
            '/validation/', '/validation/check.php' => strlen((string)($body['nin'] ?? '')) === 11
                ? null
                : 'A valid 11-digit NIN is required.',
            default => null,
        };
    }

    private function normalizeNigerianPhone(string $raw): string
    {
        $digits = preg_replace('/\D/', '', $raw) ?? '';
        if (str_starts_with($digits, '234') && strlen($digits) === 13) {
            return '0' . substr($digits, 3);
        }
        return $digits;
    }

    private function normalizeGender(string $raw): string
    {
        $g = strtolower(trim($raw));
        return ($g === 'f' || $g === 'female') ? 'f' : (($g === 'm' || $g === 'male') ? 'm' : '');
    }

    /**
     * Converts YYYY-MM-DD (or DD/MM/YYYY) into TheGreenDome's documented DD-MM-YYYY format.
     */
    private function normalizeDobToDmy(string $raw): string
    {
        $val = trim($raw);
        if ($val === '') {
            return '';
        }
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $val, $m) === 1) {
            return "{$m[3]}-{$m[2]}-{$m[1]}";
        }
        if (preg_match('/^(\d{2})-(\d{2})-(\d{4})$/', $val) === 1) {
            return $val;
        }
        if (preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/', $val, $m) === 1) {
            return "{$m[1]}-{$m[2]}-{$m[3]}";
        }
        $ts = strtotime($val);
        return $ts !== false ? date('d-m-Y', $ts) : $val;
    }

    private function resolveReportedCost(array $decoded, string $endpoint): ?float
    {
        $rawPrice = $decoded['price'] ?? $decoded['cost'] ?? $decoded['amount'] ?? null;
        if ($rawPrice !== null && $rawPrice !== '' && is_numeric($rawPrice) && (float)$rawPrice > 0) {
            return round((float)$rawPrice, 2);
        }
        if ($endpoint === '/expresspersonalization/') {
            $cfgCost = $this->getConfiguredExpressWholesaleCost();
            return $cfgCost > 0 ? $cfgCost : null;
        }
        return isset(self::SERVICE_COSTS[$endpoint]) && self::SERVICE_COSTS[$endpoint] > 0
            ? (float)self::SERVICE_COSTS[$endpoint]
            : null;
    }

    /**
     * Reads any admin-confirmed positive wholesale cost for TheGreenDome Express Personalization
     * from DB mappings/catalogue so activation works immediately once tariff is confirmed.
     */
    private function getConfiguredExpressWholesaleCost(): float
    {
        $staticCost = (float)(self::SERVICE_COSTS['/expresspersonalization/'] ?? 0.0);
        if ($staticCost > 0.0) {
            return $staticCost;
        }
        try {
            $psm = $this->db->fetchOne(
                'SELECT wholesale_cost FROM provider_service_mappings
                 WHERE LOWER(provider_id) = "thegreendome"
                   AND service_key IN ("nin_express_personalization", "express_personalization")
                   AND is_active = 1
                   AND wholesale_cost > 0
                 ORDER BY wholesale_cost DESC LIMIT 1'
            );
            if ($psm && is_numeric($psm['wholesale_cost'] ?? null) && (float)$psm['wholesale_cost'] > 0) {
                return round((float)$psm['wholesale_cost'], 2);
            }
            $cat = $this->db->fetchOne(
                'SELECT wholesale_cost FROM service_catalogue
                 WHERE LOWER(provider_id) = "thegreendome"
                   AND service_key IN ("nin_express_personalization", "express_personalization")
                   AND is_active = 1
                   AND wholesale_cost > 0
                 LIMIT 1'
            );
            if ($cat && is_numeric($cat['wholesale_cost'] ?? null) && (float)$cat['wholesale_cost'] > 0) {
                return round((float)$cat['wholesale_cost'], 2);
            }
        } catch (Throwable) {
        }
        return 0.0;
    }

    private function executeJsonPost(string $endpoint, array $body, string $reference, int $timeout, bool $retryOnTransient = false): array
    {
        $ep = '/' . ltrim($endpoint, '/');
        $url = $this->baseUrl . $ep;
        $maxAttempts = $retryOnTransient ? 2 : 1;

        for ($attempt = 1; $attempt <= $maxAttempts; $attempt++) {
            $start = microtime(true);

            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                CURLOPT_HTTPHEADER => [
                    'Accept: application/json',
                    'Content-Type: application/json',
                    'Authorization: Bearer ' . $this->apiKey,
                    'User-Agent: HambakTech-Platform/1.0',
                ],
                CURLOPT_CONNECTTIMEOUT => min(10, max(3, (int)floor($timeout / 2))),
                CURLOPT_TIMEOUT => $timeout,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_FOLLOWLOCATION => false,
            ]);

            $raw = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $contentType = strtolower(trim((string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE)));
            $errno = curl_errno($ch);
            $err = curl_error($ch);
            curl_close($ch);
            $latencyMs = (int)round((microtime(true) - $start) * 1000);

            $responseMeta = [
                'provider' => 'thegreendome',
                'endpoint' => $ep,
                'http_status' => $code,
                'content_type' => $contentType,
                'latency_ms' => $latencyMs,
                'curl_errno' => $errno,
                'reference' => $reference,
            ];

            $this->logTransaction(
                $ep,
                'POST',
                $body,
                $raw === false ? "cURL errno {$errno}: {$err}" : (string)$raw,
                $code,
                $latencyMs,
                $reference
            );

            if ($raw === false) {
                $preConnectErrnos = [
                    CURLE_COULDNT_RESOLVE_PROXY,
                    CURLE_COULDNT_RESOLVE_HOST,
                    CURLE_COULDNT_CONNECT,
                    CURLE_SSL_CONNECT_ERROR,
                ];
                $isPreConnect = in_array($errno, $preConnectErrnos, true);
                if ($attempt < $maxAttempts) {
                    usleep(250000);
                    continue;
                }
                $diag = "TheGreenDome connection error (cURL {$errno}) on {$ep}: {$err}";
                Security::logPrivateError('TheGreenDomeGateway', $diag, $responseMeta);
                return [
                    'transport_error' => true,
                    'upstream_failed_text' => false,
                    'invalid_json' => false,
                    'upstream_unavailable' => true,
                    'uncertain_outcome' => !$isPreConnect,
                    'failure_stage' => $isPreConnect ? 'transport_pre_connect' : 'transport_curl_ambiguous',
                    'curl_errno' => $errno,
                    'code' => $errno === CURLE_OPERATION_TIMEDOUT ? 504 : 502,
                    'latency_ms' => $latencyMs,
                    'error_message' => $isPreConnect ? Security::ERR_SERVICE_UNAVAILABLE : Security::ERR_COMM_UNKNOWN,
                    'diagnostic_message' => $diag,
                    'response_meta' => $responseMeta,
                    'raw_body' => $err,
                    'decoded' => null,
                ];
            }

            $rawStr = trim((string)$raw);
            $directDecodeErr = 'No error';
            if ($rawStr !== '') {
                json_decode($rawStr, true);
                $directDecodeErr = json_last_error_msg();
            }
            $decoded = $this->extractJsonPayload($rawStr);

            if (!is_array($decoded)) {
                $isHtml = preg_match('/<!doctype\s+html|<html\b|<head\b|<body\b/i', $rawStr) === 1 || str_contains($contentType, 'text/html');
                $isPlainUpstreamOutage = preg_match('/connection\s+failed|sqlstate|too\s+many\s+connections|server\s+has\s+gone\s+away|service\s+unavailable|bad\s+gateway|gateway\s+time-?out/i', $rawStr) === 1;
                $isEndpointMissingHtml = ($code === 404 || $code === 405) && $isHtml;
                $isJsonContentType = str_contains($contentType, 'application/json');
                if ($attempt < $maxAttempts && !$isEndpointMissingHtml) {
                    usleep(250000);
                    continue;
                }
                $stage = $rawStr === ''
                    ? 'empty_body'
                    : ($isEndpointMissingHtml
                        ? 'endpoint_not_found_html'
                        : ($isPlainUpstreamOutage && $isJsonContentType && $code === 200
                            ? 'malformed_json_with_db_hint'
                            : ($isPlainUpstreamOutage ? 'upstream_application_db' : ($isHtml ? 'unexpected_html' : 'invalid_json'))));
                $isUncertain = !$isEndpointMissingHtml && !in_array($code, [401, 403, 405, 422], true);
                $diag = sprintf(
                    'TheGreenDome %s on %s (HTTP %d, Content-Type: %s, len=%d, json_err=%s)',
                    $stage,
                    $ep,
                    $code,
                    $contentType !== '' ? $contentType : 'none',
                    strlen($rawStr),
                    $directDecodeErr
                );
                Security::logPrivateError('TheGreenDomeGateway', $diag, $responseMeta);
                return [
                    'transport_error' => false,
                    'upstream_failed_text' => $isPlainUpstreamOutage,
                    'invalid_json' => !$isPlainUpstreamOutage || $stage === 'malformed_json_with_db_hint',
                    'upstream_unavailable' => true,
                    'uncertain_outcome' => $isUncertain,
                    'failure_stage' => $stage,
                    'curl_errno' => $errno,
                    'code' => $code >= 400 ? $code : 502,
                    'latency_ms' => $latencyMs,
                    'error_message' => $isUncertain ? Security::ERR_COMM_UNKNOWN : Security::ERR_SERVICE_UNAVAILABLE,
                    'diagnostic_message' => $diag,
                    'response_meta' => $responseMeta,
                    'raw_body' => $rawStr,
                    'decoded' => null,
                ];
            }

            $decodedErrText = (string)($decoded['message'] ?? $decoded['error'] ?? '');
            $isExplicitNoCharge503 = $code === 503
                && strtolower((string)($decoded['status'] ?? '')) !== 'success'
                && preg_match('/not\s+(?:been\s+)?charged|no\s+charge|zero\s+charge/i', $decodedErrText) === 1;
            if ($isExplicitNoCharge503) {
                $diag = "TheGreenDome confirmed HTTP 503 no-charge unavailability on {$ep}: " . mb_substr($decodedErrText, 0, 180);
                Security::logPrivateError('TheGreenDomeGateway', $diag, $responseMeta);
                return [
                    'transport_error' => false,
                    'upstream_failed_text' => true,
                    'invalid_json' => false,
                    'upstream_unavailable' => true,
                    'confirmed_no_charge' => true,
                    'uncertain_outcome' => false,
                    'failure_stage' => 'upstream_503_no_charge',
                    'curl_errno' => $errno,
                    'code' => 503,
                    'latency_ms' => $latencyMs,
                    'error_message' => Security::ERR_SERVICE_UNAVAILABLE,
                    'diagnostic_message' => $diag,
                    'response_meta' => $responseMeta,
                    'raw_body' => $rawStr,
                    'decoded' => $decoded,
                ];
            }
            if (preg_match('/connection\s+failed|sqlstate|too\s+many\s+connections|server\s+has\s+gone\s+away|temporarily\s+unavailable/i', $decodedErrText) === 1
                && strtolower((string)($decoded['status'] ?? '')) !== 'success') {
                if ($attempt < $maxAttempts) {
                    usleep(250000);
                    continue;
                }
                $diag = "TheGreenDome upstream DB/availability error on {$ep} (HTTP {$code}): " . mb_substr($decodedErrText, 0, 180);
                Security::logPrivateError('TheGreenDomeGateway', $diag, $responseMeta);
                return [
                    'transport_error' => false,
                    'upstream_failed_text' => true,
                    'invalid_json' => false,
                    'upstream_unavailable' => true,
                    'confirmed_no_charge' => false,
                    'uncertain_outcome' => $code >= 500 || $code === 200,
                    'failure_stage' => 'upstream_application_db',
                    'curl_errno' => $errno,
                    'code' => $code >= 400 ? $code : 503,
                    'latency_ms' => $latencyMs,
                    'error_message' => Security::ERR_SERVICE_UNAVAILABLE,
                    'diagnostic_message' => $diag,
                    'response_meta' => $responseMeta,
                    'raw_body' => $rawStr,
                    'decoded' => $decoded,
                ];
            }

            if ($code >= 500 && $attempt < $maxAttempts) {
                usleep(250000);
                continue;
            }

            return [
                'transport_error' => false,
                'upstream_failed_text' => false,
                'invalid_json' => false,
                'upstream_unavailable' => $code >= 500,
                'uncertain_outcome' => $code >= 500,
                'failure_stage' => $code >= 400 ? 'http_error' : 'ok',
                'curl_errno' => $errno,
                'code' => $code,
                'latency_ms' => $latencyMs,
                'error_message' => '',
                'diagnostic_message' => '',
                'response_meta' => $responseMeta,
                'raw_body' => $rawStr,
                'decoded' => $decoded,
            ];
        }

        return [
            'transport_error' => true,
            'upstream_failed_text' => false,
            'invalid_json' => false,
            'upstream_unavailable' => true,
            'uncertain_outcome' => true,
            'failure_stage' => 'transport_exhausted',
            'curl_errno' => 0,
            'code' => 503,
            'latency_ms' => 0,
            'error_message' => Security::ERR_COMM_UNKNOWN,
            'diagnostic_message' => "TheGreenDome gateway request exhausted retries on {$ep}.",
            'response_meta' => ['provider' => 'thegreendome', 'endpoint' => $ep, 'reference' => $reference],
            'raw_body' => '',
            'decoded' => null,
        ];
    }

    /**
     * Safely extracts JSON payloads even when upstream endpoints prepend HTML PHP warning lines.
     */
    private function extractJsonPayload(string $raw): ?array
    {
        $text = trim($raw);
        if ($text === '') {
            return null;
        }
        $direct = json_decode($text, true);
        if (is_array($direct)) {
            return $direct;
        }
        $len = strlen($text);
        for ($i = 0; $i < $len; $i++) {
            $ch = $text[$i];
            if ($ch !== '{' && $ch !== '[') {
                continue;
            }
            $open = $ch;
            $close = $ch === '{' ? '}' : ']';
            $depth = 0;
            $inStr = false;
            $escapeNext = false;
            for ($j = $i; $j < $len; $j++) {
                $c = $text[$j];
                if ($escapeNext) {
                    $escapeNext = false;
                    continue;
                }
                if ($c === '\\') {
                    if ($inStr) {
                        $escapeNext = true;
                    }
                    continue;
                }
                if ($c === '"') {
                    $inStr = !$inStr;
                    continue;
                }
                if ($inStr) {
                    continue;
                }
                if ($c === $open) {
                    $depth++;
                } elseif ($c === $close) {
                    $depth--;
                    if ($depth === 0) {
                        $candidate = substr($text, $i, $j - $i + 1);
                        $parsed = json_decode($candidate, true);
                        if (is_array($parsed)) {
                            return $parsed;
                        }
                        break;
                    }
                }
            }
        }
        return null;
    }

    private function logTransaction(
        string $endpoint,
        string $method,
        array $requestBody,
        ?string $responseBody,
        int $statusCode,
        int $latencyMs,
        ?string $reference
    ): void {
        try {
            $this->db->execute(
                'INSERT INTO provider_logs
                 (id, provider_id, endpoint, method, status_code, request_body, response_body, latency_ms, reference, created_at)
                 VALUES
                 (:id, "thegreendome", :endpoint, :method, :status, :req, :res, :latency, :ref, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'endpoint' => Security::sanitizeProviderUrl($endpoint),
                    'method' => $method,
                    'status' => $statusCode,
                    'req' => Security::sanitizeProviderLogPayload($requestBody, 4000),
                    'res' => Security::sanitizeProviderLogPayload($responseBody, 4000),
                    'latency' => $latencyMs,
                    'ref' => $reference,
                ]
            );
        } catch (Throwable $e) {
            error_log('[TheGreenDome Log Error]: ' . $e->getMessage());
        }
    }
}
