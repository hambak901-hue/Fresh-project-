<?php
/**
 * @file VeripineAdapter.php
 * Official Veripine Identity Verification Adapter (HambakTech\Adapters\Verification)
 */

declare(strict_types=1);

namespace HambakTech\Adapters\Verification;

use HambakTech\Core\Database;
use HambakTech\Core\Security;
use HambakTech\Services\IdentityNormalizationService;
use Throwable;

class VeripineAdapter implements VerificationAdapterInterface
{
    private string $baseUrl;
    private string $apiKey;
    private int $timeout;
    private Database $db;

    public function __construct(?string $baseUrl = null, ?string $apiKey = null, int $timeout = 30)
    {
        $this->db = Database::getInstance();
        $configFile = __DIR__ . '/../../config/config.php';
        $config = file_exists($configFile) ? require $configFile : [];
        $cfg = $config['providers']['veripine'] ?? [];

        $dbRow = null;
        try {
            $dbRow = $this->db->fetchOne('SELECT base_url, api_key, timeout_seconds FROM providers WHERE id = "veripine"');
        } catch (Throwable) {
        }

        $envUrl = getenv('VERIPINE_BASE_URL') ?: '';
        $envKey = getenv('VERIPINE_API_KEY') ?: '';
        $rawDbUrl = !empty($dbRow['base_url']) ? trim((string)$dbRow['base_url']) : '';
        $dbUrl = ($rawDbUrl !== '' && !str_contains($rawDbUrl, 'api.example.com') && !str_contains($rawDbUrl, 'api.veripine.com'))
            ? $rawDbUrl
            : '';
        $dbKey = !empty($dbRow['api_key']) ? (string)$dbRow['api_key'] : '';

        $resolvedUrl = $baseUrl ?: ($dbUrl ?: ($envUrl ?: ($cfg['base_url'] ?? 'https://veripine.com/api')));
        $cleanVpUrl = rtrim($resolvedUrl, '/');
        if ($cleanVpUrl !== '' && !str_ends_with(strtolower($cleanVpUrl), '/api')) {
            $cleanVpUrl .= '/api';
        }
        $this->baseUrl = $cleanVpUrl ?: 'https://veripine.com/api';
        $this->apiKey = $apiKey ?: ($dbKey ?: ($envKey ?: (string)($cfg['api_key'] ?? '')));
        $this->timeout = min(25, max(10, (int)($timeout ?: ($dbRow['timeout_seconds'] ?? ($cfg['timeout'] ?? 20)))));
    }

