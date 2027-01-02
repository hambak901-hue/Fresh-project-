<?php
/**
 * @file TwoSureVerifyAdapter.php
 * Official 2SureVerify Identity API Client
 * Docs: https://2sureverify.com/api_docs.php
 */

declare(strict_types=1);

namespace HambakTech\Adapters\Verification;

use Exception;
use HambakTech\Core\Database;
use HambakTech\Core\Security;

class TwoSureVerifyAdapter implements VerificationAdapterInterface
{
    private string $baseUrl;
    private string $apiKey;
    private int $timeout;

    public function __construct(?string $baseUrl = null, ?string $apiKey = null, ?int $timeout = null)
    {
        $configFile = __DIR__ . '/../../config/config.php';
        $config = file_exists($configFile) ? require $configFile : [];
        $cfg = $config['providers']['2sureverify'] ?? [];

        $dbRow = null;
        try {
            $dbRow = Database::getInstance()->fetchOne('SELECT base_url, api_key, timeout_seconds FROM providers WHERE id = "2sureverify"');
        } catch (\Throwable) {
        }

        $envUrl = getenv('TWOSUREVERIFY_BASE_URL') ?: '';
        $envKey = getenv('TWOSUREVERIFY_API_KEY') ?: (getenv('SUREVERIFY_API_KEY') ?: '');
        $dbUrl = !empty($dbRow['base_url']) && $dbRow['base_url'] !== 'https://api.example.com' ? (string)$dbRow['base_url'] : '';
        $dbKey = !empty($dbRow['api_key']) ? (string)$dbRow['api_key'] : '';

        $resolvedUrl = $baseUrl ?: ($dbUrl ?: ($envUrl ?: ($cfg['base_url'] ?? 'https://2sureverify.com')));
        $cleanResolved = rtrim($resolvedUrl, '/');
        $cleanResolved = preg_replace('#/api/v1$#i', '', $cleanResolved) ?? $cleanResolved;
        $this->baseUrl = $cleanResolved !== '' ? $cleanResolved : 'https://2sureverify.com';
        $this->apiKey = $apiKey ?: ($dbKey ?: ($envKey ?: (string)($cfg['api_key'] ?? '')));
        $configuredTimeout = $timeout ?? (int)($dbRow['timeout_seconds'] ?? ($cfg['timeout'] ?? 70));
        $this->timeout = max(15, min(80, $configuredTimeout > 0 ? $configuredTimeout : 70));
    }

    public function getName(): string
    {
        return '2sureverify';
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

    private function buildRequestPayload(string $endpoint, array $payload): array
    {
        $ep = strtolower(trim($endpoint));
        $serviceKey = strtolower(trim((string)($payload['service_key'] ?? '')));
        $slipType = trim((string)($payload['slip_type'] ?? ''));
        $tier = strtolower(trim((string)($payload['tier'] ?? '')));
        $nin = preg_replace('/\D/', '', (string)($payload['nin'] ?? $payload['search_value'] ?? '')) ?? '';
        $rawVnin = preg_replace('/[^A-Za-z0-9]/', '', (string)($payload['nin'] ?? $payload['vnin'] ?? $payload['search_value'] ?? '')) ?? '';
        $phone = preg_replace('/\D/', '', (string)($payload['phone'] ?? $payload['phone_number'] ?? $payload['search_value'] ?? '')) ?? '';
        $bvn = preg_replace('/\D/', '', (string)($payload['bvn'] ?? $payload['search_value'] ?? '')) ?? '';

        $shortGender = strtolower(trim((string)($payload['gender'] ?? 'm')));
        $shortGender = ($shortGender === 'female' || $shortGender === 'f') ? 'F' : 'M';

        $validNinSlips = ['ninBasic', 'ninRegular', 'ninStandard', 'ninPremium', 'ninVnin', 'ninSpecial'];
        $safeNinSlip = in_array($slipType, $validNinSlips, true) ? $slipType : 'ninStandard';

        // Map internal HAMBAKTECH BVN slip code 'bankBvn' to 2SureVerify's supported slip_type
        $bvnSlipMap = [
            'bvnBasic' => 'bvnBasic',
            'bvnAdvanced' => 'bvnAdvanced',
            'plasticBvn' => 'plasticBvn',
            'bankBvn' => 'bvnAdvanced',
        ];
        $providerBvnSlip = $bvnSlipMap[$slipType] ?? 'bvnBasic';

        $ninSlipToV2Tier = [
            'ninBasic' => 'basic',
            'ninRegular' => 'regular',
            'ninStandard' => 'standard',
            'ninPremium' => 'premium',
            'ninVnin' => 'vnin',
            'ninSpecial' => 'vip',
        ];
        $phoneSlipToV2Tier = [
            'ninBasic' => 'regular',
            'ninRegular' => 'regular',
            'ninStandard' => 'standard',
            'ninPremium' => 'premium',
            'ninVnin' => 'vnin',
            'ninSpecial' => 'premium',
        ];

        if (str_contains($ep, 'nin_v1.php') || str_contains($ep, 'nin_verification.php')) {
            return ['nin' => $nin, 'slip_type' => $safeNinSlip];
        }
        if (str_contains($ep, 'phone_v1.php')) {
            return ['phone' => $phone, 'slip_type' => $safeNinSlip];
        }
        if (str_contains($ep, 'nin_v2.php') || str_contains($ep, 'vnin')) {
            if ($serviceKey === 'vnin_verification' || str_contains($ep, 'vnin')) {
                $v2Tier = 'vnin';
                $targetNin = $rawVnin !== '' ? $rawVnin : $nin;
            } else {
                $v2Tier = in_array($tier, ['basic', 'standard', 'premium', 'regular', 'vnin', 'vip'], true)
                    ? $tier
                    : ($ninSlipToV2Tier[$safeNinSlip] ?? 'basic');
                $targetNin = $v2Tier === 'vnin' && $rawVnin !== '' ? $rawVnin : $nin;
            }
            return ['nin' => $targetNin, 'tier' => $v2Tier];
        }
        if (str_contains($ep, 'phone_v2.php')) {
            $allowedPhoneV2Tiers = ($slipType !== '')
                ? ['premium', 'standard', 'regular', 'vnin']
                : ['lookup', 'premium', 'standard', 'regular', 'vnin'];
            $v2PhoneTier = in_array($tier, $allowedPhoneV2Tiers, true)
                ? $tier
                : ($phoneSlipToV2Tier[$safeNinSlip] ?? 'standard');
            return ['phone' => $phone, 'tier' => $v2PhoneTier];
        }
        if (str_contains($ep, 'nin_v3.php')) {
            $v3Tier = in_array($tier, ['v1', 'v2', 'v3', 'v4', 'v5'], true) ? $tier : 'v1';
            return ['nin' => $nin, 'tier' => $v3Tier, 'slip_type' => $safeNinSlip];
        }
        if (str_contains($ep, 'phone_v3.php')) {
            $v3Tier = in_array($tier, ['v1', 'v2', 'v3', 'v4', 'v5'], true) ? $tier : 'v1';
            return ['phone' => $phone, 'tier' => $v3Tier, 'slip_type' => $safeNinSlip];
        }
        if (str_contains($ep, 'demo_v1.php')) {
            return [
                'firstname' => trim((string)($payload['firstname'] ?? $payload['first_name'] ?? '')),
                'lastname' => trim((string)($payload['lastname'] ?? $payload['surname'] ?? $payload['last_name'] ?? '')),
                'dob' => trim((string)($payload['dob'] ?? $payload['birthdate'] ?? '')),
                'gender' => strtolower($shortGender),
                'slip_type' => $safeNinSlip,
            ];
        }
        if (str_contains($ep, 'demo_v2.php')) {
            return [
                'firstname' => trim((string)($payload['firstname'] ?? $payload['first_name'] ?? '')),
                'lastname' => trim((string)($payload['lastname'] ?? $payload['surname'] ?? $payload['last_name'] ?? '')),
                'dob' => trim((string)($payload['dob'] ?? $payload['birthdate'] ?? '')),
                'gender' => strtolower($shortGender),
            ];
        }
        if (str_contains($ep, 'demo_v3.php')) {
            return [
                'firstname' => trim((string)($payload['firstname'] ?? $payload['first_name'] ?? '')),
                'lastname' => trim((string)($payload['lastname'] ?? $payload['surname'] ?? $payload['last_name'] ?? '')),
                'dob' => trim((string)($payload['dob'] ?? $payload['birthdate'] ?? '')),
                'gender' => strtolower($shortGender),
                'tier' => in_array($tier, ['v1', 'v2'], true) ? $tier : 'v1',
                'slip_type' => $safeNinSlip,
            ];
        }
        if (str_contains($ep, 'bvn_retrieval.php')) {
            return [
                'first_name' => trim((string)($payload['first_name'] ?? $payload['firstname'] ?? '')),
                'last_name' => trim((string)($payload['last_name'] ?? $payload['lastname'] ?? $payload['surname'] ?? '')),
                'phone_number' => $phone,
            ];
        }
        if (str_contains($ep, 'bvn_v1.php') || str_contains($ep, 'bvn_verification.php')) {
            return ['bvn' => $bvn, 'slip_type' => $providerBvnSlip];
        }
        if (str_contains($ep, 'bvn_v2.php')) {
            $defaultBvnV2Tier = $providerBvnSlip === 'bvnBasic' ? 'standard' : 'premium';
            return ['bvn' => $bvn, 'tier' => in_array($tier, ['standard', 'premium'], true) ? $tier : $defaultBvnV2Tier];
        }
        if (str_contains($ep, 'bvn_v3.php')) {
            return ['bvn' => $bvn, 'tier' => in_array($tier, ['v1', 'v2', 'v3', 'v4', 'v5'], true) ? $tier : 'v1', 'slip_type' => $providerBvnSlip];
        }

        // Preserve full payload for modification / enrolment / additional endpoints (strip internal keys)
        $clean = $payload;
        unset($clean['service_key'], $clean['search_value'], $clean['consent'], $clean['idempotency_key'], $clean['slip_template_id']);
        return $clean;
    }

    private function normalizePhotoField(array $data): array
    {
        $rawPhoto = $data['photo'] ?? $data['base64Image'] ?? $data['image'] ?? null;
        if (!empty($rawPhoto) && is_string($rawPhoto)) {
            $p = trim($rawPhoto);
            $isUrlOrAsset = str_starts_with($p, 'data:')
                || str_starts_with($p, 'http://')
                || str_starts_with($p, 'https://')
                || str_starts_with($p, '/assets/')
                || str_starts_with($p, '/uploads/');
            if ($p !== '' && !$isUrlOrAsset) {
                $mime = str_starts_with($p, 'iVBOR') ? 'image/png' : 'image/jpeg';
                $p = "data:{$mime};base64," . $p;
            }
            if ($p !== '') {
                $data['photo'] = $p;
            }
        }
        if (!empty($data['user_data']) && is_array($data['user_data'])) {
            $data['user_data'] = $this->normalizePhotoField($data['user_data']);
        }
        if (!empty($data['data']) && is_array($data['data'])) {
            $data['data'] = $this->normalizePhotoField($data['data']);
        }
        return $data;
    }

    public static function getSupportedSpec(string $serviceKey): ?array
    {
        $sk = strtolower(trim($serviceKey));
        $map = [
            'nin_v1' => '/api/v1/nin_v1.php',
            'nin_v2' => '/api/v1/nin_v2.php',
            'nin_v3' => '/api/v1/nin_v3.php',
            'vnin_verification' => '/api/v1/nin_v2.php',
            'phone_v1' => '/api/v1/phone_v1.php',
            'phone_v2' => '/api/v1/phone_v2.php',
            'phone_v3' => '/api/v1/phone_v3.php',
            'demo_v1' => '/api/v1/demo_v1.php',
            'demo_v2' => '/api/v1/demo_v2.php',
            'demo_v3' => '/api/v1/demo_v3.php',
            'bvn_v1' => '/api/v1/bvn_v1.php',
            'bvn_v2' => '/api/v1/bvn_v2.php',
            'bvn_v3' => '/api/v1/bvn_v3.php',
            'bvn_retrieval' => '/api/v1/bvn_retrieval.php',
        ];
        if (isset($map[$sk])) {
            return ['service_key' => $sk, 'endpoint' => $map[$sk]];
        }
        return null;
    }

    public static function resolveIdentityEndpoint(string $serviceKey = '', string $endpoint = ''): string
    {
        $cleanEp = trim($endpoint);
        $epNorm = '/' . ltrim($cleanEp, '/');
        if (str_ends_with(strtolower($epNorm), '.php')) {
            if (!str_starts_with(strtolower($epNorm), '/api/')) {
                $epNorm = '/api/v1' . $epNorm;
            }
            return $epNorm;
        }

        $spec = self::getSupportedSpec($serviceKey);
        if ($spec !== null && !empty($spec['endpoint'])) {
            return (string)$spec['endpoint'];
        }

        $epLower = strtolower($epNorm);
        if (str_contains($epLower, 'demograph') || str_contains($epLower, 'demo')) {
            return '/api/v1/demo_v1.php';
        }
        if (str_contains($epLower, 'bvn') && (str_contains($epLower, 'phone') || str_contains($epLower, 'retriev'))) {
            return '/api/v1/bvn_retrieval.php';
        }
        if (str_contains($epLower, 'bvn')) {
            return '/api/v1/bvn_v1.php';
        }
        if (str_contains($epLower, 'phone')) {
            return '/api/v1/phone_v1.php';
        }
        if (str_contains($epLower, 'vnin')) {
            return '/api/v1/nin_v2.php';
        }
        if (str_contains($epLower, 'nin')) {
            return '/api/v1/nin_v1.php';
        }

        if (!str_starts_with(strtolower($epNorm), '/api/')) {
            $epNorm = '/api/v1' . $epNorm;
        }
        return $epNorm;
    }

    private function executeSingleCall(string $endpoint, array $payload, string $reference): array
    {
        $epNorm = self::resolveIdentityEndpoint((string)($payload['service_key'] ?? ''), $endpoint);
        $url = $this->baseUrl . $epNorm;
        $startTime = microtime(true);
        $requestPayload = $this->buildRequestPayload($epNorm, $payload);
        $ch = curl_init($url);
        $jsonPayload = json_encode(array_merge($requestPayload, ['api_key' => $this->apiKey]));

        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $jsonPayload,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/json',
                'Accept: application/json',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ],
            CURLOPT_CONNECTTIMEOUT => 12,
            CURLOPT_TIMEOUT => $this->timeout,
            CURLOPT_ENCODING => '',
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $responseBody = curl_exec($ch);
        $statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $contentType = strtolower(trim((string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE)));
        $bytesReceived = (int)curl_getinfo($ch, CURLINFO_SIZE_DOWNLOAD_T);
        $contentLength = (int)curl_getinfo($ch, CURLINFO_CONTENT_LENGTH_DOWNLOAD_T);
        $curlErrno = curl_errno($ch);
        $curlError = curl_error($ch);
        curl_close($ch);

        $latencyMs = (int)round((microtime(true) - $startTime) * 1000);
        $logResponseBody = $responseBody === false ? $curlError : (string)$responseBody;
        if ($curlErrno !== 0 && $bytesReceived > 0 && !str_contains($logResponseBody, 'bytes received')) {
            $logResponseBody .= " [http={$statusCode}, bytes_received={$bytesReceived}, content_length={$contentLength}]";
        }
        $this->logTransaction($epNorm, $requestPayload, $logResponseBody, $statusCode, $latencyMs, $reference);

        if ($responseBody && $statusCode >= 200 && $statusCode < 300) {
            $decoded = json_decode($responseBody, true);
            if (!is_array($decoded)) {
                Security::logPrivateError('TwoSureVerifyGateway', "Non-JSON response on {$epNorm} (HTTP {$statusCode}, Content-Type: {$contentType})", ['reference' => $reference]);
                return [
                    'status' => 'failed',
                    'success' => false,
                    'upstream_unavailable' => true,
                    'uncertain_outcome' => true,
                    'code' => 502,
                    'message' => Security::ERR_COMM_UNKNOWN,
                    'diagnostic_message' => "2SureVerify non-JSON response on {$epNorm} (HTTP {$statusCode}, ct={$contentType})",
                    'reference' => $reference,
                    'raw_error' => $responseBody,
                ];
            }
            if (is_array($decoded)) {
                $statusLower = strtolower((string)($decoded['status'] ?? ''));
                $nestedData = $decoded['data'] ?? null;
                $nestedStatus = is_array($nestedData) ? strtolower((string)($nestedData['status'] ?? '')) : '';
                $badStatuses = ['failed', 'error', 'not_found', 'no_record', 'rejected'];
                $isSuccess = (!isset($decoded['success']) || (bool)$decoded['success'] === true)
                    && !in_array($statusLower, $badStatuses, true)
                    && !in_array($nestedStatus, $badStatuses, true);
                if ($isSuccess && empty($decoded['pending']) && isset($decoded['data']) && is_array($decoded['data']) && empty($decoded['data'])) {
                    $isSuccess = false;
                }
                if ($isSuccess) {
                    $decoded = $this->normalizePhotoField($decoded);
                    if (is_array($decoded['data'] ?? null)) {
                        $nd = $decoded['data'];
                        $rawMatches = null;
                        if (array_is_list($nd) && isset($nd[0]) && is_array($nd[0])) {
                            $rawMatches = $nd;
                        } elseif (isset($nd['matches']) && is_array($nd['matches']) && array_is_list($nd['matches']) && isset($nd['matches'][0]) && is_array($nd['matches'][0])) {
                            $rawMatches = $nd['matches'];
                        } elseif (isset($nd['matched_records']) && is_array($nd['matched_records']) && array_is_list($nd['matched_records']) && isset($nd['matched_records'][0]) && is_array($nd['matched_records'][0])) {
                            $rawMatches = $nd['matched_records'];
                        }
                        if ($rawMatches !== null) {
                            $normMatches = [];
                            foreach ($rawMatches as $mr) {
                                if (is_array($mr) && !empty($mr)) {
                                    $normMatches[] = $this->normalizePhotoField($mr);
                                }
                            }
                            if (!empty($normMatches)) {
                                $primaryMatch = $normMatches[0];
                                if (array_is_list($nd)) {
                                    $decoded['data'] = $primaryMatch;
                                } else {
                                    $decoded['data'] = array_merge($nd, $primaryMatch);
                                }
                                if (count($normMatches) > 1) {
                                    $decoded['data']['matched_records'] = $normMatches;
                                    $decoded['data']['multiple_results'] = true;
                                    $decoded['data']['results_count'] = count($normMatches);
                                }
                                $nestedData = $decoded['data'];
                            }
                        }
                    }
                    $pendingFlag = $decoded['pending'] ?? (is_array($nestedData) ? ($nestedData['pending'] ?? null) : null);
                    $isAsyncPending = ($pendingFlag === true || $pendingFlag === 1 || strtolower((string)$pendingFlag) === 'true')
                        || in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true)
                        || in_array($nestedStatus, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true);

                    // Reject empty 200 OK payloads on instant NIN/Phone/Demo/BVN endpoints so version/provider failover triggers cleanly
                    if (!$isAsyncPending && preg_match('/(?:nin|phone|demo|bvn)_v[123]\.php$/i', $epNorm)) {
                        $inspect = is_array($nestedData) ? $nestedData : $decoded;
                        $userData = is_array($inspect['user_data'] ?? null) ? $inspect['user_data'] : [];
                        $flatCheck = array_merge($userData, $inspect);
                        $hasIdentityField = false;
                        foreach (['firstname', 'first_name', 'firstName', 'surname', 'lastname', 'last_name', 'lastName', 'full_name', 'name', 'nin', 'bvn', 'telephoneno', 'phone', 'phone_number', 'photo', 'pdf_base64', 'pdf_url', 'tracking_id', 'matched_records'] as $ik) {
                            $iv = $flatCheck[$ik] ?? null;
                            if (is_array($iv) && !empty($iv)) {
                                $hasIdentityField = true;
                                break;
                            }
                            if (is_string($iv)) {
                                $trimmed = strtolower(trim($iv));
                                if ($trimmed !== '' && $trimmed !== 'null' && $trimmed !== 'undefined' && $trimmed !== 'n/a') {
                                    $hasIdentityField = true;
                                    break;
                                }
                            }
                        }
                        if (!$hasIdentityField) {
                            return [
                                'status' => 'failed',
                                'success' => false,
                                'upstream_unavailable' => true,
                                'code' => 502,
                                'message' => (string)($decoded['message'] ?? 'Provider returned an empty identity record.'),
                                'reference' => $decoded['reference'] ?? $reference,
                                'raw_error' => $responseBody,
                            ];
                        }
                    }

                    $decoded['reference'] = $decoded['reference'] ?? $reference;
                    $txId = trim((string)($decoded['transaction_id'] ?? (is_array($nestedData) ? ($nestedData['transaction_id'] ?? '') : '')));
                    if ($txId !== '') {
                        $decoded['provider_transaction_id'] = $txId;
                    }
                    if ($isAsyncPending) {
                        $decoded['pending'] = true;
                        $decoded['status'] = 'pending';
                        $decoded['provider_status'] = $statusLower !== '' ? $statusLower : ($nestedStatus !== '' ? $nestedStatus : 'pending');
                    }
                    if (isset($decoded['amount_charged']) && is_numeric($decoded['amount_charged'])) {
                        $decoded['provider_cost'] = (float)$decoded['amount_charged'];
                    }
                    $decoded['success'] = true;
                    return $decoded;
                }
                $nestedMsg = is_array($nestedData) ? ($nestedData['message'] ?? null) : null;
                return [
                    'status' => 'failed',
                    'success' => false,
                    'code' => $statusCode,
                    'message' => (string)($decoded['message'] ?? $decoded['error'] ?? $nestedMsg ?? 'Provider verification request failed'),
                    'reference' => $decoded['reference'] ?? $reference,
                    'raw_error' => $responseBody,
                ];
            }
        }

