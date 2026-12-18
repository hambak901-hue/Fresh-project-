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
        '/nin/' => 90.00,
        '/phone/' => 80.00,
        '/demographic/' => 90.00,
        '/ipe/' => 295.00,
        '/ipe/ipe-webhook.php' => 0.00,
        '/validation/' => 350.00,
        '/validation/val-webhook.php' => 0.00,
        '/personalization/' => 140.00,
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
                'status_endpoint' => '/validation/val-webhook.php',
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
                'status_endpoint' => '/validation/val-webhook.php',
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
        ];
    }

    public static function getAdditionalMappingSpec(string $serviceKey): ?array
    {
        $specs = self::getAllAdditionalMappingSpecs();
        return $specs[strtolower(trim($serviceKey))] ?? null;
    }

    /**
     * Complete documented TheGreenDome Gateway tariff schedule (NGN per request).
     * Strictly limited to the 7 documented TheGreenDome services.
     *
     * @return array<string, array{endpoint: string, wholesale_cost: float, name: string}>
     */
    public static function getCatalogTariffs(): array
    {
        return [
            'bvn_v1' => ['endpoint' => '/bvn/', 'wholesale_cost' => 55.00, 'name' => 'BVN Verification'],
            'nin_v1' => ['endpoint' => '/nin/', 'wholesale_cost' => 90.00, 'name' => 'NIN Verification'],
            'phone_v1' => ['endpoint' => '/phone/', 'wholesale_cost' => 80.00, 'name' => 'Phone Verification'],
            'demo_v1' => ['endpoint' => '/demographic/', 'wholesale_cost' => 90.00, 'name' => 'Demographic Search'],
            'ipe_clearance' => ['endpoint' => '/ipe/', 'wholesale_cost' => 295.00, 'name' => 'IPE Clearance'],
            'validation' => ['endpoint' => '/validation/', 'wholesale_cost' => 350.00, 'name' => 'NIN Validation'],
            'nin_validation' => ['endpoint' => '/validation/', 'wholesale_cost' => 350.00, 'name' => 'NIN Validation'],
            'personalization' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization'],
            'nin_personalization' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization'],
            'personalization_2' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization 2'],
            'nin_personalization_2' => ['endpoint' => '/personalization/', 'wholesale_cost' => 140.00, 'name' => 'Personalization 2'],
        ];
    }

    public static function getStatusEndpointForService(?string $serviceKey): string
    {
        $sk = strtolower(trim((string)$serviceKey));
        return match ($sk) {
            'ipe_clearance', 'ipe' => '/ipe/ipe-webhook.php',
            'nin_validation', 'validation' => '/validation/val-webhook.php',
            default => '/personalization/personalization_check.php',
        };
    }

    /**
     * Health ping using documented FREE endpoints (IPE webhook primary, Validation webhook fallback).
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

        $probes = [
            ['/ipe/ipe-webhook.php', ['tracking_id' => 'PING_HEALTH_CHECK']],
            ['/validation/val-webhook.php', ['nin' => '00000000000']],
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

        $http = $this->executeJsonPost($resolvedEndpoint, $requestBody, $reference, $this->timeout);
        if (!empty($http['transport_error']) || !empty($http['upstream_failed_text']) || !empty($http['invalid_json'])) {
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'upstream_unavailable' => true,
                'code' => (int)($http['code'] ?: 503),
                'message' => $http['error_message'] ?: 'TheGreenDome verification service unavailable.',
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

        if ($code === 401 || $code === 403 || $code === 402 || $code === 400 || $code === 404 || $code >= 500 || ($code >= 200 && $code < 300 && $statusLower !== 'success' && empty($decoded['success']) && $resolvedEndpoint !== '/personalization/')) {
            $errMsg = trim((string)($decoded['message'] ?? $decoded['error'] ?? ''));
            if ($errMsg === '') {
                $errMsg = match ($code) {
                    401, 403 => 'Unauthorized – Invalid API key',
                    402 => 'Insufficient balance',
                    404 => 'No record found',
                    400 => 'Bad request',
                    default => "TheGreenDome returned HTTP {$code}",
                };
            }
            return [
                'status' => 'failed',
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'upstream_unavailable' => $code >= 500,
                'code' => $code >= 400 ? $code : 422,
                'message' => $errMsg,
                'reference' => $reportId !== '' ? $reportId : $reference,
                'raw_error' => $decoded,
                'raw' => $decoded,
            ];
        }

        // Asynchronous additional endpoints handled cleanly if routed via verify()
        if ($resolvedEndpoint === '/personalization/') {
            $trackingId = trim((string)($requestBody['tracking_id'] ?? ''));
            $price = $this->resolveReportedCost($decoded, $resolvedEndpoint);
            return [
                'status' => 'pending',
                'provider_status' => $statusLower !== '' ? $statusLower : 'pending',
                'success' => true,
                'accepted' => true,
                'pending' => true,
                'code' => $code,
                'message' => (string)($decoded['message'] ?? 'Personalization accepted'),
                'reference' => $trackingId !== '' ? $trackingId : ($reportId !== '' ? $reportId : $reference),
                'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                'provider_cost' => $price,
                'actual_cost_available' => $price !== null,
                'data' => array_merge(is_array($decoded['data'] ?? null) ? $decoded['data'] : [], [
                    'tracking_id' => $trackingId,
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

        $http = $this->executeJsonPost($resolvedEndpoint, $requestBody, $ref, $this->timeout);
        if (!empty($http['transport_error']) || !empty($http['upstream_failed_text']) || !empty($http['invalid_json'])) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'upstream_unavailable' => true,
                'status' => 'failed',
                'code' => (int)($http['code'] ?: 503),
                'message' => $http['error_message'] ?: 'TheGreenDome service gateway is temporarily unavailable.',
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

        $explicitSuccess = $decoded['success'] ?? null;
        $isHttpErr = $code < 200 || $code >= 300;
        $isRejected = $isHttpErr
            || $explicitSuccess === false
            || strtolower((string)$explicitSuccess) === 'false'
            || in_array($outerStatusLower, ['failed', 'error', 'rejected', 'declined', 'not_found'], true)
            || in_array($statusLower, ['failed', 'error', 'rejected', 'declined', 'not_found'], true);

        if ($isRejected) {
            $errMsg = $msg !== '' ? $msg : "TheGreenDome returned HTTP {$code}";
            $acceptedAndCharged = !$isHttpErr && ($price !== null && $price > 0 && $code === 200);
            return [
                'success' => false,
                'accepted' => $acceptedAndCharged,
                'pending' => false,
                'status' => 'failed',
                'code' => $code >= 400 ? $code : 422,
                'reference' => $reportId !== '' ? $reportId : $ref,
                'provider_transaction_id' => $reportId !== '' ? $reportId : null,
                'provider_cost' => $acceptedAndCharged ? $price : 0.0,
                'provider_refunded' => null,
                'message' => $errMsg,
                'raw' => $decoded,
            ];
        }

        if ($resolvedEndpoint === '/personalization/') {
            return [
                'success' => true,
                'accepted' => true,
                'pending' => true,
                'status' => 'pending',
                'provider_status' => $outerStatusLower !== '' ? $outerStatusLower : 'pending',
                'reference' => $provRefToStore,
                'provider_reference' => $provRefToStore,
                'provider_transaction_id' => $reportId !== '' ? $reportId : (string)($decoded['id'] ?? ''),
                'provider_cost' => $price ?? 140.00,
                'actual_cost_available' => $price !== null,
                'provider_refunded' => null,
                'message' => $msg !== '' ? $msg : 'Personalization accepted',
                'data' => array_merge($nested, ['id' => $decoded['id'] ?? null, 'tracking_id' => $lookupValue, 'pending' => true]),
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
     * - NIN Validation: /validation/val-webhook.php {"nin": "..."}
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
                'message' => 'TheGreenDome API key is not configured.',
                'raw' => null,
            ];
        }

        $sk = strtolower(trim((string)$serviceKey));
        $statusEndpoint = self::getStatusEndpointForService($sk);

        if ($statusEndpoint === '/validation/val-webhook.php') {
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

        $http = $this->executeJsonPost($statusEndpoint, $reqBody, $providerReference, $this->timeout, true);
        $decodedRaw = is_array($http['decoded'] ?? null) ? $http['decoded'] : null;
        $upstreamCfgMsg = strtolower(trim((string)($decodedRaw['message'] ?? '')));
        if ($statusEndpoint === '/personalization/personalization_check.php' && (((int)($http['code'] ?? 0) >= 500) || str_contains($upstreamCfgMsg, 's8v credentials') || str_contains($upstreamCfgMsg, 'service configuration error'))) {
            return [
                'success' => false,
                'code' => (int)($http['code'] ?: 500),
                'status' => 'pending',
                'pending' => true,
                'upstream_unavailable' => true,
                'message' => 'Personalization status checker returned upstream configuration error; order preserved as pending in queue.',
                'raw' => $decodedRaw ?? ($http['raw_body'] ?? null),
            ];
        }

        if (!empty($http['transport_error']) || !empty($http['upstream_failed_text']) || !empty($http['invalid_json'])) {
            return [
                'success' => false,
                'code' => (int)($http['code'] ?: 503),
                'status' => 'pending',
                'pending' => true,
                'upstream_unavailable' => true,
                'message' => $http['error_message'] ?: 'TheGreenDome status check temporarily unavailable.',
                'raw' => $http['raw_body'],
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
            foreach (['name', 'full_name', 'fullname', 'firstname', 'first_name', 'surname', 'last_name', 'dob', 'birthdate', 'date_of_birth'] as $subKey) {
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

        $isNotFoundLookup = $code === 404
            || $rawStatus === 'not_found'
            || preg_match('/\b(no record found|record not found|not found|does not exist|no matching record)\b/i', $msgLower) === 1;

        $isPending = !empty($decoded['pending'])
            || !empty($nested['pending'])
            || in_array($rawStatus, ['pending', 'processing', 'queued', 'submitted', 'in_progress', 'in-progress', 'inprogress', 'new', 'waiting', 'in_review'], true)
            || preg_match('/pending|processing|queued|in\s*progress|not ready|saved|not available at the moment|please check back later|check back later|try again later/i', $msgLower) === 1;

        $isFailed = !$isPending && !$isNotFoundLookup && !$hasDocumentPayload && (
            in_array($rawStatus, ['failed', 'rejected', 'declined', 'cancelled', 'canceled', 'invalid'], true)
            || (($decoded['success'] ?? null) === false && $code !== 404 && !str_contains($msgLower, 'not found'))
            || ($rawStatus === 'error' && preg_match('/\b(rejected|declined|failed|invalid|invalid nin|invalid tracking|cannot process)\b/i', $msgLower) === 1)
        );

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

        return [
            'success' => $isCompleted,
            'code' => $code,
            'status' => $mappedStatus,
            'pending' => $mappedStatus === 'pending',
            'lookup_not_found' => $isNotFoundLookup && !$isCompleted && !$isFailed,
            'provider_status' => $rawStatus !== '' ? $rawStatus : ($isNotFoundLookup ? 'not_found' : $mappedStatus),
            'provider_transaction_id' => $reportId !== '' ? $reportId : null,
            'message' => $msg !== '' ? $msg : ($isCompleted ? 'Request completed.' : ($isFailed ? 'Request failed.' : 'Request still pending.')),
            'data' => $nested ?: $decoded,
            'raw' => $decoded,
        ];
    }

    private function resolveEndpoint(string $endpoint, array $payload = []): string
    {
        $serviceKey = strtolower(trim((string)($payload['service_key'] ?? '')));
        if ($serviceKey !== '') {
            if (str_starts_with($serviceKey, 'bvn_') && $serviceKey !== 'bvn_retrieval') {
                return '/bvn/';
            }
            if (str_starts_with($serviceKey, 'nin_') && !in_array($serviceKey, ['nin_validation', 'nin_personalization', 'nin_personalization_2'], true)) {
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
            if (in_array($serviceKey, ['personalization', 'personalization_2', 'nin_personalization', 'nin_personalization_2'], true)) {
                return '/personalization/';
            }
        }

        $ep = strtolower(trim($endpoint));
        if (str_contains($ep, 'ipe-webhook')) {
            return '/ipe/ipe-webhook.php';
        }
        if (str_contains($ep, 'val-webhook')) {
            return '/validation/val-webhook.php';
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
        if (str_contains($ep, 'personalization')) {
            return '/personalization/';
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
            '/bvn/' => [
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
            '/ipe/', '/ipe/ipe-webhook.php', '/personalization/', '/personalization/personalization_check.php' => [
                'tracking_id' => trim((string)($payload['tracking_id'] ?? $payload['ticket_id'] ?? $payload['reference'] ?? '')),
            ],
            '/validation/', '/validation/val-webhook.php' => [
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
            '/bvn/' => strlen((string)($body['number'] ?? '')) === 11 ? null : 'A valid 11-digit BVN is required.',
            '/nin/' => strlen((string)($body['number'] ?? '')) >= 11 ? null : 'A valid 11-digit NIN or VNIN is required.',
            '/phone/' => strlen((string)($body['number'] ?? '')) >= 10 ? null : 'A valid Nigerian phone number is required.',
            '/demographic/' => (
                trim((string)($body['firstName'] ?? '')) === ''
                || trim((string)($body['lastName'] ?? '')) === ''
                || !in_array($body['gender'] ?? '', ['m', 'f'], true)
                || !preg_match('/^\d{2}-\d{2}-\d{4}$/', (string)($body['dob'] ?? ''))
            ) ? 'First name, last name, gender (m/f), and date of birth (DD-MM-YYYY) are required for demographic search.' : null,
            '/ipe/', '/ipe/ipe-webhook.php', '/personalization/', '/personalization/personalization_check.php' => (
                trim((string)($body['tracking_id'] ?? '')) !== ''
                && preg_match('/^[A-Za-z0-9\-_]{1,20}$/', trim((string)($body['tracking_id'] ?? ''))) === 1
            )
                ? null
                : 'A single valid tracking ID (1–20 alphanumeric characters) is required per upstream request.',
            '/validation/', '/validation/val-webhook.php' => strlen((string)($body['nin'] ?? '')) === 11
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
        return isset(self::SERVICE_COSTS[$endpoint]) && self::SERVICE_COSTS[$endpoint] > 0
            ? (float)self::SERVICE_COSTS[$endpoint]
            : null;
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
            $errno = curl_errno($ch);
            $err = curl_error($ch);
            curl_close($ch);
            $latencyMs = (int)round((microtime(true) - $start) * 1000);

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
                if ($attempt < $maxAttempts) {
                    usleep(250000);
                    continue;
                }
                return [
                    'transport_error' => true,
                    'upstream_failed_text' => false,
                    'invalid_json' => false,
                    'upstream_unavailable' => true,
                    'failure_stage' => 'transport_curl',
                    'curl_errno' => $errno,
                    'code' => 502,
                    'latency_ms' => $latencyMs,
                    'error_message' => "TheGreenDome connection error (cURL {$errno}): " . $err,
                    'raw_body' => $err,
                    'decoded' => null,
                ];
            }

            $rawStr = trim((string)$raw);
            $decoded = $this->extractJsonPayload($rawStr);

            if (!is_array($decoded)) {
                $isPlainUpstreamOutage = preg_match('/connection\s+failed|sqlstate|too\s+many\s+connections|server\s+has\s+gone\s+away|service\s+unavailable|bad\s+gateway|gateway\s+time-?out/i', $rawStr) === 1;
                if ($attempt < $maxAttempts) {
                    usleep(250000);
                    continue;
                }
                if ($isPlainUpstreamOutage) {
                    return [
                        'transport_error' => false,
                        'upstream_failed_text' => true,
                        'invalid_json' => false,
                        'upstream_unavailable' => true,
                        'failure_stage' => 'upstream_application_db',
                        'curl_errno' => $errno,
                        'code' => $code >= 400 ? $code : 503,
                        'latency_ms' => $latencyMs,
                        'error_message' => 'TheGreenDome gateway upstream error: ' . mb_substr($rawStr, 0, 180),
                        'raw_body' => $rawStr,
                        'decoded' => null,
                    ];
                }
                return [
                    'transport_error' => false,
                    'upstream_failed_text' => false,
                    'invalid_json' => true,
                    'upstream_unavailable' => true,
                    'failure_stage' => 'invalid_json',
                    'curl_errno' => $errno,
                    'code' => $code >= 400 ? $code : 502,
                    'latency_ms' => $latencyMs,
                    'error_message' => 'Invalid non-JSON response received from TheGreenDome gateway.',
                    'raw_body' => $rawStr,
                    'decoded' => null,
                ];
            }

            $decodedErrText = (string)($decoded['message'] ?? $decoded['error'] ?? '');
            if (preg_match('/connection\s+failed|sqlstate|too\s+many\s+connections|server\s+has\s+gone\s+away|temporarily\s+unavailable/i', $decodedErrText) === 1
                && strtolower((string)($decoded['status'] ?? '')) !== 'success') {
                if ($attempt < $maxAttempts) {
                    usleep(250000);
                    continue;
                }
                return [
                    'transport_error' => false,
                    'upstream_failed_text' => true,
                    'invalid_json' => false,
                    'upstream_unavailable' => true,
                    'failure_stage' => 'upstream_application_db',
                    'curl_errno' => $errno,
                    'code' => $code >= 400 ? $code : 503,
                    'latency_ms' => $latencyMs,
                    'error_message' => $decodedErrText !== '' ? $decodedErrText : 'TheGreenDome upstream connection failure.',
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
                'failure_stage' => $code >= 400 ? 'http_error' : 'ok',
                'curl_errno' => $errno,
                'code' => $code,
                'latency_ms' => $latencyMs,
                'error_message' => '',
                'raw_body' => $rawStr,
                'decoded' => $decoded,
            ];
        }

        return [
            'transport_error' => true,
            'upstream_failed_text' => false,
            'invalid_json' => false,
            'upstream_unavailable' => true,
            'failure_stage' => 'transport_exhausted',
            'curl_errno' => 0,
            'code' => 503,
            'latency_ms' => 0,
            'error_message' => 'TheGreenDome gateway request exhausted retries.',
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