    public function getName(): string
    {
        return 'veripine';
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
            'x-api-key: ' . $this->apiKey,
            'Accept: application/json',
        ];
    }

    public function checkBalance(): array
    {
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'status' => 'unconfigured',
                'balance' => 0.0,
                'latency_ms' => 0,
                'message' => 'Veripine API key is not configured.',
            ];
        }

        $url = $this->baseUrl . '/balance';
        $start = microtime(true);
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => [
                'Accept: application/json',
                'Content-Type: application/json',
                'x-api-key: ' . $this->apiKey,
            ],
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_TIMEOUT => min($this->timeout, 15),
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $raw = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        $latencyMs = (int)round((microtime(true) - $start) * 1000);

        if ($raw === false) {
            return [
                'success' => false,
                'status' => 'error',
                'balance' => 0.0,
                'latency_ms' => $latencyMs,
                'message' => 'Veripine connection error: ' . $err,
            ];
        }

        $decoded = json_decode((string)$raw, true);
        $this->logTransaction('/balance', 'GET', ['check' => 'balance'], (string)$raw, $code, $latencyMs, 'VP_BAL_' . time());

        if ($code >= 200 && $code < 300 && is_array($decoded) && strtolower((string)($decoded['status'] ?? '')) === 'success') {
            $bal = (float)($decoded['data']['balance'] ?? ($decoded['balance'] ?? 0));
            return [
                'success' => true,
                'status' => 'operational',
                'balance' => $bal,
                'currency' => 'NGN',
                'latency_ms' => $latencyMs,
                'message' => 'Veripine gateway connected and operational.',
                'raw' => $decoded,
            ];
        }

        $msg = is_array($decoded) ? ($decoded['message'] ?? $decoded['error'] ?? "HTTP {$code}") : "HTTP {$code}";
        return [
            'success' => false,
            'status' => 'error',
            'balance' => 0.0,
            'latency_ms' => $latencyMs,
            'message' => "Veripine error: {$msg}",
        ];
    }

    public function ping(): array
    {
        $res = $this->checkBalance();
        return [
            'provider' => 'veripine',
            'status' => !empty($res['success']) ? 'operational' : ($res['status'] ?? 'error'),
            'balance' => $res['balance'] ?? 0.0,
            'latency_ms' => $res['latency_ms'] ?? 0,
            'message' => $res['message'] ?? '',
            'timestamp' => date('c'),
        ];
    }

    public function verify(string $endpoint, array $payload): array
    {
        $reference = (string)($payload['reference'] ?? ('VP_' . strtoupper(bin2hex(random_bytes(6)))));

        if (!$this->hasCredentials()) {
            return [
                'status' => 'failed',
                'success' => false,
                'code' => 503,
                'message' => 'Veripine API key (VERIPINE_API_KEY) is not configured.',
                'reference' => $reference,
            ];
        }

        $resolvedEndpoint = $this->resolveEndpoint($endpoint);
        $requestBody = $this->buildPayload($resolvedEndpoint, $payload);

        $url = $this->baseUrl . $resolvedEndpoint;
        $start = microtime(true);
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($requestBody),
            CURLOPT_HTTPHEADER => [
                'Accept: application/json',
                'Content-Type: application/json',
                'x-api-key: ' . $this->apiKey,
            ],
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_TIMEOUT => $this->timeout,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $raw = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErrno = curl_errno($ch);
        $err = curl_error($ch);
        curl_close($ch);
        $latencyMs = (int)round((microtime(true) - $start) * 1000);

        $this->logTransaction($resolvedEndpoint, 'POST', $requestBody, $raw === false ? $err : (string)$raw, $code, $latencyMs, $reference);

        $preConnectErrnos = [
            CURLE_COULDNT_RESOLVE_HOST,
            CURLE_COULDNT_CONNECT,
            CURLE_SSL_CONNECT_ERROR,
        ];
        if ($raw === false) {
            $isPreConnect = ($curlErrno !== 0 && in_array($curlErrno, $preConnectErrnos, true));
            $diagMsg = 'Veripine network error (' . $curlErrno . '): ' . $err;
            Security::logPrivateError('VeripineGateway', $diagMsg, ['reference' => $reference, 'endpoint' => $resolvedEndpoint]);
            return [
                'status' => 'failed',
                'success' => false,
                'upstream_unavailable' => true,
                'uncertain_outcome' => !$isPreConnect,
                'pre_acceptance_failure' => $isPreConnect,
                'code' => str_contains(strtolower($err), 'timed out') ? 504 : 502,
                'error_type' => IdentityNormalizationService::classifyProviderError($diagMsg, 0),
                'message' => $isPreConnect ? 'Identity gateway service is temporarily unavailable.' : Security::ERR_COMM_UNKNOWN,
                'diagnostic_message' => $diagMsg,
                'reference' => $reference,
            ];
        }

        $decoded = json_decode((string)$raw, true);
        if (!is_array($decoded)) {
            $diagMsg = "Veripine non-JSON response on {$resolvedEndpoint} (HTTP {$code})";
            Security::logPrivateError('VeripineGateway', $diagMsg, ['reference' => $reference]);
            $isUncertain = ($code >= 500 || $code === 200 || $code === 0);
            return [
                'status' => 'failed',
                'success' => false,
                'upstream_unavailable' => true,
                'uncertain_outcome' => $isUncertain,
                'pre_acceptance_failure' => !$isUncertain,
                'code' => $code ?: 502,
                'error_type' => 'provider_error',
                'message' => Security::ERR_COMM_UNKNOWN,
                'diagnostic_message' => $diagMsg,
                'reference' => $reference,
                'raw_error' => (string)$raw,
            ];
        }

        $statusLower = strtolower((string)($decoded['status'] ?? ''));
        $isOk = ($code >= 200 && $code < 300) && ($statusLower === 'success' || ($decoded['success'] ?? false) === true);

        if (!$isOk) {
            $rawErrMsg = (string)($decoded['message'] ?? $decoded['error'] ?? 'Verification failed.');
            $isUncertain = ($code >= 500);
            $safeMsg = $isUncertain
                ? Security::ERR_COMM_UNKNOWN
                : (Security::isInternalErrorMessage($rawErrMsg) ? 'Identity verification could not be completed. Please try again.' : $rawErrMsg);
            return [
                'status' => 'failed',
                'success' => false,
                'upstream_unavailable' => $code >= 500,
                'uncertain_outcome' => $isUncertain,
                'pre_acceptance_failure' => !$isUncertain,
                'code' => $code ?: 400,
                'error_type' => IdentityNormalizationService::classifyProviderError($rawErrMsg, $code, $decoded),
                'message' => $safeMsg,
                'diagnostic_message' => $rawErrMsg,
                'reference' => $decoded['reference_id'] ?? $decoded['reference'] ?? $reference,
                'raw_error' => $decoded,
            ];
        }

        $rawInner = is_array($decoded['data'] ?? null) ? $decoded['data'] : $decoded;
        $rawInnerStatus = strtolower((string)($rawInner['status'] ?? ''));
        if (
            empty($rawInner)
            || in_array($rawInnerStatus, ['failed', 'error', 'not_found', 'no_record', 'rejected'], true)
            || (isset($decoded['data']) && is_array($decoded['data']) && empty($decoded['data']))
        ) {
            $errMsg = (string)($rawInner['message'] ?? $decoded['message'] ?? 'No matching identity record found.');
            return [
                'status' => 'failed',
                'success' => false,
                'code' => 404,
                'error_type' => IdentityNormalizationService::classifyProviderError($errMsg, 404, $decoded),
                'message' => $errMsg,
                'reference' => $decoded['reportID'] ?? $decoded['report_id'] ?? $decoded['reference_id'] ?? $decoded['reference'] ?? $reference,
                'raw_error' => $decoded,
            ];
        }

        // Unwrap Veripine nested envelope (e.g. /bvn-verification returns data.data.{bvn, firstName, base64Image})
        $inner = IdentityNormalizationService::unwrapPayload($rawInner);
        if (empty($inner)) {
            $inner = $rawInner;
        }
        $deepInnerStatus = strtolower((string)($inner['status'] ?? ''));
        if (in_array($deepInnerStatus, ['failed', 'error', 'not_found', 'no_record', 'rejected'], true)) {
            $errMsg = (string)($inner['message'] ?? $rawInner['message'] ?? $decoded['message'] ?? 'No matching identity record found.');
            return [
                'status' => 'failed',
                'success' => false,
                'code' => 404,
                'error_type' => IdentityNormalizationService::classifyProviderError($errMsg, 404, $decoded),
                'message' => $errMsg,
                'reference' => $decoded['reportID'] ?? $decoded['report_id'] ?? $rawInner['report_id'] ?? $decoded['reference_id'] ?? $decoded['reference'] ?? $reference,
                'raw_error' => $decoded,
            ];
        }

        $rawPhoto = $inner['photo'] ?? $inner['base64Image'] ?? $inner['image'] ?? null;
        if (!empty($rawPhoto) && is_string($rawPhoto)) {
            $normPhoto = IdentityNormalizationService::normalizePhotoValue($rawPhoto);
            if ($normPhoto !== null) {
                $inner['photo'] = $normPhoto;
            }
        }
        if (!empty($decoded['reportID']) && empty($inner['reportID'])) {
            $inner['reportID'] = $decoded['reportID'];
        }
        if (!empty($rawInner['report_id']) && empty($inner['report_id'])) {
            $inner['report_id'] = $rawInner['report_id'];
        }
        $inner['provider'] = 'veripine';
        $inner['verified_at'] = $inner['verified_at'] ?? date('c');

        $rawReportedCost = $decoded['amount'] ?? $decoded['cost'] ?? null;
        $reportedCost = ($rawReportedCost !== null && $rawReportedCost !== '' && is_numeric($rawReportedCost) && (float)$rawReportedCost > 0)
            ? round((float)$rawReportedCost, 2)
            : null;

        return [
            'status' => 'success',
            'success' => true,
            'code' => 200,
            'message' => (string)($decoded['message'] ?? 'Identity verified successfully.'),
            'reference' => (string)($decoded['reportID'] ?? $decoded['reference_id'] ?? $decoded['reference'] ?? $reference),
            'provider_cost' => $reportedCost,
            'actual_cost_available' => $reportedCost !== null,
            'data' => $inner,
        ];
    }

    /**
     * Submit a NIN Modification request via Veripine /nin-modification endpoint.
     */
    public function submitModification(
        string $endpoint,
        array $fields,
        array $files = [],
        ?string $reference = null,
        ?string $serviceKey = null,
        array $formSchema = [],
        array $requiredDocs = []
    ): array {
        $ref = ($reference !== null && $reference !== '') ? $reference : ('VP_MOD_' . strtoupper(bin2hex(random_bytes(6))));
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 503,
                'message' => 'Veripine API key is not configured on the production host.',
                'reference' => $ref,
            ];
        }

        $skLower = strtolower(trim((string)($serviceKey ?? ($fields['service_key'] ?? ''))));
        $serviceTypeMap = [
            'nin_mod_name' => 'nin_name_modification',
            'nin_mod_phone' => 'nin_phone_modification',
            'nin_mod_address' => 'nin_address_modification',
            'nin_mod_dob' => 'nin_dob_modification',
            'nin_mod_dob_name' => 'nin_dob_name_modification',
            'nin_mod_name_phone' => 'nin_name_phone_modification',
            'gender_modification' => 'nin_gender_modification',
            'suspended_modification' => 'nin_suspended_modification',
            'bvn_generated_modification' => 'nin_bvn_generated_modification',
            'child_modification' => 'nin_child_modification',
            'nin_over_age' => 'nin_over_age_modification',
            'second_nin_mod_name' => 'nin_second_name_modification',
            'second_nin_mod_phone' => 'nin_second_phone_modification',
            'second_nin_mod_name_auth' => 'nin_second_name_auth_modification',
            'second_nin_mod_phone_auth' => 'nin_second_phone_auth_modification',
        ];
        $mergedPayload = $fields;
        if (empty($mergedPayload['service_type']) && $skLower !== '' && isset($serviceTypeMap[$skLower])) {
            $mergedPayload['service_type'] = $serviceTypeMap[$skLower];
        }
        $mergedPayload['reference'] = $ref;

        $requestBody = $this->buildPayload('/nin-modification', $mergedPayload);
        $url = $this->baseUrl . '/nin-modification';
        $start = microtime(true);
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($requestBody),
            CURLOPT_HTTPHEADER => [
                'Accept: application/json',
                'Content-Type: application/json',
                'x-api-key: ' . $this->apiKey,
            ],
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_TIMEOUT => $this->timeout,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $raw = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        $latencyMs = (int)round((microtime(true) - $start) * 1000);

        $this->logTransaction('/nin-modification', 'POST', $requestBody, $raw === false ? $err : (string)$raw, $code, $latencyMs, $ref);

        if ($raw === false) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 502,
                'message' => 'Veripine connection error: ' . $err,
                'reference' => $ref,
            ];
        }

        $decoded = json_decode((string)$raw, true);
        if (!is_array($decoded)) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => $code ?: 502,
                'message' => 'Invalid response from Veripine modification API.',
                'reference' => $ref,
                'raw' => ['raw_text' => (string)$raw],
            ];
        }

        $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
        $provRef = trim((string)($decoded['reference_id'] ?? $nested['reference_id'] ?? $decoded['reference'] ?? $nested['reference'] ?? $ref));
        $provTxId = trim((string)($decoded['transaction_id'] ?? $nested['transaction_id'] ?? ''));
        $statusLower = strtolower(trim((string)($decoded['status'] ?? $nested['status'] ?? '')));
        $rawCost = $decoded['amount'] ?? $decoded['cost'] ?? $nested['amount'] ?? $nested['cost'] ?? null;
        $providerCost = ($rawCost !== null && is_numeric($rawCost) && (float)$rawCost > 0) ? (float)$rawCost : 0.0;

        $isHttpOk = ($code >= 200 && $code < 300);
        $explicitSuccess = $decoded['success'] ?? null;
        $isPending = $isHttpOk && in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true);
        $isRejected = !$isHttpOk || $explicitSuccess === false || in_array($statusLower, ['failed', 'error', 'rejected', 'declined'], true);

        if ($isPending) {
            return [
                'success' => true,
                'accepted' => true,
                'pending' => true,
                'status' => 'pending',
                'provider_status' => $statusLower !== '' ? $statusLower : 'pending',
                'reference' => $provRef,
                'provider_reference' => $provRef,
                'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                'provider_cost' => $providerCost,
                'message' => (string)($decoded['message'] ?? 'Request submitted to Veripine and queued for processing.'),
                'raw' => $decoded,
            ];
        }

        if (!$isRejected) {
            $isDone = in_array($statusLower, ['completed', 'complete', 'success', 'successful', 'approved', 'done'], true);
            return [
                'success' => true,
                'accepted' => true,
                'pending' => !$isDone,
                'status' => $isDone ? 'completed' : 'pending',
                'provider_status' => $statusLower !== '' ? $statusLower : 'submitted',
                'reference' => $provRef,
                'provider_reference' => $provRef,
                'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                'provider_cost' => $providerCost,
                'message' => (string)($decoded['message'] ?? 'Request accepted by Veripine.'),
                'raw' => $decoded,
            ];
        }

        return [
            'success' => false,
            'accepted' => false,
            'pending' => false,
            'status' => 'failed',
            'code' => $code ?: 400,
            'provider_status' => $statusLower !== '' ? $statusLower : 'failed',
            'reference' => $provRef,
            'message' => (string)($decoded['message'] ?? $decoded['error'] ?? 'Veripine modification request failed.'),
            'raw' => $decoded,
        ];
    }

    public function checkStatus(string $reference, ?string $serviceKey = null, ?string $transactionId = null): array
    {
        if (!$this->hasCredentials()) {
            return ['success' => false, 'status' => '', 'message' => 'Veripine API key is not configured.'];
        }
        $res = $this->verify('/nin-modification-status', [
            'reference_id' => $reference,
            'reference' => $reference,
            'transaction_id' => $transactionId,
            'service_key' => $serviceKey,
        ]);
        $inner = is_array($res['data'] ?? null) ? $res['data'] : [];
        $innerStatus = strtolower(trim((string)($inner['status'] ?? ($res['success'] ? 'completed' : ''))));
        return [
            'success' => !empty($res['success']),
            'status' => $innerStatus,
            'message' => (string)($inner['message'] ?? $res['message'] ?? ''),
            'provider_transaction_id' => (string)($inner['transaction_id'] ?? $transactionId ?? ''),
            'data' => $inner,
            'raw' => $res,
        ];
    }

    private function resolveEndpoint(string $endpoint): string
    {
        $ep = strtolower(trim($endpoint));
        if (str_contains($ep, 'modification-status') || str_contains($ep, 'mod_stat')) {
            return '/nin-modification-status';
        }
        if (str_contains($ep, 'modification') || str_contains($ep, 'nin_mod')) {
            return '/nin-modification';
        }
        if (str_contains($ep, 'bvn') && (str_contains($ep, 'phone') || str_contains($ep, 'retrieval'))) {
            return '/bvn-phone';
        }
        if (str_contains($ep, 'bvn')) {
            return '/bvn-verification';
        }
        if (str_contains($ep, 'phone')) {
            return '/nin-phone';
        }
        if (str_contains($ep, 'tracking')) {
            return '/nin-tracking';
        }
        if (str_contains($ep, 'demograph') || str_contains($ep, 'demo_v')) {
            return '/nin-demography';
        }
        if (str_starts_with($endpoint, '/nin-') || str_starts_with($endpoint, '/bvn-')) {
            return $endpoint;
        }
        return '/nin-verification';
    }

    private function buildPayload(string $endpoint, array $payload): array
    {
        $cleanPhone = function ($phone): string {
            $p = preg_replace('/\D/', '', (string)$phone);
            if (str_starts_with($p, '234') && strlen($p) === 13) {
                return '0' . substr($p, 3);
            }
            return $p;
        };

        $rawGender = strtolower(trim((string)($payload['gender'] ?? 'male')));
        $normGender = ($rawGender === 'f' || $rawGender === 'female') ? 'female' : 'male';

        return match ($endpoint) {
            '/nin-phone' => [
                'phone' => $cleanPhone($payload['phone'] ?? $payload['telephone'] ?? $payload['search_value'] ?? ''),
                'consent' => true,
            ],
            '/nin-tracking' => [
                'tracking_id' => trim((string)($payload['tracking_id'] ?? $payload['trackingId'] ?? '')),
                'consent' => true,
            ],
            '/nin-demography' => [
                'firstname' => trim((string)($payload['firstname'] ?? $payload['first_name'] ?? $payload['firstName'] ?? '')),
                'lastname' => trim((string)($payload['lastname'] ?? $payload['surname'] ?? $payload['last_name'] ?? $payload['lastName'] ?? '')),
                'gender' => $normGender,
                'dob' => trim((string)($payload['dob'] ?? $payload['birthdate'] ?? '')),
                'consent' => true,
            ],
            '/bvn-verification' => [
                'bvn' => preg_replace('/\D/', '', (string)($payload['bvn'] ?? $payload['search_value'] ?? '')),
                'consent' => true,
            ],
            '/bvn-phone' => [
                'phone' => $cleanPhone($payload['phone'] ?? $payload['phone_number'] ?? $payload['search_value'] ?? ''),
                'consent' => true,
            ],
            '/nin-modification' => array_filter([
                'service_type' => $payload['service_type'] ?? $payload['modification_type'] ?? 'nin_name_modification',
                'nin' => preg_replace('/\D/', '', (string)($payload['nin'] ?? '')),
                'surname' => trim((string)($payload['surname'] ?? $payload['last_name'] ?? '')),
                'firstname' => trim((string)($payload['firstname'] ?? $payload['first_name'] ?? '')),
                'middle_name' => trim((string)($payload['middle_name'] ?? '')),
                'phone_number' => $cleanPhone($payload['phone_number'] ?? $payload['phone'] ?? ''),
                'dob' => trim((string)($payload['new_dob'] ?? $payload['dob'] ?? '')),
                'current_dob' => trim((string)($payload['current_dob'] ?? '')),
                'gender' => isset($payload['gender']) ? $normGender : null,
                'tracking_id' => trim((string)($payload['tracking_id'] ?? '')),
                'reason' => trim((string)($payload['reason'] ?? '')),
                'new_surname' => $payload['new_surname'] ?? $payload['last_name'] ?? null,
                'new_firstname' => $payload['new_firstname'] ?? $payload['first_name'] ?? null,
                'new_phone' => $payload['new_phone'] ?? $payload['phone_number'] ?? $payload['phone'] ?? null,
                'new_address' => $payload['new_address'] ?? $payload['resident_address'] ?? $payload['address'] ?? null,
                'new_state' => $payload['new_state'] ?? $payload['resident_state'] ?? $payload['state'] ?? null,
                'new_lga' => $payload['new_lga'] ?? $payload['lga_resident'] ?? $payload['lga'] ?? null,
                'state_of_origin' => $payload['state_of_origin'] ?? null,
                'lga_origin' => $payload['lga_origin'] ?? null,
                'consent' => true,
            ], fn($v) => $v !== null && $v !== ''),
            '/nin-modification-status' => [
                'reference_id' => trim((string)($payload['reference_id'] ?? $payload['reference'] ?? '')),
            ],
            default => [
                'nin' => strtolower((string)($payload['service_key'] ?? '')) === 'vnin_verification'
                    ? preg_replace('/[^A-Za-z0-9]/', '', (string)($payload['nin'] ?? $payload['vnin'] ?? $payload['search_value'] ?? ''))
                    : preg_replace('/\D/', '', (string)($payload['nin'] ?? $payload['vnin'] ?? $payload['search_value'] ?? '')),
                'consent' => true,
            ],
        };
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
                 (:id, "veripine", :endpoint, :method, :status, :req, :res, :latency, :ref, NOW())',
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
            error_log('[Veripine Log Error]: ' . $e->getMessage());
        }
    }
}