        $preConnectErrnos = [
            CURLE_COULDNT_RESOLVE_HOST,
            CURLE_COULDNT_CONNECT,
            CURLE_SSL_CONNECT_ERROR,
        ];
        $isPreConnectFail = ($curlErrno !== 0 && in_array($curlErrno, $preConnectErrnos, true));
        $isUncertain = !$isPreConnectFail && (
            $curlErrno === CURLE_OPERATION_TIMEDOUT
            || ($curlErrno !== 0)
            || $statusCode === 0
            || $statusCode >= 500
        );

        $isMidStreamTimeout = ($curlErrno === CURLE_OPERATION_TIMEDOUT && $statusCode === 200 && $bytesReceived > 0);
        $diagnosticMsg = '2SureVerify request failed';
        $errorMsg = 'Verification request could not be completed. Please try again.';
        if ($curlErrno === CURLE_OPERATION_TIMEDOUT) {
            $diagnosticMsg = '2SureVerify timeout on ' . $epNorm . ': ' . $curlError
                . ($bytesReceived > 0 ? " (http={$statusCode}, bytes_received={$bytesReceived}, content_length={$contentLength})" : '');
            $errorMsg = Security::ERR_COMM_UNKNOWN;
        } elseif ($isPreConnectFail) {
            $diagnosticMsg = '2SureVerify pre-connect failure on ' . $epNorm . ': ' . $curlError;
            $errorMsg = 'Identity gateway service is temporarily unavailable.';
        } elseif ($responseBody) {
            $decodedErr = json_decode($responseBody, true);
            if (is_array($decodedErr) && !empty($decodedErr['message'])) {
                $diagnosticMsg = (string)$decodedErr['message'];
                $errorMsg = $isUncertain ? Security::ERR_COMM_UNKNOWN : (string)$decodedErr['message'];
            } elseif ($isUncertain) {
                $diagnosticMsg = "2SureVerify non-JSON HTTP {$statusCode} on {$epNorm} (ct={$contentType})";
                $errorMsg = Security::ERR_COMM_UNKNOWN;
            }
        } elseif ($curlError) {
            $diagnosticMsg = '2SureVerify cURL error (' . $curlErrno . ') on ' . $epNorm . ': ' . $curlError;
            $errorMsg = $isUncertain ? Security::ERR_COMM_UNKNOWN : 'Identity gateway service is temporarily unavailable.';
        }

        if ($isUncertain) {
            Security::logPrivateError('TwoSureVerifyGatewayUncertain', $diagnosticMsg, [
                'reference' => $reference,
                'http_code' => $statusCode,
                'curl_errno' => $curlErrno,
                'bytes_received' => $bytesReceived,
                'content_length' => $contentLength,
                'mid_stream_timeout' => $isMidStreamTimeout,
            ]);
        }

        return [
            'status' => 'failed',
            'success' => false,
            'upstream_unavailable' => ($curlErrno !== 0 || $statusCode >= 500 || $statusCode === 0),
            'uncertain_outcome' => $isUncertain,
            'mid_stream_timeout' => $isMidStreamTimeout,
            'bytes_received' => $bytesReceived,
            'pre_acceptance_failure' => !$isUncertain,
            'code' => $curlErrno === CURLE_OPERATION_TIMEDOUT ? 504 : ($statusCode ?: 502),
            'message' => $errorMsg,
            'diagnostic_message' => $diagnosticMsg,
            'reference' => $reference,
            'raw_error' => $responseBody ?: $curlError,
        ];
    }

    public function verify(string $endpoint, array $payload): array
    {
        $reference = (string)($payload['reference'] ?? ('2SV_' . strtoupper(bin2hex(random_bytes(6)))));

        if (!$this->hasCredentials()) {
            return [
                'status' => 'failed',
                'success' => false,
                'code' => 503,
                'message' => '2SureVerify API key is not configured on the production host. Please set TWOSUREVERIFY_API_KEY.',
                'reference' => $reference,
            ];
        }

        $isVninRoute = str_contains(strtolower($endpoint), 'vnin_verification')
            || strtolower((string)($payload['service_key'] ?? '')) === 'vnin_verification'
            || strtolower((string)($payload['tier'] ?? '')) === 'vnin';
        if (str_contains(strtolower($endpoint), 'vnin_verification')) {
            $endpoint = '/api/v1/nin_v2.php';
            $payload['tier'] = 'vnin';
        } else {
            $endpoint = self::resolveIdentityEndpoint((string)($payload['service_key'] ?? ''), $endpoint);
        }

        $result = $this->executeSingleCall($endpoint, $payload, $reference);
        if (!empty($result['success'])) {
            return $result;
        }

        $isInsufficient = static function (array $res): bool {
            return str_contains(strtolower((string)($res['message'] ?? '')), 'insufficient');
        };
        $isNoRecord = static function (array $res): bool {
            $m = strtolower((string)($res['message'] ?? ''));
            return str_contains($m, 'no record found')
                || str_contains($m, 'record not found')
                || str_contains($m, 'not found in nimc')
                || str_contains($m, 'no matching record')
                || str_contains($m, 'no match found');
        };
        $isTransientFail = static function (array $res) use ($isInsufficient, $isNoRecord): bool {
            if ($isInsufficient($res) || $isNoRecord($res)) {
                return false;
            }
            $msgLower = strtolower((string)($res['message'] ?? ''));
            $code = (int)($res['code'] ?? 0);
            if (
                $code === 401
                || str_contains($msgLower, 'unauthorized')
                || str_contains($msgLower, 'invalid api key')
                || str_contains($msgLower, 'api key is invalid')
                || str_contains($msgLower, 'must be 11')
                || str_contains($msgLower, 'must be exactly 11')
            ) {
                return false;
            }
            // Never retry across paid sibling endpoints on ambiguous timeouts ($code === 0), 429, generic 5xx,
            // or non-JSON responses, because the original upstream call may have succeeded and charged the wallet.
            if ($code === 0 || $code === 429 || $code >= 500 || str_contains($msgLower, 'timed out') || str_contains($msgLower, 'connection error') || str_contains($msgLower, 'non-json')) {
                return false;
            }
            if (!empty($res['upstream_unavailable']) && $code >= 400 && $code < 500) {
                return true;
            }
            return str_contains($msgLower, 'try a different version')
                || str_contains($msgLower, 'different version')
                || str_contains($msgLower, 'another version')
                || str_contains($msgLower, 'other version')
                || str_contains($msgLower, 'please use')
                || str_contains($msgLower, 'switch to')
                || str_contains($msgLower, 'use v1')
                || str_contains($msgLower, 'use v2')
                || str_contains($msgLower, 'use v3')
                || str_contains($msgLower, 'currently unavailable')
                || str_contains($msgLower, 'not available')
                || str_contains($msgLower, 'disabled')
                || str_contains($msgLower, 'offline')
                || str_contains($msgLower, 'inactive')
                || str_contains($msgLower, 'not active')
                || str_contains($msgLower, 'deprecated')
                || str_contains($msgLower, 'is down')
                || str_contains($msgLower, 'maintenance')
                || $code === 404
                || $code === 410;
        };

        $getAlternateV3Tiers = static function (string $targetEp, array $basePayload): array {
            $isDemoV3 = str_ends_with(strtolower($targetEp), 'demo_v3.php');
            $validTiers = $isDemoV3 ? ['v1', 'v2'] : ['v1', 'v2', 'v3', 'v4', 'v5'];
            $rawTier = strtolower(trim((string)($basePayload['tier'] ?? '')));
            $initialTier = in_array($rawTier, $validTiers, true) ? $rawTier : 'v1';
            // Only probe alternate V3 sub-channels automatically when starting from default/v1 tier
            if ($initialTier !== 'v1') {
                return [];
            }
            return $isDemoV3 ? ['v2'] : ['v2', 'v3'];
        };

        if ($isInsufficient($result)) {
            return $result;
        }

        // For VNIN verification, fall back to V1/V3 with ninVnin slip format if V2 tier=vnin is transiently unavailable
        if ($isVninRoute && $isTransientFail($result)) {
            $vninFallbacks = [
                ['/api/v1/nin_v1.php', array_merge($payload, ['slip_type' => 'ninVnin'])],
                ['/api/v1/nin_v3.php', array_merge($payload, ['tier' => 'v1', 'slip_type' => 'ninVnin'])],
                ['/api/v1/nin_v3.php', array_merge($payload, ['tier' => 'v2', 'slip_type' => 'ninVnin'])],
            ];
            $firstNoRec = null;
            foreach ($vninFallbacks as $idx => [$fbEp, $fbPayload]) {
                $fbRes = $this->executeSingleCall($fbEp, $fbPayload, $reference . '_VNFB' . ($idx + 1));
                if (!empty($fbRes['success'])) {
                    return $fbRes;
                }
                if ($isInsufficient($fbRes)) {
                    return $fbRes;
                }
                if ($isNoRecord($fbRes) && $firstNoRec === null) {
                    $firstNoRec = $fbRes;
                }
            }
            if ($firstNoRec !== null) {
                return $firstNoRec;
            }
            return $result;
        }

        // Generalized sibling version failover for _v1.php / _v2.php / _v3.php (and legacy _verification.php) endpoints
        if ($isTransientFail($result) && preg_match('/^(.*)_(?:v([123])|verification)\.php$/i', $endpoint, $m)) {
            $prefix = $m[1];
            $verNum = !empty($m[2]) ? $m[2] : '1';
            $firstNoRec = null;

            // V3 supports independent internal channels (v1, v2, ...): try alternate V3 tiers before switching endpoints
            if ($verNum === '3') {
                foreach ($getAlternateV3Tiers($endpoint, $payload) as $tIdx => $altTier) {
                    $v3Res = $this->executeSingleCall($endpoint, array_merge($payload, ['tier' => $altTier]), $reference . '_T' . ($tIdx + 2));
                    if (!empty($v3Res['success'])) {
                        return $v3Res;
                    }
                    if ($isInsufficient($v3Res)) {
                        return $v3Res;
                    }
                    if ($isNoRecord($v3Res)) {
                        if ($firstNoRec === null) {
                            $firstNoRec = $v3Res;
                        }
                        break;
                    }
                    if (!$isTransientFail($v3Res)) {
                        break;
                    }
                }
            }

            // V1 unavailable -> try V2 FIRST, then V3. V2 -> try V3, then V1. V3 -> try V2, then V1.
            $siblings = match ($verNum) {
                '2' => [$prefix . '_v3.php', $prefix . '_v1.php'],
                '3' => [$prefix . '_v2.php', $prefix . '_v1.php'],
                default => [$prefix . '_v2.php', $prefix . '_v3.php'],
            };

            foreach ($siblings as $idx => $fallbackEp) {
                $fbRes = $this->executeSingleCall($fallbackEp, $payload, $reference . '_VFB' . ($idx + 1));
                if (!empty($fbRes['success'])) {
                    return $fbRes;
                }
                if ($isInsufficient($fbRes)) {
                    return $fbRes;
                }
                if ($isNoRecord($fbRes) && $firstNoRec === null) {
                    $firstNoRec = $fbRes;
                }
                // When failing over to _v3.php from V1/V2, probe alternate V3 channels if default tier=v1 transiently fails
                if (str_ends_with(strtolower($fallbackEp), '_v3.php') && $isTransientFail($fbRes)) {
                    foreach ($getAlternateV3Tiers($fallbackEp, $payload) as $tIdx => $altTier) {
                        $v3TRes = $this->executeSingleCall($fallbackEp, array_merge($payload, ['tier' => $altTier]), $reference . '_VFB' . ($idx + 1) . 'T' . ($tIdx + 2));
                        if (!empty($v3TRes['success'])) {
                            return $v3TRes;
                        }
                        if ($isInsufficient($v3TRes)) {
                            return $v3TRes;
                        }
                        if ($isNoRecord($v3TRes)) {
                            if ($firstNoRec === null) {
                                $firstNoRec = $v3TRes;
                            }
                            break;
                        }
                        if (!$isTransientFail($v3TRes)) {
                            break;
                        }
                    }
                }
            }
            if ($firstNoRec !== null) {
                return $firstNoRec;
            }
        }

        return $result;
    }

    public function ping(): array
    {
        if (!$this->hasCredentials()) {
            return [
                'provider' => '2sureverify',
                'status' => 'unconfigured',
                'latency_ms' => 0,
                'message' => '2SureVerify API key is not configured.',
                'timestamp' => date('c'),
            ];
        }

        $start = microtime(true);
        $ch = curl_init($this->baseUrl);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_NOBODY => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $ok = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        $latency = (int)round((microtime(true) - $start) * 1000);

        return [
            'provider' => '2sureverify',
            'status' => ($ok !== false && $code > 0 && $code < 500) ? 'operational' : 'error',
            'http_code' => $code,
            'latency_ms' => $latency,
            'message' => ($ok !== false && $code > 0 && $code < 500)
                ? "2SureVerify reachable (HTTP {$code}, {$latency}ms)"
                : ("2SureVerify check failed: " . ($err ?: "HTTP {$code}")),
            'timestamp' => date('c'),
        ];
    }

    /**
     * Read-only live wallet balance check via GET /api/v1/balance.php.
     */
    public function checkBalance(): array
    {
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'status' => 'unconfigured',
                'balance' => null,
                'currency' => 'NGN',
                'latency_ms' => 0,
                'message' => '2SureVerify API key is not configured.',
            ];
        }
        $start = microtime(true);
        $res = $this->executeGet('/api/v1/balance.php');
        $latency = (int)round((microtime(true) - $start) * 1000);
        $code = (int)($res['code'] ?? 0);
        $data = is_array($res['data'] ?? null) ? $res['data'] : [];
        $rawBal = $data['balance'] ?? ($res['raw']['data']['balance'] ?? null);
        $bal = is_numeric($rawBal) ? (float)$rawBal : null;
        $ok = !empty($res['success']) && $code >= 200 && $code < 300 && $bal !== null;
        return [
            'success' => $ok,
            'status' => $ok ? 'operational' : 'error',
            'http_code' => $code,
            'balance' => $bal,
            'currency' => (string)($data['currency'] ?? 'NGN'),
            'latency_ms' => $latency,
            'message' => $ok ? 'Balance retrieved successfully.' : (string)($res['message'] ?? "Balance check failed (HTTP {$code})."),
        ];
    }

    public function executeGet(string $endpoint): array
    {
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'status' => 'unconfigured',
                'code' => 503,
                'message' => '2SureVerify API key is not configured on this server.',
            ];
        }

        $epNorm = '/' . ltrim(trim($endpoint), '/');
        if (!str_starts_with($epNorm, '/api/')) {
            $epNorm = '/api/v1' . $epNorm;
        }
        $url = $this->baseUrl . $epNorm;
        $startTime = microtime(true);

        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPGET => true,
            CURLOPT_HTTPHEADER => [
                'Accept: application/json',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ],
            CURLOPT_CONNECTTIMEOUT => 12,
            CURLOPT_TIMEOUT => $this->timeout,
            CURLOPT_ENCODING => '',
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $responseBody = curl_exec($ch);
        $statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErrno = curl_errno($ch);
        $curlError = curl_error($ch);
        curl_close($ch);

        $latencyMs = (int)round((microtime(true) - $startTime) * 1000);
        $this->logTransaction($epNorm, ['method' => 'GET'], $responseBody === false ? $curlError : (string)$responseBody, $statusCode, $latencyMs, null, 'GET');

        if ($responseBody) {
            $decoded = json_decode((string)$responseBody, true);
            if (is_array($decoded)) {
                if ($statusCode >= 200 && $statusCode < 300) {
                    return array_merge(['success' => !isset($decoded['success']) || (bool)$decoded['success'], 'code' => $statusCode], $decoded);
                }
                return array_merge($decoded, [
                    'success' => false,
                    'status' => $decoded['status'] ?? 'error',
                    'code' => $statusCode,
                    'message' => (string)($decoded['message'] ?? $decoded['error'] ?? ('2SureVerify GET request failed (HTTP ' . $statusCode . ')')),
                    'raw_error' => $responseBody,
                ]);
            }
        }

        return [
            'success' => false,
            'status' => 'error',
            'code' => $curlErrno === CURLE_OPERATION_TIMEDOUT ? 504 : ($statusCode ?: 502),
            'message' => $curlError ?: ('2SureVerify GET request failed (HTTP ' . $statusCode . ')'),
            'raw_error' => $responseBody ?: $curlError,
        ];
    }

    public function getServicesCatalog(): array
    {
        return $this->executeGet('/api/v1/services.php');
    }

    public function getBvnModificationBanks(): array
    {
        return $this->executeGet('/api/v1/bvn_modification_banks.php');
    }

    public function getBvnEnrollmentBanks(): array
    {
        return $this->executeGet('/api/v1/bvn_enrollment_banks.php');
    }

    /**
     * Strictly matches a local service_key / optional 2SureVerify endpoint against
     * upstream /api/v1/services.php catalog items without loose folder substring collisions.
     *
     * @return array{entry: array, price: float, endpoint: string}|null
     */
    public static function matchCatalogEntry(string $serviceKey, ?string $endpoint, array $catalogList): ?array
    {
        $localSk = strtolower(trim($serviceKey));
        $localEp = strtolower(trim((string)$endpoint));
        $localBase = '';
        if ($localEp !== '' && str_ends_with($localEp, '.php')) {
            $localBase = basename($localEp);
        }

        $aliasMap = [
            'nin_validation' => ['nin_validation', 'validation'],
            'validation' => ['validation', 'nin_validation'],
            'nin_delinking' => ['nin_delinking', 'delinking'],
            'delinking' => ['delinking', 'nin_delinking'],
            'nin_personalization' => ['nin_personalization', 'personalization'],
            'personalization' => ['personalization', 'nin_personalization'],
            'nin_personalization_2' => ['nin_personalization_2', 'personalization_2'],
            'personalization_2' => ['personalization_2', 'nin_personalization_2'],
            'vnin_verification' => ['vnin_verification', 'nin_v2'],
        ];
        $candidateKeys = $aliasMap[$localSk] ?? ($localSk !== '' ? [$localSk] : []);

        foreach ($catalogList as $k => $entry) {
            if (!is_array($entry)) {
                continue;
            }
            $rawPrice = $entry['price'] ?? $entry['cost'] ?? $entry['amount'] ?? null;
            if (!is_numeric($rawPrice) || (float)$rawPrice <= 0) {
                continue;
            }
            $entrySk = strtolower(trim((string)($entry['service_key'] ?? $entry['key'] ?? $entry['code'] ?? (is_string($k) ? $k : ''))));
            $entryEp = strtolower(trim((string)($entry['endpoint'] ?? $entry['url'] ?? '')));
            $entryAlias = strtolower(trim((string)($entry['endpoint_alias'] ?? '')));
            $entryBase = ($entryEp !== '' && str_ends_with($entryEp, '.php')) ? basename($entryEp) : '';
            $entryAliasBase = ($entryAlias !== '' && str_ends_with($entryAlias, '.php')) ? basename($entryAlias) : '';

            $keyMatched = $entrySk !== '' && in_array($entrySk, $candidateKeys, true);
            $epMatched = $localBase !== '' && (
                ($entryBase !== '' && $entryBase === $localBase)
                || ($entryAliasBase !== '' && $entryAliasBase === $localBase)
            );

            if ($keyMatched || $epMatched) {
                return [
                    'entry' => $entry,
                    'price' => round((float)$rawPrice, 2),
                    'endpoint' => (string)($entry['endpoint'] ?? $entry['url'] ?? ($endpoint ?: '/api/v1/services.php')),
                ];
            }
        }

        return null;
    }

    public static function getStatusEndpointForService(?string $serviceKey): string
    {
        $sk = strtolower(trim((string)$serviceKey));
        $map = [
            'bvn_modification' => '/api/v1/bvn_modification_status.php',
            'bvn_retrieval' => '/api/v1/bvn_retrieval_status.php',
            'bvn_crm' => '/api/v1/bvn_crm_status.php',
            'bvn_user_creation' => '/api/v1/bvn_user_creation_status.php',
            'bvn_enroll_adult' => '/api/v1/bvn_enrollment_status.php',
            'bvn_enroll_child' => '/api/v1/bvn_enrollment_status.php',
            'bvn_generated_modification' => '/api/v1/bvn_generated_modification_status.php',
            'ipe_clearance' => '/api/v1/ipe_status.php',
            'ipe' => '/api/v1/ipe_status.php',
            'modification_clearance' => '/api/v1/modification_clearance_status.php',
            'nin_validation' => '/api/v1/validation_status.php',
            'validation' => '/api/v1/validation_status.php',
            'nin_personalization' => '/api/v1/personalization_status.php',
            'nin_personalization_2' => '/api/v1/personalization_status.php',
            'personalization' => '/api/v1/personalization_status.php',
            'personalization_2' => '/api/v1/personalization_status.php',
            'npc_attestation' => '/api/v1/npc_attestation_status.php',
            'nin_delinking' => '/api/v1/delinking_status.php',
            'delinking' => '/api/v1/delinking_status.php',
            'cac_business' => '/api/v1/cac_status.php',
            'cac_company' => '/api/v1/cac_status.php',
            'tin_registration' => '/api/v1/tin_status.php',
            'newspaper' => '/api/v1/newspaper_status.php',
            'newspaper_physical' => '/api/v1/newspaper_status.php',
        ];
        if (isset($map[$sk])) {
            return $map[$sk];
        }
        if (
            str_starts_with($sk, 'nin_mod_')
            || str_starts_with($sk, 'second_nin_mod_')
            || in_array($sk, ['gender_modification', 'suspended_modification', 'child_modification', 'nin_over_age'], true)
        ) {
            return '/api/v1/nin_modification_status.php';
        }
        return '/api/v1/status.php';
    }

    /**
     * Resolve configured 2SureVerify webhook secrets (env, system_settings, or providers.secret_key).
     */
    public function resolveWebhookSecrets(): array
    {
        $secrets = [];
        $envSecret = trim((string)(getenv('TWOSUREVERIFY_WEBHOOK_SECRET') ?: ''));
        if ($envSecret !== '') {
            $secrets[] = $envSecret;
        }
        try {
            $db = Database::getInstance();
            $setRow = $db->fetchOne(
                'SELECT setting_value FROM system_settings WHERE setting_key = "twosureverify_webhook_secret" LIMIT 1'
            );
            $sVal = trim((string)($setRow['setting_value'] ?? ''));
            if ($sVal !== '' && !in_array($sVal, $secrets, true)) {
                $secrets[] = $sVal;
            }
            $provRow = $db->fetchOne(
                'SELECT secret_key FROM providers WHERE id = "2sureverify" LIMIT 1'
            );
            $pSecret = trim((string)($provRow['secret_key'] ?? ''));
            if ($pSecret !== '' && !in_array($pSecret, $secrets, true)) {
                $secrets[] = $pSecret;
            }
        } catch (\Throwable) {
        }
        return $secrets;
    }

    /**
     * Verify incoming 2SureVerify webhook HMAC-SHA256 / signature header cleanly (fail-closed when invalid).
     */
    public function verifyWebhookSignature(string $rawBody, ?string $signatureHeader = null, ?string $authHeader = null): array
    {
        $secrets = $this->resolveWebhookSecrets();
        if (empty($secrets)) {
            return [
                'valid' => false,
                'configured' => false,
                'reason' => 'No 2SureVerify webhook secret configured on server.',
            ];
        }

        $sigRaw = trim((string)$signatureHeader);
        $sigHex = $sigRaw;
        if (str_starts_with(strtolower($sigHex), 'sha256=')) {
            $sigHex = trim(substr($sigHex, 7));
        }

        $authRaw = trim((string)$authHeader);
        $bearer = str_starts_with(strtolower($authRaw), 'bearer ') ? trim(substr($authRaw, 7)) : '';

        foreach ($secrets as $secret) {
            $expectedHmac = hash_hmac('sha256', $rawBody, $secret);
            if ($sigRaw !== '' && (hash_equals($secret, $sigRaw) || hash_equals($expectedHmac, strtolower($sigHex)))) {
                return ['valid' => true, 'configured' => true, 'reason' => 'verified'];
            }
            if ($bearer !== '' && hash_equals($secret, $bearer)) {
                return ['valid' => true, 'configured' => true, 'reason' => 'verified_bearer'];
            }
        }

        return [
            'valid' => false,
            'configured' => true,
            'reason' => $sigRaw === '' && $bearer === '' ? 'Missing webhook signature header.' : 'Webhook signature mismatch.',
        ];
    }

    public function checkStatus(string $reference = '', ?string $serviceKey = null, ?string $transactionId = null): array
    {
        $cleanRef = trim($reference);
        $cleanTx = trim((string)$transactionId);
        if ($cleanRef === '' && $cleanTx === '') {
            return ['success' => false, 'status' => 'error', 'code' => 422, 'message' => 'Reference or transaction_id is required for status lookup.'];
        }

        $primaryEndpoint = self::getStatusEndpointForService($serviceKey);
        $queryParts = [];
        if ($cleanRef !== '') {
            $queryParts[] = 'reference=' . rawurlencode($cleanRef);
        }
        if ($cleanTx !== '' && $cleanTx !== $cleanRef) {
            $queryParts[] = 'transaction_id=' . rawurlencode($cleanTx);
        }

        $res = $this->executeGet($primaryEndpoint . '?' . implode('&', $queryParts));
        $httpCode = (int)($res['code'] ?? 0);
        $isNotFound = static function (array $payload): bool {
            $nestedStatus = is_array($payload['data'] ?? null) ? strtolower(trim((string)($payload['data']['status'] ?? ''))) : '';
            $outerStatus = strtolower(trim((string)($payload['status'] ?? '')));
            $msg = strtolower(trim((string)($payload['message'] ?? '')));
            return empty($payload['success']) && (
                $nestedStatus === 'not_found'
                || $outerStatus === 'not_found'
                || str_contains($msg, 'no matching request found')
                || str_contains($msg, 'no request found')
            );
        };

        // If reference query missed but a distinct transaction_id exists, try transaction_id-only on primary endpoint
        if (empty($res['success']) && $cleanRef !== '' && $cleanTx !== '' && $cleanTx !== $cleanRef && (in_array($httpCode, [400, 404, 422], true) || $isNotFound($res))) {
            $txOnly = $this->executeGet($primaryEndpoint . '?reference=' . rawurlencode($cleanTx));
            if (!empty($txOnly['success']) || (!empty($txOnly['data']) && !$isNotFound($txOnly))) {
                $res = $txOnly;
                $httpCode = (int)($res['code'] ?? 0);
            }
        }

        // Safe fallback to generic /api/v1/status.php if per-service endpoint returns 404/unsupported or not_found
        if (empty($res['success']) && $primaryEndpoint !== '/api/v1/status.php' && (in_array($httpCode, [404, 405], true) || $isNotFound($res))) {
            $fallbackRes = $this->executeGet('/api/v1/status.php?' . implode('&', $queryParts));
            if (!empty($fallbackRes['success']) || (!empty($fallbackRes['data']) && !$isNotFound($fallbackRes))) {
                $res = $fallbackRes;
            } elseif ($cleanTx !== '' && $cleanTx !== $cleanRef) {
                $fallbackTx = $this->executeGet('/api/v1/status.php?reference=' . rawurlencode($cleanTx));
                if (!empty($fallbackTx['success']) || (!empty($fallbackTx['data']) && !$isNotFound($fallbackTx))) {
                    $res = $fallbackTx;
                }
            }
        }

        $nested = is_array($res['data'] ?? null) ? $res['data'] : [];
        $txId = trim((string)($res['transaction_id'] ?? $nested['transaction_id'] ?? $cleanTx));
        if ($txId !== '') {
            $res['provider_transaction_id'] = $txId;
        }

        $rawRefunded = $res['refunded'] ?? $nested['refunded'] ?? null;
        if ($rawRefunded !== null) {
            $res['provider_refunded'] = filter_var($rawRefunded, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            if ($res['provider_refunded'] === true) {
                $res['confirmed_failure'] = true;
            }
        }
        // Official 2SureVerify docs use `refunded_amount`; accept legacy `refund_amount` as fallback
        $refundAmt = $res['refunded_amount'] ?? $nested['refunded_amount'] ?? $res['refund_amount'] ?? $nested['refund_amount'] ?? null;
        if (is_numeric($refundAmt)) {
            $res['provider_refunded_amount'] = (float)$refundAmt;
        }

        $rawStatusLower = strtolower(trim((string)($res['status'] ?? $nested['status'] ?? '')));
        $hasExplicitTerminalFailure = in_array($rawStatusLower, ['failed', 'error', 'rejected', 'declined', 'refunded', 'reversed', 'cancelled', 'canceled'], true)
            || ($res['provider_refunded'] ?? null) === true;

        if ($hasExplicitTerminalFailure) {
            $res['lookup_not_found'] = false;
            $res['confirmed_failure'] = true;
        } elseif ($isNotFound($res)) {
            $res['lookup_not_found'] = true;
            $res['confirmed_failure'] = false;
            $res['upstream_status'] = 'not_found';
            $res['status'] = 'not_found';
        }

        return $res;
    }

    /**
     * Manage 2SureVerify webhook registration via official POST /api/v1/webhook.php.
     */
    public function manageWebhook(string $action, ?string $url = null, bool $regenerateSecret = false): array
    {
        if (!$this->hasCredentials()) {
            return ['success' => false, 'code' => 503, 'message' => '2SureVerify API key is not configured.'];
        }
        $payload = ['action' => strtolower(trim($action))];
        if ($url !== null && trim($url) !== '') {
            $payload['url'] = trim($url);
        }
        if ($regenerateSecret) {
            $payload['regenerate_secret'] = true;
        }
        return $this->executeSingleCall('/api/v1/webhook.php', $payload, '2SV_WH_' . strtoupper($payload['action']));
    }

    public static function getAllModificationMappingSpecs(): array
    {
        return [
            'nin_mod_name' => [
                'endpoint' => '/api/v1/nin_mod_name.php',
                'method' => 'POST',
                'provider_schema_verified' => false,
                'fields' => [
                    'nin' => 'nin',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'last_name' => 'last_name',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'affidavit' => 'affidavit',
                    'newspaper_pub' => 'newspaper_pub',
                ],
            ],
            'nin_mod_phone' => [
                'endpoint' => '/api/v1/nin_mod_phone.php',
                'method' => 'POST',
                'provider_schema_verified' => false,
                'fields' => [
                    'nin' => 'nin',
                    'phone' => 'phone',
                    'previous_phone' => 'previous_phone',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'passport_photo' => 'passport_photo',
                ],
            ],
            'nin_mod_address' => [
                'endpoint' => '/api/v1/nin_mod_address.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'state' => 'state',
                    'town' => 'town',
                    'lga' => 'town',
                    'address' => 'address',
                    'postal_code' => 'postal_code',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'address_proof' => 'address_proof',
                ],
            ],
            'nin_mod_dob' => [
                'endpoint' => '/api/v1/nin_mod_dob.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'new_dob' => 'new_dob',
                    'dob' => 'new_dob',
                    'current_dob' => 'current_dob',
                    'phone_number' => 'phone_number',
                    'phone' => 'phone_number',
                    'state_of_origin' => 'state_of_origin',
                    'lga_origin' => 'lga_origin',
                    'village_origin' => 'village_origin',
                    'resident_state' => 'resident_state',
                    'lga_resident' => 'lga_resident',
                    'village_resident' => 'village_resident',
                    'resident_address' => 'resident_address',
                    'place_of_birth' => 'place_of_birth',
                    'state_of_birth' => 'state_of_birth',
                    'lga_of_birth' => 'lga_of_birth',
                    'village_of_birth' => 'village_of_birth',
                    'marital_status' => 'marital_status',
                    'education_level' => 'education_level',
                    'birth_type' => 'birth_type',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'birth_certificate' => 'birth_certificate',
                    'affidavit' => 'affidavit',
                ],
            ],
            'nin_mod_dob_name' => [
                'endpoint' => '/api/v1/nin_mod_dob_name.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'new_first_name' => 'new_first_name',
                    'first_name' => 'new_first_name',
                    'new_middle_name' => 'new_middle_name',
                    'middle_name' => 'new_middle_name',
                    'new_last_name' => 'new_last_name',
                    'last_name' => 'new_last_name',
                    'new_dob' => 'new_dob',
                    'dob' => 'new_dob',
                    'current_dob' => 'current_dob',
                    'phone_number' => 'phone_number',
                    'phone' => 'phone_number',
                    'state_of_origin' => 'state_of_origin',
                    'lga' => 'lga',
                    'lga_origin' => 'lga',
                    'village_town' => 'village_town',
                    'village_origin' => 'village_town',
                    'resident_state' => 'resident_state',
                    'resident_lga' => 'resident_lga',
                    'lga_resident' => 'resident_lga',
                    'village_resident' => 'village_resident',
                    'resident_address' => 'resident_address',
                    'place_of_birth' => 'place_of_birth',
                    'state_of_birth' => 'state_of_birth',
                    'lga_of_birth' => 'lga_of_birth',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'birth_certificate' => 'birth_certificate',
                    'affidavit' => 'affidavit',
                    'newspaper_pub' => 'newspaper_pub',
                ],
            ],
            'nin_mod_name_phone' => [
                'endpoint' => '/api/v1/nin_mod_name_phone.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'new_first_name' => 'new_first_name',
                    'first_name' => 'new_first_name',
                    'new_middle_name' => 'new_middle_name',
                    'middle_name' => 'new_middle_name',
                    'new_last_name' => 'new_last_name',
                    'last_name' => 'new_last_name',
                    'new_phone_number' => 'new_phone_number',
                    'phone_number' => 'new_phone_number',
                    'phone' => 'new_phone_number',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'affidavit' => 'affidavit',
                    'newspaper_pub' => 'newspaper_pub',
                ],
            ],
            'gender_modification' => [
                'endpoint' => '/api/v1/gender_modification.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'gender' => 'gender',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'gender_proof' => 'gender_proof',
                    'passport_photo' => 'passport_photo',
                ],
            ],
            'suspended_modification' => [
                'endpoint' => '/api/v1/suspended_modification.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'tracking_id' => 'tracking_id',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'surname' => 'surname',
                    'last_name' => 'surname',
                    'phone' => 'phone',
                    'dob' => 'dob',
                    'new_dob' => 'dob',
                    'reason' => 'reason',
                ],
                'files' => [
                    'picture' => 'picture',
                    'passport_photo' => 'picture',
                    'nin_slip' => 'nin_slip',
                    'affidavit' => 'affidavit',
                ],
            ],
            'bvn_generated_modification' => [
                'endpoint' => '/api/v1/bvn_generated_modification.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'bvn' => 'bvn',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'surname' => 'surname',
                    'last_name' => 'surname',
                    'phone' => 'phone',
                    'dob' => 'dob',
                    'new_dob' => 'dob',
                    'reason' => 'reason',
                ],
                'files' => [
                    'picture' => 'picture',
                    'passport_photo' => 'picture',
                    'nin_slip' => 'nin_slip',
                    'bvn_slip' => 'bvn_slip',
                    'affidavit' => 'affidavit',
                ],
            ],
            'child_modification' => [
                'endpoint' => '/api/v1/child_modification.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'child_nin' => 'child_nin',
                    'nin' => 'child_nin',
                    'guardian_nin' => 'guardian_nin',
                    'parent_nin' => 'guardian_nin',
                    'sub_type' => 'sub_type',
                    'new_name' => 'new_name',
                    'new_phone' => 'new_phone',
                    'new_address' => 'new_address',
                    'first_name' => 'first_name',
                    'last_name' => 'last_name',
                    'dob' => 'dob',
                    'new_dob' => 'dob',
                    'phone' => 'phone',
                    'address' => 'address',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'birth_certificate' => 'birth_certificate',
                    'parent_nin_slip' => 'parent_nin_slip',
                ],
            ],
            'nin_over_age' => [
                'endpoint' => '/api/v1/nin_over_age.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'age_range' => 'age_range',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'surname' => 'surname',
                    'last_name' => 'surname',
                    'phone' => 'phone',
                    'dob' => 'dob',
                    'new_dob' => 'dob',
                    'reason' => 'reason',
                ],
                'files' => [
                    'picture' => 'picture',
                    'passport_photo' => 'picture',
                    'nin_slip' => 'nin_slip',
                    'birth_certificate' => 'birth_certificate',
                    'affidavit' => 'affidavit',
                ],
            ],
            'second_nin_mod_name' => [
                'endpoint' => '/api/v1/second_nin_mod_name.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'surname' => 'surname',
                    'last_name' => 'surname',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'affidavit' => 'affidavit',
                    'newspaper_pub' => 'newspaper_pub',
                ],
            ],
            'second_nin_mod_phone' => [
                'endpoint' => '/api/v1/second_nin_mod_phone.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'phone' => 'phone',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'passport_photo' => 'passport_photo',
                ],
            ],
            'second_nin_mod_name_auth' => [
                'endpoint' => '/api/v1/second_nin_mod_name_auth.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'surname' => 'surname',
                    'last_name' => 'surname',
                    'email' => 'email',
                    'password' => 'password',
                    'address' => 'address',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'affidavit' => 'affidavit',
                    'newspaper_pub' => 'newspaper_pub',
                ],
            ],
            'second_nin_mod_phone_auth' => [
                'endpoint' => '/api/v1/second_nin_mod_phone_auth.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'nin' => 'nin',
                    'phone' => 'phone',
                    'email' => 'email',
                    'password' => 'password',
                    'address' => 'address',
                    'reason' => 'reason',
                ],
                'files' => [
                    'nin_slip' => 'nin_slip',
                    'passport_photo' => 'passport_photo',
                ],
            ],
            'bvn_modification' => [
                'endpoint' => '/api/v1/bvn_modification.php',
                'method' => 'POST',
                'provider_schema_verified' => true,
                'fields' => [
                    'method' => 'method',
                    'bvn' => 'bvn',
                    'nin' => 'nin',
                    'enrollment_type' => 'enrollment_type',
                    'field_to_modify' => 'field_to_modify',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'last_name' => 'last_name',
                    'date_of_birth' => 'date_of_birth',
                    'new_dob' => 'date_of_birth',
                    'dob' => 'date_of_birth',
                    'phone' => 'phone',
                    'address_line1' => 'address_line1',
                    'address_line2' => 'address_line2',
                    'town' => 'town',
                    'lga' => 'lga',
                    'state' => 'state',
                    'postal_code' => 'postal_code',
                    'old_value' => 'old_value',
                    'new_value' => 'new_value',
                    'email' => 'email',
                    'reason' => 'reason',
                ],
                'files' => [
                    'bvn_slip' => 'bvn_slip',
                    'valid_id' => 'valid_id',
                    'affidavit' => 'affidavit',
                ],
            ],
        ];
    }

    public static function getModificationMappingSpec(string $serviceKey, array $formSchema = [], array $requiredDocs = []): array
    {
        $all = self::getAllModificationMappingSpecs();
        $base = $all[$serviceKey] ?? [
            'endpoint' => '',
            'method' => 'POST',
            'provider_schema_verified' => false,
            'fields' => [],
            'files' => [],
        ];

        $fieldMap = $base['fields'];
        $fieldTrace = [];
        foreach ($formSchema as $fDef) {
            if (!is_array($fDef) || empty($fDef['key'])) {
                continue;
            }
            $ck = (string)$fDef['key'];
            $pp = trim((string)($fDef['provider_param'] ?? ($fieldMap[$ck] ?? $ck)));
            $fieldMap[$ck] = $pp;
            $fieldTrace[] = [
                'customer_field' => $ck,
                'internal_field' => $ck,
                'provider_param' => $pp,
                'required' => !empty($fDef['required']),
            ];
        }
        if (empty($fieldTrace)) {
            foreach ($fieldMap as $ck => $pp) {
                $fieldTrace[] = [
                    'customer_field' => $ck,
                    'internal_field' => $ck,
                    'provider_param' => $pp,
                    'required' => false,
                ];
            }
        }

        $fileMap = $base['files'];
        $fileTrace = [];
        foreach ($requiredDocs as $dDef) {
            if (!is_array($dDef) || empty($dDef['key'])) {
                continue;
            }
            $dk = (string)$dDef['key'];
            $pfp = trim((string)($dDef['provider_file_param'] ?? ($fileMap[$dk] ?? $dk)));
            $fileMap[$dk] = $pfp;
            $fileTrace[] = [
                'doc_key' => $dk,
                'provider_file_param' => $pfp,
                'required' => !empty($dDef['required']),
            ];
        }
        if (empty($fileTrace)) {
            foreach ($fileMap as $dk => $pfp) {
                $fileTrace[] = [
                    'doc_key' => $dk,
                    'provider_file_param' => $pfp,
                    'required' => false,
                ];
            }
        }

        return [
            'service_key' => $serviceKey,
            'endpoint' => $base['endpoint'],
            'method' => $base['method'],
            'provider_schema_verified' => (bool)$base['provider_schema_verified'],
            'verification_note' => '2SureVerify api_docs.php verifies endpoint URL, POST method, Manual status, and price, but explicitly defers exact per-endpoint parameter names to file headers/OpenAPI on request. Update provider_param or provider_file_param in Admin Config if upstream requires different keys.',
            'fields' => $fieldMap,
            'files' => $fileMap,
            'field_trace' => $fieldTrace,
            'file_trace' => $fileTrace,
        ];
    }

    public function mapModificationPayload(
        string $serviceKey,
        array $fields,
        array $files = [],
        array $formSchema = [],
        array $requiredDocs = []
    ): array {
        $spec = self::getModificationMappingSpec($serviceKey, $formSchema, $requiredDocs);
        $fieldMap = $spec['fields'];
        $fileMap = $spec['files'];
        $blockedKeys = ['service_key', 'consent', 'idempotency_key', 'pin', 'transaction_pin', 'document_ids', 'supporting_documents'];

        // Normalize bidirectional field aliases so new_dob <-> dob, phone_number <-> phone, and last_name <-> surname resolve seamlessly
        $normalizedInput = $fields;
        if (empty($normalizedInput['dob']) && !empty($normalizedInput['new_dob'])) {
            $normalizedInput['dob'] = $normalizedInput['new_dob'];
        }
        if (empty($normalizedInput['new_dob']) && !empty($normalizedInput['dob'])) {
            $normalizedInput['new_dob'] = $normalizedInput['dob'];
        }
        if (empty($normalizedInput['phone']) && !empty($normalizedInput['phone_number'])) {
            $normalizedInput['phone'] = $normalizedInput['phone_number'];
        }
        if (empty($normalizedInput['phone_number']) && !empty($normalizedInput['phone'])) {
            $normalizedInput['phone_number'] = $normalizedInput['phone'];
        }
        if (empty($normalizedInput['surname']) && !empty($normalizedInput['last_name'])) {
            $normalizedInput['surname'] = $normalizedInput['last_name'];
        }
        if (empty($normalizedInput['last_name']) && !empty($normalizedInput['surname'])) {
            $normalizedInput['last_name'] = $normalizedInput['surname'];
        }

        $mappedFields = [];
        $appliedFieldTrace = [];
        foreach ($normalizedInput as $k => $v) {
            $key = (string)$k;
            if (in_array($key, $blockedKeys, true) || !is_scalar($v)) {
                continue;
            }
            $strVal = trim((string)$v);
            if ($strVal === '') {
                continue;
            }
            if (!empty($fieldMap) && !array_key_exists($key, $fieldMap)) {
                continue;
            }
            $providerKey = preg_replace('/[^a-zA-Z0-9_]/', '_', (string)($fieldMap[$key] ?? $key)) ?: $key;
            if ($serviceKey === 'bvn_modification' && $providerKey === 'field_to_modify' && $strVal === 'name_and_dob') {
                $strVal = 'name_dob';
            }
            $mappedFields[$providerKey] = $strVal;
            $appliedFieldTrace[] = [
                'internal_field' => $key,
                'provider_param' => $providerKey,
            ];
        }

        if ($serviceKey === 'bvn_modification' && !empty($mappedFields['field_to_modify']) && empty($mappedFields['method'])) {
            $mappedFields['method'] = $mappedFields['field_to_modify'];
        }
        if ($serviceKey === 'child_modification') {
            if (empty($mappedFields['child_nin']) && !empty($fields['nin'])) {
                $mappedFields['child_nin'] = trim((string)$fields['nin']);
            }
            if (empty($mappedFields['guardian_nin']) && !empty($fields['parent_nin'])) {
                $mappedFields['guardian_nin'] = trim((string)$fields['parent_nin']);
            }
            if (empty($mappedFields['sub_type'])) {
                if (!empty($fields['new_phone']) || (!empty($fields['phone']) && empty($fields['first_name']) && empty($fields['last_name']))) {
                    $mappedFields['sub_type'] = 'phone';
                    if (empty($mappedFields['new_phone'])) {
                        $mappedFields['new_phone'] = trim((string)($fields['new_phone'] ?? $fields['phone'] ?? ''));
                    }
                } elseif (!empty($fields['new_address']) || (!empty($fields['address']) && empty($fields['first_name']) && empty($fields['last_name']))) {
                    $mappedFields['sub_type'] = 'address';
                    if (empty($mappedFields['new_address'])) {
                        $mappedFields['new_address'] = trim((string)($fields['new_address'] ?? $fields['address'] ?? ''));
                    }
                } else {
                    $mappedFields['sub_type'] = 'name';
                    if (empty($mappedFields['new_name'])) {
                        $mappedFields['new_name'] = trim(implode(' ', array_filter([
                            trim((string)($fields['first_name'] ?? '')),
                            trim((string)($fields['middle_name'] ?? '')),
                            trim((string)($fields['last_name'] ?? $fields['surname'] ?? '')),
                        ])));
                    }
                }
            }
        }

        $mappedFiles = [];
        foreach ($files as $idx => $fileItem) {
            if (!is_array($fileItem)) {
                continue;
            }
            $docKey = (string)($fileItem['doc_key'] ?? ('document_' . $idx));
            $targetParam = preg_replace('/[^a-zA-Z0-9_]/', '_', (string)($fileMap[$docKey] ?? $docKey)) ?: ('document_' . $idx);
            $mappedFiles[] = array_merge($fileItem, [
                'provider_file_param' => $targetParam,
            ]);
        }

        return [
            'payload' => $mappedFields,
            'files' => $mappedFiles,
            'provider_schema_verified' => $spec['provider_schema_verified'],
            'mapping_trace' => $appliedFieldTrace,
        ];
    }

    /**
     * Submit Manual NIN/BVN Modification Request to 2SureVerify.
     * Supports multipart/form-data when local uploaded files exist or JSON otherwise.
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
        $ref = ($reference !== null && $reference !== '') ? $reference : ('2SV_MOD_' . strtoupper(bin2hex(random_bytes(6))));
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 503,
                'message' => '2SureVerify API key is not configured on the production host.',
                'reference' => $ref,
            ];
        }

        $epNorm = '/' . ltrim(trim($endpoint), '/');
        if (!str_starts_with($epNorm, '/api/')) {
            $epNorm = '/api/v1' . $epNorm;
        }
        $url = $this->baseUrl . $epNorm;
        $startTime = microtime(true);

        $resolvedKey = trim((string)($serviceKey ?? ($fields['service_key'] ?? '')));
        if ($resolvedKey !== '' || !empty($formSchema)) {
            $mapped = $this->mapModificationPayload($resolvedKey, $fields, $files, $formSchema, $requiredDocs);
            $cleanFields = $mapped['payload'];
            $resolvedFiles = $mapped['files'];
        } else {
            $cleanFields = [];
            foreach ($fields as $k => $v) {
                if (in_array($k, ['service_key', 'consent', 'idempotency_key', 'pin', 'transaction_pin', 'document_ids', 'supporting_documents'], true)) {
                    continue;
                }
                if (is_scalar($v) && trim((string)$v) !== '') {
                    $cleanFields[(string)$k] = trim((string)$v);
                }
            }
            $resolvedFiles = $files;
        }
        $cleanFields['reference'] = $cleanFields['reference'] ?? $ref;

        $curlFiles = [];
        $fileIndex = 0;
        foreach ($resolvedFiles as $k => $fileItem) {
            if (is_array($fileItem)) {
                $filePath = (string)($fileItem['file_path'] ?? $fileItem['path'] ?? '');
                $mime = (string)($fileItem['mime_type'] ?? $fileItem['mime'] ?? 'application/octet-stream');
                $origName = basename((string)($fileItem['original_name'] ?? $fileItem['name'] ?? ('document_' . $fileIndex)));
                $rawParam = (string)($fileItem['provider_file_param'] ?? $fileItem['doc_key'] ?? (is_string($k) ? $k : 'document_' . $fileIndex));
            } elseif (is_string($fileItem) && $fileItem !== '') {
                $filePath = $fileItem;
                $mime = is_file($filePath) ? (mime_content_type($filePath) ?: 'application/octet-stream') : 'application/octet-stream';
                $origName = basename($filePath);
                $rawParam = is_string($k) ? $k : ('document_' . $fileIndex);
            } else {
                continue;
            }
            if ($filePath !== '' && is_file($filePath) && is_readable($filePath)) {
                $fieldKey = preg_replace('/[^a-zA-Z0-9_]/', '_', $rawParam) ?: ('document_' . $fileIndex);
                if (isset($curlFiles[$fieldKey])) {
                    $fieldKey .= '_' . $fileIndex;
                }
                $curlFiles[$fieldKey] = new \CURLFile($filePath, $mime, $origName);
                $fileIndex++;
            }
        }

        $ch = curl_init($url);
        if (!empty($curlFiles)) {
            $postBody = array_merge($cleanFields, ['api_key' => $this->apiKey], $curlFiles);
            $headers = [
                'Accept: application/json',
                'Expect:',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ];
        } else {
            $postBody = json_encode(array_merge($cleanFields, ['api_key' => $this->apiKey]));
            $headers = [
                'Content-Type: application/json',
                'Accept: application/json',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ];
        }

        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $postBody,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_CONNECTTIMEOUT => 12,
            CURLOPT_TIMEOUT => $this->timeout,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $responseBody = curl_exec($ch);
        $statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErrno = curl_errno($ch);
        $curlError = curl_error($ch);
        curl_close($ch);

        $latencyMs = (int)round((microtime(true) - $startTime) * 1000);
        $logPayload = $cleanFields;
        if (!empty($curlFiles)) {
            $logPayload['_attached_files'] = array_keys($curlFiles);
        }
        $this->logTransaction($epNorm, $logPayload, $responseBody === false ? $curlError : (string)$responseBody, $statusCode, $latencyMs, $ref, 'POST');

        if ($responseBody && $statusCode >= 200 && $statusCode < 300) {
            $decoded = json_decode($responseBody, true);
            if (is_array($decoded)) {
                $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
                $provRef = trim((string)($decoded['reference'] ?? $nested['reference'] ?? $decoded['request_id'] ?? $nested['request_id'] ?? $decoded['transaction_id'] ?? $nested['transaction_id'] ?? $ref));
                $provTxId = trim((string)($decoded['transaction_id'] ?? $nested['transaction_id'] ?? ''));
                $statusLower = strtolower(trim((string)($decoded['status'] ?? $nested['status'] ?? '')));
                $pendingFlag = $decoded['pending'] ?? $nested['pending'] ?? null;
                $isPending = ($pendingFlag === true || $pendingFlag === 1 || strtolower((string)$pendingFlag) === 'true' || in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true));

                $providerCost = 0.0;
                foreach (['amount_charged', 'charge', 'cost', 'price'] as $costKey) {
                    if (isset($decoded[$costKey]) && is_numeric($decoded[$costKey])) {
                        $providerCost = (float)$decoded[$costKey];
                        break;
                    }
                    if (isset($nested[$costKey]) && is_numeric($nested[$costKey])) {
                        $providerCost = (float)$nested[$costKey];
                        break;
                    }
                }

                $rawRefunded = $decoded['refunded'] ?? $nested['refunded'] ?? null;
                $providerRefunded = $rawRefunded !== null ? filter_var($rawRefunded, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) : null;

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
                        'provider_refunded' => $providerRefunded,
                        'message' => (string)($decoded['message'] ?? 'Request received by 2SureVerify and queued for processing.'),
                        'raw' => $decoded,
                    ];
                }

                $explicitSuccess = $decoded['success'] ?? null;
                $isFailed = ($explicitSuccess === false || strtolower((string)$explicitSuccess) === 'false' || in_array($statusLower, ['failed', 'error', 'rejected', 'declined'], true));
                if (!$isFailed) {
                    return [
                        'success' => true,
                        'accepted' => true,
                        'pending' => false,
                        'status' => in_array($statusLower, ['completed', 'complete', 'success', 'successful', 'approved', 'done', 'delivered'], true) ? 'completed' : 'pending',
                        'provider_status' => $statusLower !== '' ? $statusLower : 'submitted',
                        'reference' => $provRef,
                        'provider_reference' => $provRef,
                        'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                        'provider_cost' => $providerCost,
                        'provider_refunded' => $providerRefunded,
                        'message' => (string)($decoded['message'] ?? 'Request accepted.'),
                        'raw' => $decoded,
                    ];
                }

                return [
                    'success' => false,
                    'accepted' => false,
                    'pending' => false,
                    'status' => 'failed',
                    'code' => $statusCode,
                    'reference' => $provRef,
                    'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                    'provider_cost' => $providerCost,
                    'provider_refunded' => $providerRefunded,
                    'message' => (string)($decoded['message'] ?? $decoded['error'] ?? 'Provider rejected request.'),
                    'raw' => $decoded,
                ];
            }
        }

        $errorMsg = 'Provider modification request failed.';
        if ($curlErrno === CURLE_OPERATION_TIMEDOUT) {
            $errorMsg = 'Gateway timed out while submitting modification request.';
        } elseif ($responseBody) {
            $decodedErr = json_decode($responseBody, true);
            if (is_array($decodedErr) && !empty($decodedErr['message'])) {
                $errorMsg = (string)$decodedErr['message'];
            }
        } elseif ($curlError) {
            $errorMsg = 'Connection error: ' . $curlError;
        }

        return [
            'success' => false,
            'accepted' => false,
            'pending' => false,
            'status' => 'failed',
            'code' => $curlErrno === CURLE_OPERATION_TIMEDOUT ? 504 : ($statusCode ?: 502),
            'message' => $errorMsg,
            'reference' => $ref,
            'raw_error' => $responseBody ?: $curlError,
        ];
    }

    public static function getAllEnrolmentMappingSpecs(): array
    {
        return [
            'bvn_enroll_adult' => [
                'endpoint' => '/api/v1/bvn_enroll_adult.php',
                'method' => 'POST',
                'enrolment_label' => 'NIN Enrolment (Adult)',
                'identity_domain' => 'NIN',
                'provider_schema_verified' => true,
                'fields' => [
                    'title' => 'title',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'last_name' => 'surname',
                    'surname' => 'surname',
                    'dob' => 'dob',
                    'gender' => 'gender',
                    'phone' => 'phone',
                    'email' => 'email',
                    'state_of_origin' => 'state_of_origin',
                    'lga_of_origin' => 'lga_of_origin',
                    'residence_address' => 'address',
                    'address' => 'address',
                    'residence_state' => 'state',
                    'state' => 'state',
                    'residence_lga' => 'lga',
                    'lga' => 'lga',
                    'town' => 'town',
                    'marital_status' => '',
                    'notes' => '',
                ],
                'files' => [
                    'passport_photo' => 'passport',
                    'passport' => 'passport',
                    'valid_id' => '',
                    'address_proof' => '',
                ],
            ],
            'bvn_enroll_child' => [
                'endpoint' => '/api/v1/bvn_enroll_child.php',
                'method' => 'POST',
                'enrolment_label' => 'NIN Enrolment (Child)',
                'identity_domain' => 'NIN',
                'provider_schema_verified' => true,
                'fields' => [
                    'title' => 'title',
                    'first_name' => 'first_name',
                    'middle_name' => 'middle_name',
                    'last_name' => 'surname',
                    'surname' => 'surname',
                    'dob' => 'dob',
                    'gender' => 'gender',
                    'phone' => 'phone',
                    'email' => 'email',
                    'state_of_origin' => 'state_of_origin',
                    'lga_of_origin' => 'lga_of_origin',
                    'residence_address' => 'address',
                    'address' => 'address',
                    'residence_state' => 'state',
                    'state' => 'state',
                    'residence_lga' => 'lga',
                    'lga' => 'lga',
                    'town' => 'town',
                    'parent_nin' => '',
                    'parent_name' => '',
                    'parent_relationship' => '',
                    'notes' => '',
                ],
                'files' => [
                    'passport_photo' => 'passport',
                    'passport' => 'passport',
                    'birth_certificate' => '',
                    'parent_nin_slip' => '',
                ],
            ],
        ];
    }

    public static function getEnrolmentMappingSpec(string $serviceKey, array $formSchema = [], array $requiredDocs = []): array
    {
        $all = self::getAllEnrolmentMappingSpecs();
        $base = $all[$serviceKey] ?? [
            'endpoint' => '',
            'method' => 'POST',
            'enrolment_label' => $serviceKey,
            'identity_domain' => 'NIN',
            'provider_schema_verified' => false,
            'fields' => [],
            'files' => [],
        ];

        $fieldMap = $base['fields'];
        $fieldTrace = [];
        foreach ($formSchema as $fDef) {
            if (!is_array($fDef) || empty($fDef['key'])) {
                continue;
            }
            $ck = (string)$fDef['key'];
            $pp = array_key_exists('provider_param', $fDef)
                ? trim((string)$fDef['provider_param'])
                : ($fieldMap[$ck] ?? $ck);
            $fieldMap[$ck] = $pp;
            $fieldTrace[] = [
                'customer_field' => $ck,
                'internal_field' => $ck,
                'provider_param' => $pp !== '' ? $pp : '(HAMBAK internal only)',
                'required' => !empty($fDef['required']),
            ];
        }

        $fileMap = $base['files'];
        $fileTrace = [];
        foreach ($requiredDocs as $dDef) {
            if (!is_array($dDef) || empty($dDef['key'])) {
                continue;
            }
            $dk = (string)$dDef['key'];
            $pfp = array_key_exists('provider_file_param', $dDef)
                ? trim((string)$dDef['provider_file_param'])
                : ($fileMap[$dk] ?? $dk);
            $fileMap[$dk] = $pfp;
            $fileTrace[] = [
                'doc_key' => $dk,
                'provider_file_param' => $pfp !== '' ? $pfp : '(HAMBAK internal review only)',
                'required' => !empty($dDef['required']),
            ];
        }

        return [
            'service_key' => $serviceKey,
            'endpoint' => $base['endpoint'],
            'method' => $base['method'],
            'enrolment_label' => $base['enrolment_label'],
            'identity_domain' => $base['identity_domain'],
            'provider_schema_verified' => (bool)$base['provider_schema_verified'],
            'verification_note' => 'Verified against 2SureVerify /api_docs.php multipart specification (title, surname, first_name, middle_name, gender, dob, town, state, lga, address, state_of_origin, lga_of_origin, phone, email + passport file). Internal HAMBAK review fields/documents stay in MySQL without altering upstream multipart fields.',
            'fields' => $fieldMap,
            'files' => $fileMap,
            'field_trace' => $fieldTrace,
            'file_trace' => $fileTrace,
        ];
    }

    public function mapEnrolmentPayload(
        string $serviceKey,
        array $fields,
        array $files = [],
        array $formSchema = [],
        array $requiredDocs = []
    ): array {
        $spec = self::getEnrolmentMappingSpec($serviceKey, $formSchema, $requiredDocs);
        $fieldMap = $spec['fields'];
        $fileMap = $spec['files'];
        $blockedKeys = ['service_key', 'consent', 'idempotency_key', 'pin', 'transaction_pin', 'document_ids', 'supporting_documents'];

        $mappedFields = [];
        foreach ($fields as $k => $v) {
            $key = (string)$k;
            if (in_array($key, $blockedKeys, true) || !is_scalar($v)) {
                continue;
            }
            $strVal = trim((string)$v);
            if ($strVal === '') {
                continue;
            }
            if (!empty($fieldMap) && !array_key_exists($key, $fieldMap)) {
                continue;
            }
            $targetParam = trim((string)($fieldMap[$key] ?? $key));
            if ($targetParam === '') {
                // Intentionally marked HAMBAK-internal only
                continue;
            }
            $providerKey = preg_replace('/[^a-zA-Z0-9_]/', '_', $targetParam) ?: $key;
            $mappedFields[$providerKey] = $strVal;
        }

        $mappedFiles = [];
        foreach ($files as $idx => $fileItem) {
            if (!is_array($fileItem)) {
                continue;
            }
            $docKey = (string)($fileItem['doc_key'] ?? ('document_' . $idx));
            if (array_key_exists($docKey, $fileMap) && trim((string)$fileMap[$docKey]) === '') {
                // Stored in HAMBAK for internal manual compliance review only
                continue;
            }
            $targetParam = trim((string)($fileMap[$docKey] ?? $docKey));
            if ($targetParam === '') {
                continue;
            }
            $cleanTarget = preg_replace('/[^a-zA-Z0-9_]/', '_', $targetParam) ?: ('document_' . $idx);
            $mappedFiles[] = array_merge($fileItem, [
                'provider_file_param' => $cleanTarget,
            ]);
        }

        return [
            'payload' => $mappedFields,
            'files' => $mappedFiles,
            'provider_schema_verified' => $spec['provider_schema_verified'],
        ];
    }

    public function submitEnrolment(
        string $endpoint,
        array $fields,
        array $files = [],
        ?string $reference = null,
        ?string $serviceKey = null,
        array $formSchema = [],
        array $requiredDocs = []
    ): array {
        $ref = ($reference !== null && $reference !== '') ? $reference : ('2SV_ENR_' . strtoupper(bin2hex(random_bytes(6))));
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 503,
                'message' => '2SureVerify API key is not configured on the production host.',
                'reference' => $ref,
            ];
        }

        $epNorm = '/' . ltrim(trim($endpoint), '/');
        if (!str_starts_with($epNorm, '/api/')) {
            $epNorm = '/api/v1' . $epNorm;
        }
        $url = $this->baseUrl . $epNorm;
        $startTime = microtime(true);

        $resolvedKey = trim((string)($serviceKey ?? ($fields['service_key'] ?? '')));
        $mapped = $this->mapEnrolmentPayload($resolvedKey, $fields, $files, $formSchema, $requiredDocs);
        $cleanFields = $mapped['payload'];
        $resolvedFiles = $mapped['files'];
        $cleanFields['reference'] = $cleanFields['reference'] ?? $ref;

        $curlFiles = [];
        $fileIndex = 0;
        foreach ($resolvedFiles as $fileItem) {
            if (!is_array($fileItem)) {
                continue;
            }
            $filePath = (string)($fileItem['file_path'] ?? '');
            if ($filePath !== '' && is_file($filePath) && is_readable($filePath)) {
                $mime = (string)($fileItem['mime_type'] ?? 'application/octet-stream');
                $origName = basename((string)($fileItem['original_name'] ?? ('document_' . $fileIndex)));
                $rawParam = (string)($fileItem['provider_file_param'] ?? $fileItem['doc_key'] ?? ('document_' . $fileIndex));
                $fieldKey = preg_replace('/[^a-zA-Z0-9_]/', '_', $rawParam) ?: ('document_' . $fileIndex);
                if (isset($curlFiles[$fieldKey])) {
                    $fieldKey .= '_' . $fileIndex;
                }
                $curlFiles[$fieldKey] = new \CURLFile($filePath, $mime, $origName);
                $fileIndex++;
            }
        }

        $ch = curl_init($url);
        if (!empty($curlFiles)) {
            $postBody = array_merge($cleanFields, ['api_key' => $this->apiKey], $curlFiles);
            $headers = [
                'Accept: application/json',
                'Expect:',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ];
        } else {
            $postBody = json_encode(array_merge($cleanFields, ['api_key' => $this->apiKey]));
            $headers = [
                'Content-Type: application/json',
                'Accept: application/json',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ];
        }

        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $postBody,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_CONNECTTIMEOUT => 12,
            CURLOPT_TIMEOUT => $this->timeout,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $responseBody = curl_exec($ch);
        $statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErrno = curl_errno($ch);
        $curlError = curl_error($ch);
        curl_close($ch);

        $latencyMs = (int)round((microtime(true) - $startTime) * 1000);
        $logPayload = $cleanFields;
        if (!empty($curlFiles)) {
            $logPayload['_attached_files'] = array_keys($curlFiles);
        }
        $this->logTransaction($epNorm, $logPayload, $responseBody === false ? $curlError : (string)$responseBody, $statusCode, $latencyMs, $ref, 'POST');

        if ($responseBody && $statusCode >= 200 && $statusCode < 300) {
            $decoded = json_decode($responseBody, true);
            if (is_array($decoded)) {
                $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
                $provRef = trim((string)($decoded['reference'] ?? $nested['reference'] ?? $decoded['request_id'] ?? $nested['request_id'] ?? $decoded['transaction_id'] ?? $nested['transaction_id'] ?? $ref));
                $provTxId = trim((string)($decoded['transaction_id'] ?? $nested['transaction_id'] ?? ''));
                $statusLower = strtolower(trim((string)($decoded['status'] ?? $nested['status'] ?? '')));
                $pendingFlag = $decoded['pending'] ?? $nested['pending'] ?? null;
                $isPending = ($pendingFlag === true || $pendingFlag === 1 || strtolower((string)$pendingFlag) === 'true' || in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true));

                $providerCost = 0.0;
                foreach (['amount_charged', 'charge', 'cost', 'price'] as $costKey) {
                    if (isset($decoded[$costKey]) && is_numeric($decoded[$costKey])) {
                        $providerCost = (float)$decoded[$costKey];
                        break;
                    }
                    if (isset($nested[$costKey]) && is_numeric($nested[$costKey])) {
                        $providerCost = (float)$nested[$costKey];
                        break;
                    }
                }

                $explicitSuccess = $decoded['success'] ?? null;
                $isFailed = !$isPending && (
                    $explicitSuccess === false
                    || strtolower((string)$explicitSuccess) === 'false'
                    || in_array($statusLower, ['failed', 'error', 'rejected', 'declined'], true)
                );
                if ($isFailed) {
                    return [
                        'success' => false,
                        'pending' => false,
                        'status' => 'failed',
                        'code' => $statusCode,
                        'reference' => $provRef,
                        'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                        'message' => (string)($decoded['message'] ?? $decoded['error'] ?? 'Provider rejected enrolment request.'),
                        'raw' => $decoded,
                    ];
                }

                return [
                    'success' => true,
                    'pending' => true,
                    'status' => 'pending',
                    'provider_status' => $statusLower !== '' ? $statusLower : 'pending',
                    'reference' => $provRef,
                    'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                    'provider_cost' => $providerCost,
                    'message' => (string)($decoded['message'] ?? 'NIN Enrolment order accepted and queued for manual processing.'),
                    'raw' => $decoded,
                ];
            }
        }

        $errorMsg = 'Provider enrolment request failed.';
        if ($curlErrno === CURLE_OPERATION_TIMEDOUT) {
            $errorMsg = 'Gateway timed out while submitting enrolment request.';
        } elseif ($responseBody) {
            $decodedErr = json_decode($responseBody, true);
            if (is_array($decodedErr) && !empty($decodedErr['message'])) {
                $errorMsg = (string)$decodedErr['message'];
            }
        } elseif ($curlError) {
            $errorMsg = 'Connection error: ' . $curlError;
        }

        return [
            'success' => false,
            'pending' => false,
            'status' => 'failed',
            'code' => $curlErrno === CURLE_OPERATION_TIMEDOUT ? 504 : ($statusCode ?: 502),
            'message' => $errorMsg,
            'reference' => $ref,
            'raw_error' => $responseBody ?: $curlError,
        ];
    }

    public function getAuthHeaders(): array
    {
        if (!$this->hasCredentials()) {
            return [];
        }
        return [
            'Authorization: Bearer ' . $this->apiKey,
            'X-Api-Key: ' . $this->apiKey,
        ];
    }

    /**
     * Poll 2SureVerify /api/v1/status.php?reference=... for an existing modification request.
     */
    public static function getAllAdditionalMappingSpecs(): array
    {
        return [
            'ipe_clearance' => [
                'endpoint' => '/api/v1/ipe_clearance.php',
                'status_endpoint' => '/api/v1/ipe_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'fields' => [
                    'ticket_id' => 'ticket_id',
                    'sub_type' => 'sub_type',
                ],
                'files' => [],
            ],
            'nin_validation' => [
                'endpoint' => '/api/v1/validation.php',
                'status_endpoint' => '/api/v1/validation_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'fields' => [
                    'nin' => 'nin',
                    'sub_type' => 'sub_type',
                ],
                'files' => [],
            ],
            'modification_clearance' => [
                'endpoint' => '/api/v1/modification_clearance.php',
                'status_endpoint' => '/api/v1/modification_clearance_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                    'modification_type' => 'modification_type',
                ],
                'files' => [],
            ],
            'nin_personalization' => [
                'endpoint' => '/api/v1/personalization.php',
                'status_endpoint' => '/api/v1/personalization_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                    'type' => 'type',
                ],
                'files' => [],
            ],
            'nin_personalization_2' => [
                'endpoint' => '/api/v1/personalization_2.php',
                'status_endpoint' => '/api/v1/personalization_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => false,
                'fields' => [
                    'tracking_id' => 'tracking_id',
                    'type' => 'type',
                ],
                'files' => [],
            ],
            'npc_attestation' => [
                'endpoint' => '/api/v1/npc_attestation.php',
                'status_endpoint' => '/api/v1/npc_attestation_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'fields' => [
                    'nin' => 'nin',
                    'firstname' => 'firstname',
                    'surname' => 'surname',
                    'middlename' => 'middlename',
                    'dob' => 'dob',
                    'phone' => 'phone',
                    'email' => 'email',
                    'state' => 'state',
                    'lga' => 'lga',
                    'town' => 'town',
                    'origin_state' => 'origin_state',
                    'origin_lga' => 'origin_lga',
                    'address' => 'address',
                    'father_firstname' => 'father_firstname',
                    'father_surname' => 'father_surname',
                    'father_middlename' => 'father_middlename',
                    'father_dob' => 'father_dob',
                    'father_state' => 'father_state',
                    'father_lga' => 'father_lga',
                    'father_town' => 'father_town',
                    'father_origin_state' => 'father_origin_state',
                    'father_origin_lga' => 'father_origin_lga',
                    'father_address' => 'father_address',
                    'mother_firstname' => 'mother_firstname',
                    'mother_surname' => 'mother_surname',
                    'mother_middlename' => 'mother_middlename',
                    'mother_dob' => 'mother_dob',
                    'mother_state' => 'mother_state',
                    'mother_lga' => 'mother_lga',
                    'mother_town' => 'mother_town',
                    'mother_origin_state' => 'mother_origin_state',
                    'mother_origin_lga' => 'mother_origin_lga',
                    'mother_address' => 'mother_address',
                ],
                'files' => [],
            ],
            'nin_delinking' => [
                'endpoint' => '/api/v1/delinking.php',
                'status_endpoint' => '/api/v1/delinking_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'fields' => [
                    'nin' => 'nin',
                    'sub_type' => 'sub_type',
                    'email' => 'email',
                ],
                'files' => [],
            ],
            'bvn_crm' => [
                'endpoint' => '/api/v1/bvn_crm.php',
                'status_endpoint' => '/api/v1/bvn_crm_status.php',
                'method' => 'POST',
                'json_only' => false,
                'is_refundable' => true,
                'fields' => [
                    'batch_id' => 'batch_id',
                    'ticket_id' => 'ticket_id',
                    'agent_code' => 'agent_code',
                    'issue_description' => 'issue_description',
                    'screenshot' => 'screenshot',
                    'failure_date' => 'failure_date',
                    'additional_notes' => 'additional_notes',
                ],
                'files' => [
                    'screenshot' => 'screenshot',
                ],
            ],
            'bvn_user_creation' => [
                'endpoint' => '/api/v1/bvn_user_creation.php',
                'status_endpoint' => '/api/v1/bvn_user_creation_status.php',
                'method' => 'POST',
                'json_only' => true,
                'is_refundable' => true,
                'fields' => [
                    'agent_location' => 'agent_location',
                    'agent_bvn' => 'agent_bvn',
                    'kegow_account' => 'kegow_account',
                    'account_name' => 'account_name',
                    'first_name' => 'first_name',
                    'last_name' => 'last_name',
                    'email' => 'email',
                    'phone' => 'phone',
                    'dob' => 'dob',
                    'address' => 'address',
                    'lga' => 'lga',
                    'state' => 'state',
                    'geo_zone' => 'geo_zone',
                    'alternative_email' => 'alternative_email',
                    'alternative_phone' => 'alternative_phone',
                ],
                'files' => [],
            ],
            'cac_business' => [
                'endpoint' => '/api/v1/cac_business.php',
                'status_endpoint' => '/api/v1/cac_status.php',
                'method' => 'POST',
                'json_only' => false,
                'is_refundable' => true,
                'fields' => [
                    'surname' => 'surname',
                    'first_name' => 'first_name',
                    'other_name' => 'other_name',
                    'dob' => 'dob',
                    'gender' => 'gender',
                    'phone' => 'phone',
                    'home_address' => 'home_address',
                    'email' => 'email',
                    'nin' => 'nin',
                    'business_name_1' => 'business_name_1',
                    'business_name_2' => 'business_name_2',
                    'business_address' => 'business_address',
                ],
                'files' => [
                    'passport' => 'passport',
                    'signature' => 'signature',
                    'id_card' => 'id_card',
                ],
            ],
            'cac_company' => [
                'endpoint' => '/api/v1/cac_company.php',
                'status_endpoint' => '/api/v1/cac_status.php',
                'method' => 'POST',
                'json_only' => false,
                'allow_indexed_fields' => true,
                'is_refundable' => true,
                'fields' => [
                    'company_name_1' => 'company_name_1',
                    'company_name_2' => 'company_name_2',
                    'company_type' => 'company_type',
                    'business_nature' => 'business_nature',
                    'company_address' => 'company_address',
                    'share_capital' => 'share_capital',
                    'shares_number' => 'shares_number',
                    'secretary_name' => 'secretary_name',
                    'secretary_phone' => 'secretary_phone',
                    'secretary_email' => 'secretary_email',
                ],
                'files' => [
                    'director_ids' => 'director_ids',
                    'passport_photos' => 'passport_photos',
                    'proof_of_address' => 'proof_of_address',
                    'signature_specimens' => 'signature_specimens',
                ],
            ],
            'tin_registration' => [
                'endpoint' => '/api/v1/tin_registration.php',
                'status_endpoint' => '/api/v1/tin_status.php',
                'method' => 'POST',
                'json_only' => false,
                'is_refundable' => true,
                'fields' => [
                    'method' => 'method',
                    'first_name' => 'first_name',
                    'surname' => 'surname',
                    'middle_name' => 'middle_name',
                    'title' => 'title',
                    'nin' => 'nin',
                    'bvn' => 'bvn',
                    'dob' => 'dob',
                    'email' => 'email',
                    'phone' => 'phone',
                    'state_origin' => 'state_origin',
                    'place_birth' => 'place_birth',
                    'marital_status' => 'marital_status',
                    'state_residence' => 'state_residence',
                    'lga_residence' => 'lga_residence',
                    'city' => 'city',
                    'street' => 'street',
                    'house_number' => 'house_number',
                    'occupation' => 'occupation',
                    'company_name' => 'company_name',
                    'registration_number' => 'registration_number',
                    'reg_type_label' => 'reg_type_label',
                    'company_type' => 'company_type',
                    'company_address' => 'company_address',
                    'company_phone' => 'company_phone',
                    'business_sector' => 'business_sector',
                    'line_of_business' => 'line_of_business',
                    'state_operations' => 'state_operations',
                    'lga_operations' => 'lga_operations',
                    'address_operations' => 'address_operations',
                    'street_number' => 'street_number',
                ],
                'files' => [
                    'passport_photo' => 'passport_photo',
                    'cac_certificate' => 'cac_certificate',
                ],
            ],
            'newspaper' => [
                'endpoint' => '/api/v1/newspaper.php',
                'status_endpoint' => '/api/v1/newspaper_status.php',
                'method' => 'POST',
                'json_only' => false,
                'is_refundable' => true,
                'fields' => [
                    'old_first_name' => 'old_first_name',
                    'old_middle_name' => 'old_middle_name',
                    'old_last_name' => 'old_last_name',
                    'new_first_name' => 'new_first_name',
                    'new_middle_name' => 'new_middle_name',
                    'new_last_name' => 'new_last_name',
                    'dob' => 'dob',
                    'reason' => 'reason',
                ],
                'files' => [
                    'document' => 'document',
                ],
            ],
            'newspaper_physical' => [
                'endpoint' => '/api/v1/newspaper_physical.php',
                'status_endpoint' => '/api/v1/newspaper_status.php',
                'method' => 'POST',
                'json_only' => false,
                'is_refundable' => true,
                'fields' => [
                    'old_first_name' => 'old_first_name',
                    'old_middle_name' => 'old_middle_name',
                    'old_last_name' => 'old_last_name',
                    'new_first_name' => 'new_first_name',
                    'new_middle_name' => 'new_middle_name',
                    'new_last_name' => 'new_last_name',
                    'dob' => 'dob',
                    'reason' => 'reason',
                ],
                'files' => [
                    'document' => 'document',
                ],
            ],
        ];
    }

    public static function getAdditionalMappingSpec(string $serviceKey): ?array
    {
        $specs = self::getAllAdditionalMappingSpecs();
        $sk = strtolower(trim($serviceKey));
        $aliases = [
            'ipe' => 'ipe_clearance',
            'validation' => 'nin_validation',
            'personalization' => 'nin_personalization',
            'personalization_2' => 'nin_personalization_2',
            'delinking' => 'nin_delinking',
        ];
        $resolved = $aliases[$sk] ?? $sk;
        return $specs[$resolved] ?? null;
    }

    public function submitAdditionalService(string $serviceKey, array $fields, array $files = [], ?string $endpointOverride = null): array
    {
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 503,
                'message' => '2SureVerify API key is not configured on this server.',
            ];
        }

        $spec = self::getAdditionalMappingSpec($serviceKey);
        if (!$spec) {
            return [
                'success' => false,
                'accepted' => false,
                'pending' => false,
                'status' => 'failed',
                'code' => 422,
                'message' => 'Unsupported additional service key: ' . $serviceKey,
            ];
        }

        $endpoint = trim((string)($endpointOverride ?: $spec['endpoint']));
        $epNorm = '/' . ltrim($endpoint, '/');
        if (!str_starts_with($epNorm, '/api/')) {
            $epNorm = '/api/v1' . $epNorm;
        }
        $url = $this->baseUrl . $epNorm;

        $fieldMap = $spec['fields'] ?? [];
        $allowIndexed = !empty($spec['allow_indexed_fields']);
        $mappedFields = [];
        foreach ($fields as $k => $v) {
            if ($v === null || $v === '') {
                continue;
            }
            if ($k === 'reference') {
                continue;
            }
            if ($allowIndexed && preg_match('/^directors\[\d+\]\[[a-z_]+\]$/', (string)$k) === 1) {
                $mappedFields[(string)$k] = $v;
                continue;
            }
            if (!empty($fieldMap) && !array_key_exists($k, $fieldMap)) {
                continue;
            }
            $targetKey = $fieldMap[$k] ?? $k;
            if ($targetKey !== '') {
                $mappedFields[$targetKey] = $v;
            }
        }

        $ref = trim((string)($fields['reference'] ?? ('HBK-ADD-' . strtoupper(bin2hex(random_bytes(5))))));
        $skLower = strtolower(trim($serviceKey));
        if ($skLower === 'nin_validation' && empty($mappedFields['sub_type'])) {
            $mappedFields['sub_type'] = 'fast';
        }
        if ($skLower === 'ipe_clearance') {
            if (empty($mappedFields['ticket_id']) && !empty($fields['tracking_id'])) {
                $mappedFields['ticket_id'] = trim((string)$fields['tracking_id']);
            }
            if (empty($mappedFields['sub_type'])) {
                $mappedFields['sub_type'] = 'normal';
            }
        }
        if (in_array($skLower, ['nin_personalization', 'personalization', 'nin_personalization_2', 'personalization_2'], true)) {
            $requestedSlipType = strtolower(trim((string)($mappedFields['type'] ?? $fields['slip_type'] ?? '')));
            if (!in_array($requestedSlipType, ['standard', 'info', 'premium'], true)) {
                $requestedSlipType = 'standard';
            }
            $mappedFields['type'] = $requestedSlipType;
            // Per 2SureVerify live /services.php, /api/v1/personalization_2.php is the verified endpoint that accepts slip `type`
            if (in_array($skLower, ['nin_personalization', 'personalization'], true) && str_ends_with(strtolower($epNorm), '/personalization.php')) {
                $epNorm = '/api/v1/personalization_2.php';
                $url = $this->baseUrl . $epNorm;
            }
        }
        // 2SureVerify API endpoints accept strictly one identifier per POST request (no native batch field)
        foreach (['tracking_id', 'ticket_id', 'nin'] as $singleKey) {
            if (isset($mappedFields[$singleKey])) {
                $valCheck = trim((string)$mappedFields[$singleKey]);
                if (preg_match('/[\s,;]/', $valCheck) === 1) {
                    return [
                        'success' => false,
                        'accepted' => false,
                        'pending' => false,
                        'status' => 'failed',
                        'code' => 422,
                        'message' => 'A single ' . $singleKey . ' is required per upstream provider request. Submit multiple IDs via batch processing.',
                        'reference' => $ref,
                    ];
                }
                $mappedFields[$singleKey] = $valCheck;
            }
        }
        $cleanFields = array_filter($mappedFields, static fn($v) => $v !== null && $v !== '');
        $cleanFields['reference'] = $ref;

        $curlFiles = [];
        $fileMap = $spec['files'] ?? [];
        $jsonOnly = !empty($spec['json_only']) || empty($fileMap);
        if (!$jsonOnly) {
            foreach ($files as $fKey => $fMeta) {
                $cleanKey = rtrim((string)$fKey, '[]');
                if (!array_key_exists($cleanKey, $fileMap) || empty($fileMap[$cleanKey])) {
                    continue;
                }
                $targetFileKey = $fileMap[$cleanKey];
                // Support both single file metadata arrays and lists of files for multipart array fields (e.g. director_ids[])
                $items = (is_array($fMeta) && isset($fMeta['file_path'])) ? [$fMeta] : (is_array($fMeta) ? $fMeta : []);
                $isMulti = count($items) > 1 || str_ends_with((string)$fKey, '[]') || !empty($spec['allow_indexed_fields']);
                $idx = 0;
                foreach ($items as $item) {
                    $path = is_array($item) ? (string)($item['file_path'] ?? '') : '';
                    if ($path !== '' && is_file($path)) {
                        $mime = (string)($item['mime_type'] ?? 'application/octet-stream');
                        $origName = (string)($item['original_name'] ?? basename($path));
                        $postKey = $isMulti ? ($targetFileKey . '[' . $idx . ']') : $targetFileKey;
                        $curlFiles[$postKey] = new \CURLFile($path, $mime, $origName);
                        $idx++;
                    }
                }
            }
        }

        $startTime = microtime(true);
        $ch = curl_init($url);

        if (!empty($curlFiles)) {
            $postBody = array_merge($cleanFields, ['api_key' => $this->apiKey], $curlFiles);
            $headers = [
                'Accept: application/json',
                'Expect:',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ];
        } else {
            $postBody = json_encode(array_merge($cleanFields, ['api_key' => $this->apiKey]));
            $headers = [
                'Content-Type: application/json',
                'Accept: application/json',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ];
        }

        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $postBody,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_CONNECTTIMEOUT => 12,
            CURLOPT_TIMEOUT => $this->timeout,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);

        $responseBody = curl_exec($ch);
        $statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $contentType = strtolower(trim((string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE)));
        $curlErrno = curl_errno($ch);
        $curlError = curl_error($ch);
        curl_close($ch);

        $latencyMs = (int)round((microtime(true) - $startTime) * 1000);
        $logPayload = $cleanFields;
        if (!empty($curlFiles)) {
            $logPayload['_attached_files'] = array_keys($curlFiles);
        }
        $this->logTransaction($epNorm, $logPayload, $responseBody === false ? $curlError : (string)$responseBody, $statusCode, $latencyMs, $ref, 'POST');

        if ($responseBody && $statusCode >= 200 && $statusCode < 300) {
            $decoded = json_decode($responseBody, true);
            if (is_array($decoded)) {
                $nested = is_array($decoded['data'] ?? null) ? $decoded['data'] : [];
                $provRef = trim((string)($decoded['reference'] ?? $nested['reference'] ?? $decoded['request_id'] ?? $nested['request_id'] ?? $decoded['transaction_id'] ?? $nested['transaction_id'] ?? $ref));
                $provTxId = trim((string)($decoded['transaction_id'] ?? $nested['transaction_id'] ?? ''));
                $statusLower = strtolower(trim((string)($decoded['status'] ?? $nested['status'] ?? '')));
                $pendingFlag = $decoded['pending'] ?? $nested['pending'] ?? null;
                $isPending = ($pendingFlag === true || $pendingFlag === 1 || strtolower((string)$pendingFlag) === 'true' || in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true));

                $providerCost = 0.0;
                foreach (['amount_charged', 'charge', 'cost', 'price'] as $costKey) {
                    if (isset($decoded[$costKey]) && is_numeric($decoded[$costKey])) {
                        $providerCost = (float)$decoded[$costKey];
                        break;
                    }
                    if (isset($nested[$costKey]) && is_numeric($nested[$costKey])) {
                        $providerCost = (float)$nested[$costKey];
                        break;
                    }
                }

                $rawRefunded = $decoded['refunded'] ?? $nested['refunded'] ?? null;
                $providerRefunded = $rawRefunded !== null ? filter_var($rawRefunded, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) : null;
                $explicitSuccess = $decoded['success'] ?? null;
                $isFailed = !$isPending && (
                    $explicitSuccess === false
                    || strtolower((string)$explicitSuccess) === 'false'
                    || in_array($statusLower, ['failed', 'error', 'rejected', 'declined'], true)
                );

                $acceptedByProvider = ($providerCost > 0) || ($provTxId !== '') || ($provRef !== '' && $provRef !== $ref);

                if ($isFailed) {
                    $rawFailMsg = (string)($decoded['message'] ?? $decoded['error'] ?? 'Service request could not be completed.');
                    return [
                        'success' => false,
                        'accepted' => $acceptedByProvider,
                        'pending' => false,
                        'uncertain_outcome' => false,
                        'pre_acceptance_failure' => !$acceptedByProvider,
                        'status' => 'failed',
                        'code' => $statusCode,
                        'reference' => $provRef,
                        'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                        'provider_cost' => $providerCost,
                        'provider_refunded' => $providerRefunded,
                        'message' => Security::sanitizeCustomerError($rawFailMsg, Security::ERR_SERVICE_UNAVAILABLE),
                        'diagnostic_message' => $rawFailMsg,
                        'raw' => $decoded,
                    ];
                }

                $mappedStatus = 'pending';
                if (!$isPending && in_array($statusLower, ['completed', 'complete', 'success', 'successful', 'approved', 'done', 'delivered'], true)) {
                    $mappedStatus = 'completed';
                } elseif (in_array($statusLower, ['processing', 'in_progress', 'in-progress'], true)) {
                    $mappedStatus = 'processing';
                }

                return [
                    'success' => true,
                    'accepted' => true,
                    'pending' => $mappedStatus !== 'completed',
                    'status' => $mappedStatus,
                    'provider_status' => $statusLower !== '' ? $statusLower : 'pending',
                    'reference' => $provRef,
                    'provider_reference' => $provRef,
                    'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                    'provider_cost' => $providerCost,
                    'provider_refunded' => $providerRefunded,
                    'message' => (string)($decoded['message'] ?? 'Your request has been received and is being processed.'),
                    'raw' => $decoded,
                ];
            }
            // Non-JSON 2xx response after POST was accepted by upstream server -> uncertain outcome!
            $diag = "2SureVerify non-JSON 2xx response on {$epNorm} (HTTP {$statusCode}, ct={$contentType})";
            Security::logPrivateError('TwoSureVerifyGateway', $diag, ['reference' => $ref]);
            return [
                'success' => false,
                'accepted' => null,
                'pending' => true,
                'uncertain_outcome' => true,
                'pre_acceptance_failure' => false,
                'upstream_unavailable' => true,
                'status' => 'pending',
                'provider_status' => 'unknown_pending_reconciliation',
                'code' => 502,
                'message' => Security::ERR_COMM_UNKNOWN,
                'diagnostic_message' => $diag,
                'reference' => $ref,
                'raw_error' => $responseBody,
            ];
        }

        $preConnectErrnos = [
            CURLE_COULDNT_RESOLVE_PROXY,
            CURLE_COULDNT_RESOLVE_HOST,
            CURLE_COULDNT_CONNECT,
            CURLE_SSL_CONNECT_ERROR,
        ];
        $isPreConnect = in_array($curlErrno, $preConnectErrnos, true);
        $decodedErr = $responseBody ? json_decode((string)$responseBody, true) : null;
        $isUncertain = !$isPreConnect && (
            $curlErrno === CURLE_OPERATION_TIMEDOUT
            || $curlErrno === CURLE_GOT_NOTHING
            || $curlErrno === CURLE_RECV_ERROR
            || $statusCode >= 500
            || ($statusCode >= 200 && $statusCode < 300 && !is_array($decodedErr))
        );
        $diagMsg = 'Provider additional service request failed.';
        if ($curlErrno === CURLE_OPERATION_TIMEDOUT) {
            $diagMsg = "2SureVerify gateway timed out on {$epNorm}.";
        } elseif (is_array($decodedErr) && !empty($decodedErr['message'])) {
            $diagMsg = (string)$decodedErr['message'];
        } elseif ($curlError) {
            $diagMsg = "2SureVerify connection error (cURL {$curlErrno}) on {$epNorm}: {$curlError}";
        } else {
            $diagMsg = "2SureVerify HTTP {$statusCode} (ct={$contentType}) on {$epNorm}";
        }
        Security::logPrivateError('TwoSureVerifyGateway', $diagMsg, ['reference' => $ref, 'http_status' => $statusCode]);

        return [
            'success' => false,
            'accepted' => $isUncertain ? null : false,
            'pending' => $isUncertain,
            'uncertain_outcome' => $isUncertain,
            'pre_acceptance_failure' => !$isUncertain,
            'upstream_unavailable' => ($curlErrno !== 0 || $statusCode >= 500 || $statusCode === 0),
            'status' => $isUncertain ? 'pending' : 'failed',
            'provider_status' => $isUncertain ? 'unknown_pending_reconciliation' : 'failed',
            'code' => $curlErrno === CURLE_OPERATION_TIMEDOUT ? 504 : ($statusCode ?: 502),
            'message' => $isUncertain ? Security::ERR_COMM_UNKNOWN : Security::sanitizeCustomerError($diagMsg, Security::ERR_SERVICE_UNAVAILABLE),
            'diagnostic_message' => $diagMsg,
            'reference' => $ref,
            'raw_error' => $responseBody ?: $curlError,
        ];
    }

    /**
     * Poll 2SureVerify per-service status endpoint (supporting reference + transaction_id) with safe fallback.
     */
    public function pollModificationStatus(string $providerReference, ?string $serviceKey = null, ?string $transactionId = null): array
    {
        if (!$this->hasCredentials()) {
            return [
                'success' => false,
                'status' => 'pending',
                'message' => 'Identity gateway credentials not configured.',
                'raw' => null,
            ];
        }

        $res = $this->checkStatus($providerReference, $serviceKey, $transactionId);
        $statusCode = (int)($res['code'] ?? ($res['success'] ? 200 : 502));
        $nested = is_array($res['data'] ?? null) ? $res['data'] : [];
        $rawStatus = strtolower(trim((string)($nested['status'] ?? $res['status'] ?? '')));
        $isPending = !empty($res['pending']) || !empty($nested['pending']);
        $remarks = trim((string)(
            $nested['remarks']
            ?? $nested['reason']
            ?? $nested['note']
            ?? $res['remarks']
            ?? $res['message']
            ?? ''
        ));

        $mapped = null;
        if (in_array($rawStatus, ['completed', 'complete', 'success', 'successful', 'approved', 'done', 'delivered'], true)) {
            $mapped = 'completed';
        } elseif (in_array($rawStatus, ['refunded', 'reversed'], true)) {
            $mapped = 'refunded';
        } elseif (in_array($rawStatus, ['processing', 'in_progress', 'in-progress', 'queued', 'submitted', 'under_review', 'reviewing'], true)) {
            $mapped = 'processing';
        } elseif (in_array($rawStatus, ['query', 'query_required', 'action_required', 'info_required', 'clarification'], true)) {
            $mapped = 'query_required';
        } elseif (in_array($rawStatus, ['rejected', 'declined', 'cancelled', 'canceled'], true)) {
            $mapped = 'rejected';
        } elseif (in_array($rawStatus, ['failed', 'error'], true)) {
            $mapped = 'failed';
        } elseif ($rawStatus === 'pending' || $rawStatus === 'waiting' || $isPending) {
            $mapped = 'pending';
        }

        if (($res['provider_refunded'] ?? null) === true && ($mapped === null || in_array($mapped, ['pending', 'processing'], true))) {
            $mapped = 'refunded';
        }

        $extracted = \HambakTech\Services\ResultDocumentService::extractProviderResult($res);

        return [
            'success' => !empty($res['success']) || ($statusCode >= 200 && $statusCode < 300),
            'code' => $statusCode,
            'status' => $mapped,
            'provider_status' => $rawStatus ?: ($isPending ? 'pending' : 'unknown'),
            'provider_transaction_id' => $res['provider_transaction_id'] ?? null,
            'provider_refunded' => $res['provider_refunded'] ?? null,
            'provider_refunded_amount' => $res['provider_refunded_amount'] ?? 0.0,
            'remarks' => $remarks,
            'tracking_id' => $extracted['tracking_id'],
            'extracted_files' => $extracted['extracted_files'],
            'result_urls' => $extracted['result_urls'],
            'result_details' => $extracted['result_details'],
            'data' => $nested,
            'raw' => $res,
        ];
    }

    /**
     * Fetch official BVN Modification bank list + wholesale pricing from 2SureVerify.
     */
    public function fetchBvnModificationBanks(): array
    {
        if (!$this->hasCredentials()) {
            return ['success' => false, 'data' => [], 'message' => 'Missing API key'];
        }
        $url = $this->baseUrl . '/api/v1/bvn_modification_banks.php';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPGET => true,
            CURLOPT_HTTPHEADER => [
                'Accept: application/json',
                'Authorization: Bearer ' . $this->apiKey,
                'X-Api-Key: ' . $this->apiKey,
            ],
            CURLOPT_TIMEOUT => 15,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if (!$body || $code < 200 || $code >= 300) {
            return ['success' => false, 'data' => [], 'message' => "HTTP {$code}"];
        }
        $decoded = json_decode((string)$body, true);
        if (!is_array($decoded) || empty($decoded['data']) || !is_array($decoded['data'])) {
            return ['success' => false, 'data' => [], 'message' => 'Empty bank payload'];
        }
        return [
            'success' => true,
            'data' => $decoded['data'],
        ];
    }

    private function sanitizeLogResponse(?string $responseBody): ?string
    {
        return Security::sanitizeProviderLogPayload($responseBody, 4000);
    }

    private function logTransaction(
        string $endpoint,
        array $requestBody,
        ?string $responseBody,
        int $statusCode,
        int $latencyMs,
        ?string $reference,
        string $method = 'POST'
    ): void {
        try {
            $db = Database::getInstance();
            $logId = Security::generateUuid();
            $db->execute(
                'INSERT INTO provider_logs 
                 (id, provider_id, endpoint, method, status_code, request_body, response_body, latency_ms, reference, created_at)
                 VALUES 
                 (:id, "2sureverify", :endpoint, :method, :status, :req, :res, :latency, :ref, NOW())',
                [
                    'id' => $logId,
                    'endpoint' => Security::sanitizeProviderUrl($endpoint),
                    'method' => $method,
                    'status' => $statusCode,
                    'req' => Security::sanitizeProviderLogPayload($requestBody, 4000),
                    'res' => $this->sanitizeLogResponse($responseBody),
                    'latency' => $latencyMs,
                    'ref' => $reference,
                ]
            );
        } catch (\Throwable $e) {
            error_log('[2SureVerify Log Error]: ' . $e->getMessage());
        }
    }
}
