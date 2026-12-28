<?php
/**
 * @file HacosPublicApiService.php
 * HACOS Phase Q — Inbound Public API Gateway Service.
 *
 * Security & Boundary Guarantees:
 * - Strictly serves approved external endpoints under `/api/v1/public/*` ONLY.
 * - Completely isolated from `/api/v1/hacos/*`, `/api/admin/*`, and internal workflows.
 * - Fail-closed master CEO gate (`customer_api_access_enabled = 0` -> 403 PUBLIC_API_DISABLED).
 * - Fail-closed live wallet billing (`live_wallet_billing_enabled = 0` -> 403 LIVE_WALLET_BILLING_DISABLED).
 * - Standalone Runware API resale remains hard-blocked (`403 RUNWARE_STANDALONE_RESALE_BLOCKED`).
 * - Rejects internal user JWTs; requires active SHA-256 hashed consumer API key (`hbk_*`).
 * - Enforces IP allowlist (exact & CIDR), scope isolation, payload size limits, per-key RPM,
 *   daily & monthly quotas, abuse lockout throttling, correlation ID (`X-Request-Id`),
 *   and transaction idempotency (`Idempotency-Key` + `409 IDEMPOTENCY_CONFLICT`).
 * - Routes approved outbound fulfillment through Phase P (`HacosOutboundProviderService`)
 *   and authoritative wallet debits strictly through `WalletService::debit()`.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\WalletService;
use Throwable;

class HacosPublicApiService
{
    public const VALID_SCOPES = [
        'public:read',
        'catalog:read',
        'account:read',
        'telecom:read',
        'telecom:write',
        'bills:read',
        'bills:write',
        'education:write',
        'identity:verify',
        'printing:read',
    ];

    private const ABUSE_WINDOW_SEC = 900; // 15 min
    private const ABUSE_THRESHOLD = 5;
    private const ABUSE_LOCKOUT_SEC = 900; // 15 min

    private const SEEDED_DATA_PLANS = [
        ['network' => 'MTN', 'plan_code' => 'MTN-500MB-30D', 'name' => 'MTN SME 500MB (30 Days)', 'amount_ngn' => 180],
        ['network' => 'MTN', 'plan_code' => 'MTN-1GB-30D', 'name' => 'MTN SME 1GB (30 Days)', 'amount_ngn' => 350],
        ['network' => 'MTN', 'plan_code' => 'MTN-2GB-30D', 'name' => 'MTN SME 2GB (30 Days)', 'amount_ngn' => 700],
        ['network' => 'AIRTEL', 'plan_code' => 'AIR-1GB-30D', 'name' => 'Airtel Corporate 1GB (30 Days)', 'amount_ngn' => 340],
        ['network' => 'GLO', 'plan_code' => 'GLO-1GB-30D', 'name' => 'Glo Cloud 1GB (30 Days)', 'amount_ngn' => 310],
        ['network' => '9MOBILE', 'plan_code' => '9MOB-1GB-30D', 'name' => '9mobile Data 1GB (30 Days)', 'amount_ngn' => 320],
    ];

    /**
     * Public Gateway Health Check (safe non-sensitive telemetry only).
     */
    public static function getPublicHealth(Database $db, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $requestId = self::resolveRequestId($request);
        $gate = HacosCommercialService::getAuthorizationGate($db);
        $enabledCount = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_public_api_endpoints WHERE is_enabled = 1');

        return [
            'headers' => ['X-Request-Id' => $requestId],
            'body' => [
                'success' => true,
                'status' => 'ok',
                'version' => 'v1',
                'request_id' => $requestId,
                'gateway_access' => !empty($gate['customer_api_access_enabled']) ? 'enabled' : 'disabled_by_ceo_gate',
                'live_billing' => !empty($gate['live_wallet_billing_enabled']) ? 'enabled' : 'disabled_by_ceo_gate',
                'exposed_endpoints_count' => (int)($enabledCount['cnt'] ?? 0),
                'timestamp' => gmdate('c'),
            ],
        ];
    }

    /**
     * Primary External Consumer Gateway Dispatcher for `/api/v1/public/*`.
     */
    public static function dispatchPublicRequest(Database $db, Request $request): void
    {
        $startedAt = microtime(true);
        HacosFoundationService::ensureInitialized($db);

        $requestId = self::resolveRequestId($request);
        $method = strtoupper($request->getMethod());
        $path = self::normalizePath($request->getPath());
        $clientIp = $request->getIp();
        $ipHash = hash('sha256', $clientIp);
        $body = $request->getBody();
        $rawLen = max(
            (int)($request->getHeader('content-length') ?? 0),
            strlen((string)json_encode($body, JSON_UNESCAPED_UNICODE))
        );

        header('X-Request-Id: ' . $requestId);

        // 1. Health endpoint fast path
        if ($method === 'GET' && $path === '/api/v1/public/health') {
            $health = self::getPublicHealth($db, $request);
            Response::json($health['body'], 200, $health['headers']);
        }

        // 2. Abuse Lockout check per IP (or IP + key prefix to avoid blocking shared NAT carriers) BEFORE auth queries
        $peekKey = self::extractApiKey($request);
        $abuseKey = ($peekKey !== null && str_starts_with($peekKey, 'hbk_') && strlen($peekKey) >= 12)
            ? ('ipk:' . $ipHash . ':' . substr(hash('sha256', substr($peekKey, 0, 14)), 0, 12))
            : ('ip:' . $ipHash);
        self::assertNotAbuseLocked($db, $abuseKey, $requestId);

        // 3. Fail-Closed Master CEO Commercial Gate Check FIRST
        $gate = HacosCommercialService::getAuthorizationGate($db);
        if (empty($gate['customer_api_access_enabled'])) {
            self::logGatewayRequest($db, [
                'request_id' => $requestId,
                'http_method' => $method,
                'request_path' => $path,
                'status' => 'blocked',
                'http_status' => 403,
                'latency_ms' => self::elapsedMs($startedAt),
                'request_bytes' => $rawLen,
                'error_code' => 'PUBLIC_API_DISABLED',
                'client_ip_hash' => $ipHash,
            ]);
            Response::json([
                'success' => false,
                'status' => 'error',
                'code' => 'PUBLIC_API_DISABLED',
                'message' => 'External Public API access is disabled pending CEO/Owner authorization.',
                'request_id' => $requestId,
                'timestamp' => gmdate('c'),
            ], 403, ['X-Request-Id' => $requestId]);
        }

        // 4. Reject internal human JWTs; require external hbk_* consumer API key
        $apiKeyRaw = self::extractApiKey($request);
        if ($apiKeyRaw === null || !str_starts_with($apiKeyRaw, 'hbk_')) {
            self::recordAbuseFailure($db, $abuseKey, 'PUBLIC_API_KEY_REQUIRED');
            self::logGatewayRequest($db, [
                'request_id' => $requestId,
                'http_method' => $method,
                'request_path' => $path,
                'status' => 'blocked',
                'http_status' => 401,
                'latency_ms' => self::elapsedMs($startedAt),
                'request_bytes' => $rawLen,
                'error_code' => 'PUBLIC_API_KEY_REQUIRED',
                'client_ip_hash' => $ipHash,
            ]);
            Response::json([
                'success' => false,
                'status' => 'error',
                'code' => 'PUBLIC_API_KEY_REQUIRED',
                'message' => 'Valid external consumer API key required via X-Api-Key or Bearer hbk_* header.',
                'request_id' => $requestId,
                'timestamp' => gmdate('c'),
            ], 401, ['X-Request-Id' => $requestId]);
        }

        // 5. Authenticate SHA-256 key digest
        $keyHash = hash('sha256', $apiKeyRaw);
        $keyRow = $db->fetchOne(
            'SELECT k.*,
                    a.account_code, a.plan_tier, a.allowed_service_codes_json AS acct_services_json,
                    a.rpm_limit AS acct_rpm_limit, a.daily_request_limit, a.monthly_request_limit,
                    a.monthly_spend_cap_ngn, a.status AS account_status,
                    app.id AS bound_app_id, app.app_code, app.app_name, app.environment AS app_environment,
                    app.allowed_scopes_json AS app_scopes_json, app.ip_allowlist_json AS app_ip_allowlist_json,
                    app.max_payload_bytes AS app_max_payload_bytes, app.status AS app_status,
                    u.full_name AS customer_name, u.email AS customer_email, u.status AS user_status
             FROM hacos_customer_api_keys k
             INNER JOIN hacos_customer_api_accounts a ON a.id = k.api_account_id
             LEFT JOIN hacos_public_api_apps app ON app.id = k.app_id
             LEFT JOIN users u ON u.id = k.user_id
             WHERE k.key_hash = :kh
             LIMIT 1',
            ['kh' => $keyHash]
        );

        if (!$keyRow) {
            self::recordAbuseFailure($db, $abuseKey, 'INVALID_API_KEY');
            self::logGatewayRequest($db, [
                'request_id' => $requestId,
                'http_method' => $method,
                'request_path' => $path,
                'status' => 'blocked',
                'http_status' => 401,
                'latency_ms' => self::elapsedMs($startedAt),
                'request_bytes' => $rawLen,
                'error_code' => 'INVALID_API_KEY',
                'client_ip_hash' => $ipHash,
            ]);
            Response::json([
                'success' => false,
                'status' => 'error',
                'code' => 'INVALID_API_KEY',
                'message' => 'Provided API key is invalid.',
                'request_id' => $requestId,
                'timestamp' => gmdate('c'),
            ], 401, ['X-Request-Id' => $requestId]);
        }

        $accountId = (string)$keyRow['api_account_id'];
        $keyId = (string)$keyRow['id'];
        $appId = !empty($keyRow['bound_app_id']) ? (string)$keyRow['bound_app_id'] : null;
        $userId = (string)$keyRow['user_id'];
        $keyEnv = strtolower((string)($keyRow['environment'] ?? 'sandbox'));

        // Key status / expiry checks
        if (($keyRow['status'] ?? '') !== 'active') {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 401, 'API_KEY_REVOKED', 'API key has been revoked.');
        }
        if (!empty($keyRow['expires_at']) && strtotime((string)$keyRow['expires_at']) <= time()) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 401, 'API_KEY_EXPIRED', 'API key has expired.');
        }

        // Account, user, and app status checks
        if (($keyRow['user_status'] ?? 'active') !== 'active' || ($keyRow['account_status'] ?? '') !== 'active') {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'API_ACCOUNT_SUSPENDED', 'Developer API account is not active.');
        }
        if ($appId !== null && ($keyRow['app_status'] ?? '') !== 'active') {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'PUBLIC_APP_NOT_ACTIVE', 'Associated public application is not active.');
        }

        // Environment isolation check
        $requestedEnvHeader = strtolower(trim((string)($request->getHeader('x-api-environment') ?? '')));
        if ($requestedEnvHeader !== '' && $requestedEnvHeader !== $keyEnv) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'ENVIRONMENT_MISMATCH', "Key is bound to '{$keyEnv}' environment and cannot target '{$requestedEnvHeader}'.");
        }
        if ($appId !== null && !empty($keyRow['app_environment']) && strtolower((string)$keyRow['app_environment']) !== $keyEnv) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'ENVIRONMENT_MISMATCH', 'Key environment does not match application environment.');
        }

        // IP Allowlist enforcement (key override OR app allowlist)
        $keyIpList = json_decode((string)($keyRow['ip_allowlist_json'] ?? '[]'), true) ?: [];
        $appIpList = json_decode((string)($keyRow['app_ip_allowlist_json'] ?? '[]'), true) ?: [];
        $effectiveIpList = !empty($keyIpList) ? $keyIpList : $appIpList;
        if (!empty($effectiveIpList) && !self::ipMatchesAllowlist($clientIp, $effectiveIpList)) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'IP_NOT_ALLOWLISTED', 'Source IP address is not in the authorized API IP allowlist.');
        }

        // 6. Match exposed endpoint STRICTLY from hacos_public_api_endpoints (including /transactions/:reference and /receipt)
        $routeParams = [];
        $endpoint = $db->fetchOne(
            'SELECT * FROM hacos_public_api_endpoints WHERE http_method = :hm AND path_pattern = :pp LIMIT 1',
            ['hm' => $method, 'pp' => $path]
        );
        if (!$endpoint && $method === 'GET' && preg_match('#^/api/v1/public/transactions/([A-Za-z0-9._:-]{3,120})/receipt$#', $path, $m)) {
            $endpoint = $db->fetchOne(
                'SELECT * FROM hacos_public_api_endpoints WHERE http_method = "GET" AND path_pattern = "/api/v1/public/transactions/:reference" LIMIT 1'
            );
            if ($endpoint) {
                $endpoint['endpoint_key'] = 'public.transactions.receipt';
                $endpoint['summary'] = 'Retrieve Transaction Receipt / Slip';
            }
            $routeParams['reference'] = $m[1];
        } elseif (!$endpoint && $method === 'GET' && preg_match('#^/api/v1/public/transactions/([A-Za-z0-9._:-]{3,120})$#', $path, $m)) {
            $endpoint = $db->fetchOne(
                'SELECT * FROM hacos_public_api_endpoints WHERE http_method = "GET" AND path_pattern = "/api/v1/public/transactions/:reference" LIMIT 1'
            );
            $routeParams['reference'] = $m[1];
        }
        if (!$endpoint) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 404, 'ENDPOINT_NOT_EXPOSED', "Endpoint {$method} {$path} is not exposed on the Public API Gateway.");
        }
        $endpointKey = (string)$endpoint['endpoint_key'];

        if (empty($endpoint['is_enabled'])) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'PUBLIC_ENDPOINT_DISABLED', "Public endpoint '{$endpointKey}' is currently disabled.", $endpointKey);
        }

        $isRunwareDerived = !empty($endpoint['is_runware_derived'])
            || str_contains(strtolower($endpointKey . ' ' . ($endpoint['outbound_service_code'] ?? '') . ' ' . ($endpoint['linked_commercial_service_code'] ?? '') . ' ' . ($endpoint['path_pattern'] ?? '')), 'runware');
        if (!$isRunwareDerived && !empty($endpoint['linked_commercial_service_code'])) {
            $linkedProvRow = $db->fetchOne(
                'SELECT p.vendor_type FROM hacos_commercial_services s LEFT JOIN hacos_ai_providers p ON p.id = s.provider_id WHERE s.service_code = :sc LIMIT 1',
                ['sc' => (string)$endpoint['linked_commercial_service_code']]
            );
            if (strtolower((string)($linkedProvRow['vendor_type'] ?? '')) === 'runware') {
                $isRunwareDerived = true;
            }
        }
        if ($isRunwareDerived && !empty($gate['runware_standalone_api_blocked'])) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'RUNWARE_STANDALONE_RESALE_BLOCKED', 'Standalone Runware API resale is strictly prohibited.', $endpointKey);
        }

        // Payload limit validation
        $epMaxBytes = (int)($endpoint['max_payload_bytes'] ?? 65536);
        $appMaxBytes = $appId !== null ? (int)($keyRow['app_max_payload_bytes'] ?? 65536) : $epMaxBytes;
        $maxAllowedBytes = min($epMaxBytes, $appMaxBytes);
        if ($rawLen > $maxAllowedBytes) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 413, 'PAYLOAD_TOO_LARGE', "Request payload exceeds maximum limit ({$maxAllowedBytes} bytes).", $endpointKey);
        }

        // Scope validation
        $keyScopes = json_decode((string)($keyRow['scopes_json'] ?? 'null'), true);
        $appScopes = json_decode((string)($keyRow['app_scopes_json'] ?? '[]'), true) ?: [];
        $effectiveScopes = is_array($keyScopes) ? $keyScopes : $appScopes;
        if (empty($effectiveScopes)) {
            $effectiveScopes = ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'printing:read'];
        }
        $reqScope = (string)$endpoint['required_scope'];
        if (!in_array($reqScope, $effectiveScopes, true) && !in_array('*', $effectiveScopes, true)) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'INSUFFICIENT_API_SCOPE', "API key lacks required scope '{$reqScope}'.", $endpointKey);
        }

        // Service allowlist check (ignore legacy scope strings mistakenly seeded into allowed_service_codes_json)
        $keyServices = json_decode((string)($keyRow['allowed_service_codes_json'] ?? 'null'), true);
        $acctServices = json_decode((string)($keyRow['acct_services_json'] ?? '[]'), true) ?: [];
        $effectiveServicesRaw = is_array($keyServices) && !empty($keyServices) ? $keyServices : $acctServices;
        $effectiveServices = array_values(array_filter(
            array_map('strval', $effectiveServicesRaw),
            fn(string $code) => $code !== '' && !str_contains($code, ':')
        ));
        $linkedSvc = trim((string)($endpoint['linked_commercial_service_code'] ?? ''));
        if ($linkedSvc !== '' && !empty($effectiveServices) && !in_array($linkedSvc, $effectiveServices, true)) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'SERVICE_NOT_ALLOWLISTED_FOR_KEY', "Commercial service '{$linkedSvc}' is not allowlisted for this key.", $endpointKey);
        }

        // 7. Per-key RPM & daily / monthly quotas
        $rpmLimit = min(
            (int)($keyRow['rpm_limit_override'] ?: $keyRow['acct_rpm_limit'] ?: 30),
            (int)($endpoint['rate_limit_rpm'] ?: 30)
        );
        $rpmCountRow = $db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM hacos_public_api_requests WHERE api_key_id = :kid AND created_at >= DATE_SUB(NOW(), INTERVAL 60 SECOND)',
            ['kid' => $keyId]
        );
        $rpmUsed = (int)($rpmCountRow['cnt'] ?? 0);
        header('X-RateLimit-Limit: ' . $rpmLimit);
        header('X-RateLimit-Remaining: ' . max(0, $rpmLimit - $rpmUsed - 1));
        header('X-RateLimit-Reset: ' . (time() + 60));

        if ($rpmUsed >= $rpmLimit) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 429, 'RATE_LIMIT_EXCEEDED', "Per-key rate limit ({$rpmLimit} rpm) exceeded.", $endpointKey, 'rate_limited');
        }

        $dailyLimit = (int)($keyRow['daily_request_limit'] ?? 500);
        $dailyCountRow = $db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM hacos_public_api_requests WHERE api_account_id = :aid AND DATE(created_at) = CURDATE() AND status = "success"',
            ['aid' => $accountId]
        );
        if ((int)($dailyCountRow['cnt'] ?? 0) >= $dailyLimit) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 429, 'QUOTA_EXCEEDED', "Daily request quota ({$dailyLimit}) exceeded.", $endpointKey, 'rate_limited');
        }

        $monthlyLimit = (int)($keyRow['monthly_request_limit'] ?? 10000);
        $monthlyCountRow = $db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM hacos_public_api_requests WHERE api_account_id = :aid AND DATE_FORMAT(created_at, "%Y-%m") = DATE_FORMAT(NOW(), "%Y-%m") AND status = "success"',
            ['aid' => $accountId]
        );
        if ((int)($monthlyCountRow['cnt'] ?? 0) >= $monthlyLimit) {
            self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 429, 'QUOTA_EXCEEDED', "Monthly request quota ({$monthlyLimit}) exceeded.", $endpointKey, 'rate_limited');
        }

        // 8. Transaction Idempotency for mutating POST endpoints
        $idempotencyKey = null;
        $payloadSha = hash('sha256', (string)json_encode($body));
        if ($method === 'POST') {
            $rawIdem = trim((string)($request->getHeader('idempotency-key') ?? $request->getHeader('x-idempotency-key') ?? ($body['idempotency_key'] ?? '')));
            if ($rawIdem === '') {
                self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 422, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header or body.idempotency_key is required on mutating public API requests.', $endpointKey);
            }
            $idempotencyKey = mb_substr($rawIdem, 0, 120);

            $prior = $db->fetchOne(
                'SELECT * FROM hacos_public_api_requests WHERE api_account_id = :aid AND idempotency_key = :ik LIMIT 1',
                ['aid' => $accountId, 'ik' => $idempotencyKey]
            );
            if ($prior) {
                if (($prior['payload_sha256'] ?? '') !== $payloadSha || ($prior['endpoint_key'] ?? '') !== $endpointKey) {
                    self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used with a different endpoint or request payload.', $endpointKey);
                }
                $cachedSnap = json_decode((string)($prior['response_snapshot_json'] ?? 'null'), true) ?: ['success' => true];
                $cachedSnap['idempotent_replay'] = true;
                $cachedSnap['original_request_id'] = $prior['request_id'];
                Response::json($cachedSnap, (int)($prior['http_status'] ?? 200), ['X-Request-Id' => $requestId]);
            }
        }

        // 9. Environment & Live Wallet Gate Enforcement
        $requestedBilling = strtolower(trim((string)($body['billing_mode'] ?? ($keyEnv === 'production' ? 'live_wallet' : 'sandbox_dry_run'))));
        $requiresWallet = !empty($endpoint['requires_wallet_billing']);
        $billingMode = 'none';
        $isSandbox = ($keyEnv !== 'production');

        if ($requiresWallet) {
            if (!$isSandbox || $requestedBilling === 'live_wallet') {
                if ($isSandbox) {
                    self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'ENVIRONMENT_MISMATCH', 'Sandbox API key cannot invoke live_wallet billing mode.', $endpointKey);
                }
                if (empty($gate['live_wallet_billing_enabled'])) {
                    self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'LIVE_WALLET_BILLING_DISABLED', 'Live wallet billing for public API requests is disabled pending CEO/Owner authorization.', $endpointKey);
                }
                if (empty($endpoint['production_supported'])) {
                    self::rejectAndLog($db, $startedAt, $requestId, $method, $path, $rawLen, $ipHash, $accountId, $keyId, $appId, $userId, $keyEnv, 403, 'PRODUCTION_NOT_ENABLED_FOR_ENDPOINT', "Endpoint '{$endpointKey}' is currently restricted to sandbox testing.", $endpointKey);
                }
                $billingMode = 'live_wallet';
            } else {
                $billingMode = 'sandbox_dry_run';
            }
        }

        // 10. Execute approved read / sandbox / live business capability
        $execOutcome = self::executeApprovedEndpoint($db, $request, $endpoint, $keyRow, $body, $requestId, $billingMode, $isSandbox, $idempotencyKey, $routeParams);
        if (!$execOutcome['ok']) {
            self::rejectAndLog(
                $db,
                $startedAt,
                $requestId,
                $method,
                $path,
                $rawLen,
                $ipHash,
                $accountId,
                $keyId,
                $appId,
                $userId,
                $keyEnv,
                (int)$execOutcome['http_status'],
                (string)$execOutcome['error_code'],
                (string)$execOutcome['message'],
                $endpointKey,
                'failed'
            );
        }

        $respData = $execOutcome['payload'];
        $respData['request_id'] = $requestId;
        $respData['idempotent_replay'] = false;

        // Update key last_used_at
        $db->execute('UPDATE hacos_customer_api_keys SET last_used_at = NOW() WHERE id = :id', ['id' => $keyId]);

        self::logGatewayRequest($db, [
            'request_id' => $requestId,
            'idempotency_key' => $idempotencyKey,
            'payload_sha256' => $payloadSha,
            'api_account_id' => $accountId,
            'api_key_id' => $keyId,
            'app_id' => $appId,
            'user_id' => $userId,
            'endpoint_key' => $endpointKey,
            'http_method' => $method,
            'request_path' => $path,
            'environment' => $keyEnv,
            'billing_mode' => $billingMode,
            'sandbox_simulated' => $isSandbox ? 1 : 0,
            'status' => 'success',
            'http_status' => 200,
            'latency_ms' => self::elapsedMs($startedAt),
            'request_bytes' => $rawLen,
            'client_ip_hash' => $ipHash,
            'units_consumed' => (int)($execOutcome['units_consumed'] ?? 1),
            'charged_amount_ngn' => (float)($execOutcome['charged_amount_ngn'] ?? 0.0),
            'wallet_transaction_id' => $execOutcome['wallet_transaction_id'] ?? null,
            'response_snapshot' => $respData,
        ]);

        Response::json($respData, 200, ['X-Request-Id' => $requestId]);
    }

    /**
     * Executes endpoint logic with strict internal boundary & PII masking.
     */
    private static function executeApprovedEndpoint(
        Database $db,
        Request $request,
        array $endpoint,
        array $keyRow,
        array $body,
        string $requestId,
        string $billingMode,
        bool $isSandbox,
        ?string $idempotencyKey,
        array $routeParams = []
    ): array {
        $endpointKey = (string)$endpoint['endpoint_key'];
        $userId = (string)$keyRow['user_id'];
        $accountId = (string)$keyRow['api_account_id'];

        if ($endpointKey === 'public.services.list') {
            $cat = strtolower(trim((string)$request->query('category', '')));
            $rows = $db->fetchAll(
                'SELECT endpoint_key, http_method, path_pattern, service_category, summary, required_scope,
                        requires_wallet_billing, sandbox_supported, production_supported, rate_limit_rpm, max_payload_bytes
                 FROM hacos_public_api_endpoints
                 WHERE is_enabled = 1 AND is_runware_derived = 0
                 ORDER BY service_category ASC, path_pattern ASC'
            );
            $filtered = [];
            foreach ($rows as $r) {
                if ($cat !== '' && strtolower((string)$r['service_category']) !== $cat) {
                    continue;
                }
                $r['requires_wallet_billing'] = (bool)$r['requires_wallet_billing'];
                $r['sandbox_supported'] = (bool)$r['sandbox_supported'];
                $r['production_supported'] = (bool)$r['production_supported'];
                $r['rate_limit_rpm'] = (int)$r['rate_limit_rpm'];
                $r['max_payload_bytes'] = (int)$r['max_payload_bytes'];
                $filtered[] = $r;
            }
            return [
                'ok' => true,
                'units_consumed' => 1,
                'charged_amount_ngn' => 0.0,
                'wallet_transaction_id' => null,
                'payload' => [
                    'success' => true,
                    'services' => $filtered,
                    'count' => count($filtered),
                ],
            ];
        }

        if ($endpointKey === 'public.account.summary') {
            $todayRow = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM hacos_public_api_requests WHERE api_account_id = :aid AND DATE(created_at) = CURDATE() AND status = "success"',
                ['aid' => $accountId]
            );
            return [
                'ok' => true,
                'units_consumed' => 1,
                'charged_amount_ngn' => 0.0,
                'wallet_transaction_id' => null,
                'payload' => [
                    'success' => true,
                    'account' => [
                        'account_code' => $keyRow['account_code'],
                        'plan_tier' => $keyRow['plan_tier'],
                        'environment' => $keyRow['environment'],
                        'rpm_limit' => (int)($keyRow['rpm_limit_override'] ?: $keyRow['acct_rpm_limit'] ?: 30),
                        'daily_request_limit' => (int)$keyRow['daily_request_limit'],
                        'monthly_request_limit' => (int)$keyRow['monthly_request_limit'],
                        'daily_requests_used' => (int)($todayRow['cnt'] ?? 0),
                        'monthly_spend_cap_ngn' => (float)$keyRow['monthly_spend_cap_ngn'],
                        'scopes' => json_decode((string)($keyRow['scopes_json'] ?? 'null'), true)
                            ?: (json_decode((string)($keyRow['app_scopes_json'] ?? '[]'), true) ?: []),
                    ],
                ],
            ];
        }

        if ($endpointKey === 'public.pricing.list') {
            $domain = strtolower(trim((string)$request->query('domain', '')));
            $pricing = HacosDeveloperPricingService::listPublicApprovedPricing($db, $domain);
            return [
                'ok' => true,
                'units_consumed' => 1,
                'charged_amount_ngn' => 0.0,
                'wallet_transaction_id' => null,
                'payload' => [
                    'success' => true,
                    'currency' => 'NGN',
                    'pricing' => $pricing,
                    'count' => count($pricing),
                    'note' => 'Only CEO-approved developer API pricing is published here. Retail prices remain separate.',
                ],
            ];
        }

        if ($endpointKey === 'public.transactions.status' || $endpointKey === 'public.transactions.receipt') {
            $ref = trim((string)($routeParams['reference'] ?? $request->query('reference', '')));
            if ($ref === '') {
                return ['ok' => false, 'http_status' => 422, 'error_code' => 'INVALID_INPUT', 'message' => 'Transaction reference is required.'];
            }
            $row = $db->fetchOne(
                'SELECT request_id, idempotency_key, endpoint_key, environment, billing_mode, sandbox_simulated,
                        status, http_status, charged_amount_ngn, wallet_transaction_id, error_code, response_snapshot_json, created_at
                 FROM hacos_public_api_requests
                 WHERE api_account_id = :aid AND (request_id = :r1 OR idempotency_key = :r2)
                 LIMIT 1',
                ['aid' => $accountId, 'r1' => $ref, 'r2' => $ref]
            );
            if (!$row) {
                return ['ok' => false, 'http_status' => 404, 'error_code' => 'TRANSACTION_NOT_FOUND', 'message' => 'Transaction not found for this API account.'];
            }
            $snap = json_decode((string)($row['response_snapshot_json'] ?? 'null'), true) ?: [];
            unset($snap['execution']['provider_used'], $snap['execution']['failover_used'], $snap['provider_used'], $snap['failover_used']);
            $txPayload = [
                'reference' => (string)$row['request_id'],
                'idempotency_key' => $row['idempotency_key'],
                'endpoint_key' => $row['endpoint_key'],
                'environment' => $row['environment'],
                'billing_mode' => $row['billing_mode'],
                'sandbox_simulated' => !empty($row['sandbox_simulated']),
                'status' => $snap['status'] ?? $row['status'],
                'http_status' => (int)$row['http_status'],
                'charged_amount_ngn' => (float)$row['charged_amount_ngn'],
                'wallet_transaction_id' => $row['wallet_transaction_id'],
                'error_code' => $row['error_code'],
                'fulfillment' => $snap['fulfillment'] ?? null,
                'verification' => $snap['verification'] ?? null,
                'created_at' => $row['created_at'],
            ];
            if ($endpointKey === 'public.transactions.receipt') {
                return [
                    'ok' => true,
                    'units_consumed' => 1,
                    'charged_amount_ngn' => 0.0,
                    'wallet_transaction_id' => null,
                    'payload' => [
                        'success' => true,
                        'receipt' => [
                            'receipt_number' => 'RCPT-' . strtoupper(substr(hash('sha256', (string)$row['request_id']), 0, 10)),
                            'issuer' => 'HAMBAK TECH & SERVICES',
                            'issued_at' => gmdate('c'),
                            'transaction_date' => $row['created_at'],
                            'account_code' => $keyRow['account_code'],
                            'currency' => 'NGN',
                            'amount_charged_ngn' => (float)$row['charged_amount_ngn'],
                            'billing_mode' => $row['billing_mode'],
                            'sandbox_simulated' => !empty($row['sandbox_simulated']),
                            'status' => $txPayload['status'],
                            'service' => $row['endpoint_key'],
                            'reference' => $txPayload['reference'],
                            'wallet_transaction_id' => $row['wallet_transaction_id'],
                            'details' => $txPayload['fulfillment'] ?? $txPayload['verification'] ?? new \stdClass(),
                            'disclaimer' => !empty($row['sandbox_simulated'])
                                ? 'SANDBOX RECEIPT — Not a valid proof of live payment or sovereign verification.'
                                : 'Official API Transaction Receipt.',
                        ],
                    ],
                ];
            }
            return [
                'ok' => true,
                'units_consumed' => 1,
                'charged_amount_ngn' => 0.0,
                'wallet_transaction_id' => null,
                'payload' => [
                    'success' => true,
                    'transaction' => $txPayload,
                ],
            ];
        }

        if ($endpointKey === 'public.telecom.plans') {
            $net = strtoupper(trim((string)$request->query('network', '')));
            $plans = [];
            $source = 'live_telecom_plans';
            try {
                // Query authoritative `telecom_plans` table first, fallback to `data_plans` if absent
                $table = 'telecom_plans';
                $cols = self::getTableColumns($db, 'telecom_plans');
                if (empty($cols)) {
                    $table = 'data_plans';
                    $cols = self::getTableColumns($db, 'data_plans');
                    $source = 'live_data_plans';
                }
                if (!empty($cols)) {
                    $codeCol = in_array('plan_code', $cols, true)
                        ? 'COALESCE(NULLIF(plan_code, ""), id)'
                        : (in_array('provider_plan_id', $cols, true) ? 'COALESCE(NULLIF(provider_plan_id, ""), id)' : 'id');
                    $nameCol = in_array('name', $cols, true) ? 'name' : 'id';
                    $netCol = in_array('network', $cols, true) ? 'UPPER(network)' : '"UNKNOWN"';
                    $valCol = in_array('validity', $cols, true) ? 'validity' : '""';
                    $priceCol = in_array('selling_price', $cols, true) ? 'selling_price' : (in_array('price', $cols, true) ? 'price' : '0');
                    $wsCol = in_array('wholesale_cost', $cols, true) ? 'COALESCE(wholesale_cost, 0)' : (in_array('cost_price', $cols, true) ? 'COALESCE(cost_price, 0)' : '0');
                    $activeWhere = in_array('is_active', $cols, true) ? 'WHERE is_active = 1' : 'WHERE 1=1';
                    $rows = $db->fetchAll(
                        "SELECT {$codeCol} AS plan_code, {$netCol} AS network, {$nameCol} AS name, {$valCol} AS validity,
                                {$priceCol} AS amount_ngn, {$wsCol} AS ws_internal
                         FROM `{$table}` {$activeWhere}
                         ORDER BY network ASC, amount_ngn ASC LIMIT 250"
                    );
                    foreach ($rows as $r) {
                        $rowNet = strtoupper(trim((string)($r['network'] ?? '')));
                        if ($net !== '' && $rowNet !== $net) {
                            continue;
                        }
                        $amt = round((float)($r['amount_ngn'] ?? 0), 2);
                        $ws = round((float)($r['ws_internal'] ?? 0), 2);
                        // Exclude loss-making / unpriced plans from public developer catalogue without touching retail rows
                        if ($amt <= 0 || ($ws > 0 && $amt < $ws)) {
                            continue;
                        }
                        $plans[] = [
                            'network' => $rowNet,
                            'plan_code' => (string)$r['plan_code'],
                            'name' => (string)$r['name'],
                            'validity' => (string)($r['validity'] ?? ''),
                            'amount_ngn' => $amt,
                            'currency' => 'NGN',
                        ];
                    }
                }
            } catch (Throwable) {
                $source = 'catalogue_unavailable';
            }
            return [
                'ok' => true,
                'units_consumed' => 1,
                'charged_amount_ngn' => 0.0,
                'wallet_transaction_id' => null,
                'payload' => [
                    'success' => true,
                    'network' => $net ?: 'ALL',
                    'source' => $source,
                    'plans' => $plans,
                    'count' => count($plans),
                ],
            ];
        }

        if ($endpointKey === 'public.cable.packages') {
            $prov = strtoupper(trim((string)$request->query('provider', '')));
            $packages = [];
            $source = 'live_cable_packages';
            try {
                $cols = self::getTableColumns($db, 'cable_packages');
                if (!empty($cols)) {
                    $codeCol = in_array('code', $cols, true) ? 'COALESCE(NULLIF(code, ""), id)' : 'id';
                    $provCol = in_array('provider', $cols, true) ? 'UPPER(provider)' : '"CABLE"';
                    $priceCol = in_array('price', $cols, true) ? 'price' : '0';
                    $rows = $db->fetchAll(
                        "SELECT {$codeCol} AS package_code, {$provCol} AS provider, name, {$priceCol} AS amount_ngn
                         FROM cable_packages WHERE is_active = 1 ORDER BY provider ASC, amount_ngn ASC LIMIT 200"
                    );
                    foreach ($rows as $r) {
                        $rowProv = strtoupper(trim((string)($r['provider'] ?? '')));
                        if ($prov !== '' && $rowProv !== $prov) {
                            continue;
                        }
                        $packages[] = [
                            'provider' => $rowProv,
                            'package_code' => (string)$r['package_code'],
                            'name' => (string)$r['name'],
                            'amount_ngn' => round((float)($r['amount_ngn'] ?? 0), 2),
                            'currency' => 'NGN',
                        ];
                    }
                }
            } catch (Throwable) {
                $source = 'catalogue_unavailable';
            }
            return [
                'ok' => true,
                'units_consumed' => 1,
                'charged_amount_ngn' => 0.0,
                'wallet_transaction_id' => null,
                'payload' => [
                    'success' => true,
                    'provider' => $prov ?: 'ALL',
                    'source' => $source,
                    'packages' => $packages,
                    'count' => count($packages),
                ],
            ];
        }

        if ($endpointKey === 'public.printing.catalog') {
            $categories = [];
            $source = 'live_printing_categories';
            try {
                $cols = self::getTableColumns($db, 'printing_categories');
                if (!empty($cols)) {
                    $keyCol = in_array('category_key', $cols, true) ? 'category_key' : 'id';
                    $descCol = in_array('description', $cols, true) ? 'description' : '""';
                    $unitCol = in_array('unit_label', $cols, true) ? 'unit_label' : '"unit"';
                    $rateCol = in_array('base_rate', $cols, true) ? 'base_rate' : '0';
                    $minCol = in_array('min_quantity', $cols, true) ? 'min_quantity' : '1';
                    $rows = $db->fetchAll(
                        "SELECT {$keyCol} AS code, name, {$descCol} AS description, {$unitCol} AS unit_label,
                                {$rateCol} AS starting_rate_ngn, {$minCol} AS min_quantity
                         FROM printing_categories WHERE is_active = 1 ORDER BY display_order ASC, name ASC LIMIT 100"
                    );
                    foreach ($rows as $r) {
                        $categories[] = [
                            'code' => (string)$r['code'],
                            'name' => (string)$r['name'],
                            'description' => (string)($r['description'] ?? ''),
                            'unit_label' => (string)($r['unit_label'] ?? 'unit'),
                            'starting_rate_ngn' => round((float)($r['starting_rate_ngn'] ?? 0), 2),
                            'min_quantity' => max(1, (int)($r['min_quantity'] ?? 1)),
                            'currency' => 'NGN',
                        ];
                    }
                }
            } catch (Throwable) {
                $source = 'catalogue_unavailable';
            }
            return [
                'ok' => true,
                'units_consumed' => 1,
                'charged_amount_ngn' => 0.0,
                'wallet_transaction_id' => null,
                'payload' => [
                    'success' => true,
                    'source' => $source,
                    'categories' => $categories,
                    'count' => count($categories),
                ],
            ];
        }

        // Mutating business capability endpoints
        $chargeAmountNgn = 0.0;
        $externalCostNgn = 0.0;
        $walletTxId = null;
        $svcCode = (string)($endpoint['linked_commercial_service_code'] ?? '');
        $outboundKey = (string)($endpoint['outbound_service_code'] ?? '');

        // Validate endpoint-specific required inputs
        $validation = self::validateEndpointInput($endpointKey, $body);
        if (!$validation['valid']) {
            return [
                'ok' => false,
                'http_status' => 422,
                'error_code' => 'INVALID_INPUT',
                'message' => (string)$validation['error'],
            ];
        }

        // Pre-check enabled outbound route BEFORE debiting customer wallet (prevents orphaned debits!)
        if ($billingMode === 'live_wallet' && in_array($outboundKey, ['airtime', 'data', 'cable', 'electricity', 'exam_pin', 'nin_verify', 'bvn_verify'], true)) {
            if (!HacosOutboundProviderService::hasEnabledRoute($db, $outboundKey, 'NG', 'live')) {
                return [
                    'ok' => false,
                    'http_status' => 503,
                    'error_code' => 'OUTBOUND_ROUTE_UNAVAILABLE',
                    'message' => "Live fulfillment route for '{$outboundKey}' is not enabled or is currently unavailable.",
                ];
            }
        }

        $debitRef = null;
        $pricingResolved = null;
        if ($billingMode === 'live_wallet') {
            $pricingResolved = self::resolveAuthoritativeCharge($db, $endpointKey, $svcCode, $body);
            if (empty($pricingResolved['ok'])) {
                return [
                    'ok' => false,
                    'http_status' => (int)($pricingResolved['http_status'] ?? 422),
                    'error_code' => (string)($pricingResolved['error_code'] ?? 'INVALID_TARIFF_AMOUNT'),
                    'message' => (string)($pricingResolved['message'] ?? 'Unable to resolve approved developer pricing for this request.'),
                ];
            }
            $chargeAmountNgn = round((float)$pricingResolved['charge_amount_ngn'], 2);
            $externalCostNgn = round((float)($pricingResolved['external_cost_ngn'] ?? 0.0), 2);
            if ($chargeAmountNgn <= 0) {
                return [
                    'ok' => false,
                    'http_status' => 422,
                    'error_code' => 'INVALID_TARIFF_AMOUNT',
                    'message' => 'Approved developer tariff amount must be greater than zero for live wallet billing.',
                ];
            }

            // Monthly spend cap check
            $spentRow = $db->fetchOne(
                'SELECT COALESCE(SUM(charged_amount_ngn), 0) AS total
                 FROM hacos_public_api_requests
                 WHERE api_account_id = :aid AND DATE_FORMAT(created_at, "%Y-%m") = DATE_FORMAT(NOW(), "%Y-%m") AND status = "success"',
                ['aid' => $accountId]
            );
            $monthlyCap = (float)($keyRow['monthly_spend_cap_ngn'] ?? 50000);
            if (((float)($spentRow['total'] ?? 0) + $chargeAmountNgn) > $monthlyCap) {
                return [
                    'ok' => false,
                    'http_status' => 429,
                    'error_code' => 'MONTHLY_SPEND_CAP_EXCEEDED',
                    'message' => "Monthly NGN spend cap ({$monthlyCap}) exceeded.",
                ];
            }

            $debitRef = 'PUBAPI-' . strtoupper(substr(bin2hex(random_bytes(5)), 0, 10));
            try {
                $walletService = new WalletService();
                $tx = $walletService->debit(
                    $userId,
                    $chargeAmountNgn,
                    'public_api_gateway',
                    $debitRef,
                    "Public API request ({$endpointKey})",
                    'public_api',
                    [
                        'endpoint_key' => $endpointKey,
                        'api_account_id' => $accountId,
                        'request_id' => $requestId,
                        'pricing_source' => $pricingResolved['source'] ?? 'hacos_developer_api_pricing',
                    ],
                    $idempotencyKey
                );
                $walletTxId = (string)($tx['transaction_id'] ?? '');
            } catch (Throwable $e) {
                return [
                    'ok' => false,
                    'http_status' => 422,
                    'error_code' => 'WALLET_DEBIT_FAILED',
                    'message' => $e->getMessage(),
                ];
            }

            // Record idempotent billing usage ledger row so wallet reconciliation matches
            self::recordBillingUsageSafe($db, $accountId, $userId, $requestId, $svcCode ?: strtoupper($endpointKey), $chargeAmountNgn, $externalCostNgn, $walletTxId, 'live_wallet');
        }

        // Dispatch via Phase P outbound provider service (NO fabricated live responses; zero internal provider leaks!)
        $externalExecutionMeta = ['mode' => $isSandbox ? 'sandbox_simulated' : 'live', 'reference' => $requestId];
        $outOutcome = null;

        if (in_array($outboundKey, ['airtime', 'data', 'cable', 'electricity', 'exam_pin', 'nin_verify', 'bvn_verify'], true)) {
            $opMap = [
                'airtime' => 'airtime_purchase',
                'data' => 'data_purchase',
                'cable' => 'cable_subscription',
                'electricity' => 'electricity_vend',
                'exam_pin' => 'exam_pin_purchase',
                'nin_verify' => 'nin_verify',
                'bvn_verify' => 'bvn_verify',
            ];
            $sysCtx = [
                'user_id' => $userId,
                'user' => ['id' => $userId, 'role' => 'gateway_service', 'full_name' => 'Public API Gateway'],
                'role' => 'gateway_service',
                'is_ceo' => false,
                'is_primary_superadmin' => false,
                'is_department_scoped' => false,
                'scoped_departments' => [],
                'country_scope' => 'NG',
                'permissions' => ['hacos.integrations.execute', 'hacos.integrations.view'],
            ];
            $outPayload = $body;
            $outPayload['country_code'] = 'NG';
            $outFailedReason = null;
            try {
                $outOutcome = HacosOutboundProviderService::executeOutbound($db, $sysCtx, [
                    'business_service_key' => $outboundKey,
                    'operation' => $opMap[$outboundKey],
                    'country_code' => 'NG',
                    'mode' => $isSandbox ? 'sandbox_test' : 'live',
                    'idempotency_key' => 'pub_' . $requestId,
                    'return_errors_only' => true,
                    'payload' => $outPayload,
                ], $request);
                if (empty($outOutcome['ok'])) {
                    $outFailedReason = (string)($outOutcome['message'] ?? 'Fulfillment request could not be completed.');
                }
            } catch (Throwable $outErr) {
                $outFailedReason = $outErr->getMessage();
            }

            if ($outFailedReason !== null) {
                $refunded = false;
                if ($billingMode === 'live_wallet' && $chargeAmountNgn > 0 && $walletTxId !== null && $debitRef !== null) {
                    try {
                        $walletService = new WalletService();
                        $walletService->credit(
                            $userId,
                            $chargeAmountNgn,
                            'refund',
                            'REFUND_' . $debitRef,
                            "Automatic refund for failed Public API execution ({$endpointKey})",
                            'public_api_refund',
                            [
                                'original_reference' => $debitRef,
                                'wallet_transaction_id' => $walletTxId,
                                'request_id' => $requestId,
                                'failure_reason' => mb_substr($outFailedReason, 0, 200),
                            ],
                            $idempotencyKey !== null ? ('refund:' . $idempotencyKey) : ('refund:' . $requestId)
                        );
                        $refunded = true;
                        self::reverseBillingUsageSafe($db, $accountId, $requestId);
                    } catch (Throwable $refundErr) {
                        Security::logPrivateError('PublicApiRefundFailure', $refundErr);
                    }
                }
                self::tryDispatchWebhook(
                    $db,
                    $accountId,
                    $userId,
                    $refunded ? 'transaction.refunded' : 'transaction.failed',
                    [
                        'reference' => $requestId,
                        'endpoint_key' => $endpointKey,
                        'status' => $refunded ? 'refunded' : 'failed',
                        'charged_amount_ngn' => $chargeAmountNgn,
                        'refunded' => $refunded,
                    ],
                    $requestId,
                    $isSandbox ? 'sandbox' : 'production'
                );
                return [
                    'ok' => false,
                    'http_status' => 502,
                    'error_code' => $refunded ? 'FULFILLMENT_FAILED_REFUNDED' : 'FULFILLMENT_FAILED',
                    'message' => $refunded
                        ? 'Fulfillment failed; the debited wallet amount has been automatically refunded.'
                        : 'Service fulfillment could not be completed at this time. Please retry or contact support with your request ID.',
                ];
            }

            // Neutral external execution metadata (NEVER expose internal provider_key or failover flags!)
            $externalExecutionMeta = [
                'mode' => $isSandbox ? 'sandbox_simulated' : 'live',
                'reference' => (string)($outOutcome['request_id'] ?? $requestId),
            ];
        }

        // Build clean, normalized external payload (ZERO internal provider names, zero wholesale cost, masked PII, zero fabricated live values)
        $resultPayload = [
            'success' => true,
            'endpoint_key' => $endpointKey,
            'status' => $isSandbox ? 'sandbox_simulated' : 'completed',
            'environment' => $isSandbox ? 'sandbox' : 'production',
            'billing_mode' => $billingMode,
            'charged_amount_ngn' => $chargeAmountNgn,
            'wallet_transaction_id' => $walletTxId,
            'execution' => $externalExecutionMeta,
        ];

        $outData = is_array($outOutcome['data'] ?? null) ? $outOutcome['data'] : [];
        if ($endpointKey === 'public.identity.nin_verify') {
            $nin = preg_replace('/\D/', '', (string)($body['nin'] ?? ''));
            if ($isSandbox) {
                $resultPayload['verification'] = [
                    'verified' => false,
                    'sandbox_simulated' => true,
                    'nin_masked' => substr($nin, 0, 3) . '*******' . substr($nin, -1),
                    'match_status' => 'sandbox_simulated',
                    'note' => 'Sandbox simulation only — no live sovereign registry check performed.',
                ];
            } else {
                $isVerified = !empty($outData['verified']) || (($outData['status'] ?? '') === 'verified');
                $resultPayload['verification'] = [
                    'verified' => $isVerified,
                    'sandbox_simulated' => false,
                    'nin_masked' => substr($nin, 0, 3) . '*******' . substr($nin, -1),
                    'full_name' => $outData['full_name'] ?? null,
                    'match_status' => $isVerified ? ($outData['match_status'] ?? 'verified') : 'unverified',
                ];
            }
        } elseif ($endpointKey === 'public.identity.bvn_verify') {
            $bvn = preg_replace('/\D/', '', (string)($body['bvn'] ?? ''));
            if ($isSandbox) {
                $resultPayload['verification'] = [
                    'verified' => false,
                    'sandbox_simulated' => true,
                    'bvn_masked' => substr($bvn, 0, 3) . '*******' . substr($bvn, -1),
                    'match_status' => 'sandbox_simulated',
                    'note' => 'Sandbox simulation only — no live bank registry check performed.',
                ];
            } else {
                $isVerified = !empty($outData['verified']) || (($outData['status'] ?? '') === 'verified');
                $resultPayload['verification'] = [
                    'verified' => $isVerified,
                    'sandbox_simulated' => false,
                    'bvn_masked' => substr($bvn, 0, 3) . '*******' . substr($bvn, -1),
                    'full_name' => $outData['full_name'] ?? null,
                    'match_status' => $isVerified ? ($outData['match_status'] ?? 'verified') : 'unverified',
                ];
            }
        } elseif (in_array($endpointKey, ['public.telecom.airtime', 'public.telecom.data'], true)) {
            $phone = (string)($body['phone'] ?? '');
            $telRef = $isSandbox
                ? ('SBX-TEL-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)))
                : (isset($outData['reference']) ? (string)$outData['reference'] : null);
            $resultPayload['fulfillment'] = [
                'reference' => $telRef,
                'network' => strtoupper((string)($body['network'] ?? 'MTN')),
                'phone_masked' => strlen($phone) >= 7 ? substr($phone, 0, 4) . '****' . substr($phone, -3) : $phone,
                'plan_code' => $body['plan_code'] ?? null,
                'face_value_ngn' => $endpointKey === 'public.telecom.data'
                    ? (float)($pricingResolved['unit_price_ngn'] ?? 0)
                    : (float)($body['amount_ngn'] ?? 0),
                'sandbox_simulated' => $isSandbox,
            ];
        } elseif ($endpointKey === 'public.bills.cable') {
            $sc = (string)($body['smartcard_number'] ?? '');
            $cblRef = $isSandbox
                ? ('SBX-CBL-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)))
                : (isset($outData['reference']) ? (string)$outData['reference'] : null);
            $resultPayload['fulfillment'] = [
                'reference' => $cblRef,
                'provider' => strtoupper((string)($body['provider'] ?? '')),
                'smartcard_masked' => strlen($sc) >= 6 ? substr($sc, 0, 3) . '****' . substr($sc, -3) : $sc,
                'package_code' => (string)($body['package_code'] ?? ''),
                'sandbox_simulated' => $isSandbox,
            ];
        } elseif ($endpointKey === 'public.bills.electricity') {
            $elcRef = $isSandbox
                ? ('SBX-ELC-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)))
                : (isset($outData['reference']) ? (string)$outData['reference'] : null);
            $resultPayload['fulfillment'] = [
                'reference' => $elcRef,
                'disco' => strtoupper((string)($body['disco'] ?? '')),
                'meter_type' => strtolower((string)($body['meter_type'] ?? 'prepaid')),
                'token' => $isSandbox ? 'SANDBOX-NO-LIVE-TOKEN' : ($outData['token'] ?? null),
                'amount_ngn' => (float)($body['amount_ngn'] ?? 0),
                'sandbox_simulated' => $isSandbox,
            ];
        } elseif ($endpointKey === 'public.education.exam_pin') {
            $qty = max(1, min(10, (int)($body['quantity'] ?? 1)));
            $eduRef = $isSandbox
                ? ('SBX-EDU-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)))
                : (isset($outData['reference']) ? (string)$outData['reference'] : null);
            $resultPayload['fulfillment'] = [
                'reference' => $eduRef,
                'exam_body' => strtoupper((string)($body['exam_body'] ?? '')),
                'quantity' => $qty,
                'pins' => $isSandbox ? [] : (is_array($outData['pins'] ?? null) ? $outData['pins'] : []),
                'sandbox_simulated' => $isSandbox,
            ];
        }

        // Dispatch signed outbound webhook asynchronously/best-effort
        self::tryDispatchWebhook(
            $db,
            $accountId,
            $userId,
            'transaction.completed',
            [
                'reference' => $requestId,
                'endpoint_key' => $endpointKey,
                'status' => $resultPayload['status'],
                'environment' => $resultPayload['environment'],
                'charged_amount_ngn' => $chargeAmountNgn,
                'sandbox_simulated' => $isSandbox,
            ],
            $requestId,
            $isSandbox ? 'sandbox' : 'production'
        );

        return [
            'ok' => true,
            'units_consumed' => 1,
            'charged_amount_ngn' => $chargeAmountNgn,
            'wallet_transaction_id' => $walletTxId,
            'payload' => $resultPayload,
        ];
    }

    /**
     * Resolve authoritative server-side developer pricing (NEVER trusts caller amount_ngn for fixed SKUs).
     * Blocks unapproved, paused, or loss-protected below-cost items automatically.
     *
     * @return array<string, mixed>
     */
    private static function resolveAuthoritativeCharge(Database $db, string $endpointKey, string $svcCode, array $body): array
    {
        // Load base service row from separate developer pricing table (or reject if unapproved)
        $baseRow = $svcCode !== ''
            ? $db->fetchOne(
                'SELECT * FROM `hacos_developer_api_pricing` WHERE `service_key` = ? LIMIT 1',
                [strtoupper($svcCode)]
            )
            : null;
        if ($baseRow && (!empty($baseRow['loss_protected']) || strtolower((string)($baseRow['status'] ?? '')) === 'blocked_loss')) {
            return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_LOSS_PROTECTED', 'message' => 'This service pricing is held for CEO pricing review.'];
        }
        $baseApproved = $baseRow && !empty($baseRow['ceo_approved']) && strtolower((string)($baseRow['status'] ?? '')) === 'approved';
        $devFee = $baseApproved ? round((float)($baseRow['developer_fee_ngn'] ?? 0), 2) : 0.0;
        $baseWholesale = $baseRow ? round((float)($baseRow['wholesale_cost_ngn'] ?? 0), 2) : 0.0;

        if ($endpointKey === 'public.telecom.data') {
            $planCode = strtoupper(trim((string)($body['plan_code'] ?? '')));
            $planRow = $db->fetchOne(
                'SELECT * FROM `hacos_developer_api_pricing` WHERE `service_domain` = "data" AND UPPER(`service_key`) = ? LIMIT 1',
                [$planCode]
            );
            if ($planRow) {
                if (!empty($planRow['loss_protected']) || strtolower((string)$planRow['status']) === 'blocked_loss') {
                    return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_LOSS_PROTECTED', 'message' => 'Selected data plan is blocked pending CEO pricing review.'];
                }
                if (empty($planRow['ceo_approved']) || strtolower((string)$planRow['status']) !== 'approved') {
                    return ['ok' => false, 'http_status' => 422, 'error_code' => 'DEVELOPER_PRICE_NOT_APPROVED', 'message' => 'Developer API price for this plan awaits CEO approval.'];
                }
                $unit = round((float)$planRow['developer_unit_price_ngn'], 2);
                $fee = round((float)$planRow['developer_fee_ngn'], 2);
                $ws = round((float)$planRow['wholesale_cost_ngn'], 2);
                $total = round($unit + $fee, 2);
                if ($ws > 0 && $total < $ws) {
                    return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_LOSS_PROTECTED', 'message' => 'Calculated developer price is below wholesale cost safeguard.'];
                }
                return ['ok' => true, 'charge_amount_ngn' => $total, 'unit_price_ngn' => $unit, 'external_cost_ngn' => $ws, 'source' => 'hacos_developer_api_pricing'];
            }
            return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_UNAVAILABLE', 'message' => "No approved developer API pricing found for data plan '{$planCode}'."];
        }

        if ($endpointKey === 'public.bills.cable') {
            $pkgCode = strtoupper(trim((string)($body['package_code'] ?? '')));
            $pkgRow = $db->fetchOne(
                'SELECT * FROM `hacos_developer_api_pricing` WHERE `service_domain` = "cable" AND UPPER(`service_key`) = ? LIMIT 1',
                [$pkgCode]
            );
            if ($pkgRow) {
                if (!empty($pkgRow['loss_protected']) || strtolower((string)$pkgRow['status']) === 'blocked_loss') {
                    return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_LOSS_PROTECTED', 'message' => 'Selected cable package is blocked pending CEO pricing review.'];
                }
                if (empty($pkgRow['ceo_approved']) || strtolower((string)$pkgRow['status']) !== 'approved') {
                    return ['ok' => false, 'http_status' => 422, 'error_code' => 'DEVELOPER_PRICE_NOT_APPROVED', 'message' => 'Developer API price for this cable package awaits CEO approval.'];
                }
                $unit = round((float)$pkgRow['developer_unit_price_ngn'], 2);
                $fee = round((float)$pkgRow['developer_fee_ngn'], 2);
                $ws = round((float)$pkgRow['wholesale_cost_ngn'], 2);
                $total = round($unit + $fee, 2);
                if ($ws > 0 && $total < $ws) {
                    return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_LOSS_PROTECTED', 'message' => 'Calculated developer price is below wholesale cost safeguard.'];
                }
                return ['ok' => true, 'charge_amount_ngn' => $total, 'unit_price_ngn' => $unit, 'external_cost_ngn' => $ws, 'source' => 'hacos_developer_api_pricing'];
            }
            return ['ok' => false, 'http_status' => 422, 'error_code' => 'PACKAGE_UNAVAILABLE', 'message' => "No approved developer API pricing found for cable package '{$pkgCode}'."];
        }

        if ($endpointKey === 'public.telecom.airtime' || $endpointKey === 'public.bills.electricity') {
            if (!$baseApproved) {
                return ['ok' => false, 'http_status' => 422, 'error_code' => 'DEVELOPER_PRICE_NOT_APPROVED', 'message' => 'Base developer API tariff awaits CEO approval before live wallet billing.'];
            }
            $face = round((float)($body['amount_ngn'] ?? 0), 2);
            $minAmt = $endpointKey === 'public.telecom.airtime' ? 50.0 : 500.0;
            $maxAmt = $endpointKey === 'public.telecom.airtime' ? 50000.0 : 500000.0;
            if ($face < $minAmt || $face > $maxAmt) {
                return ['ok' => false, 'http_status' => 422, 'error_code' => 'INVALID_AMOUNT_BOUNDS', 'message' => "amount_ngn must be between {$minAmt} and {$maxAmt}."];
            }
            return [
                'ok' => true,
                'charge_amount_ngn' => round($face + $devFee, 2),
                'unit_price_ngn' => $face,
                'external_cost_ngn' => $face,
                'source' => 'hacos_developer_api_pricing',
            ];
        }

        if ($endpointKey === 'public.education.exam_pin') {
            $examBody = strtoupper(trim((string)($body['exam_body'] ?? '')));
            $qty = max(1, min(10, (int)($body['quantity'] ?? 1)));
            $examRow = $db->fetchOne(
                'SELECT * FROM `hacos_developer_api_pricing` WHERE `service_domain` = "education" AND UPPER(`service_key`) = ? LIMIT 1',
                [$examBody]
            );
            if (!$examRow || empty($examRow['ceo_approved']) || strtolower((string)$examRow['status']) !== 'approved') {
                return ['ok' => false, 'http_status' => 422, 'error_code' => 'DEVELOPER_PRICE_NOT_APPROVED', 'message' => "Approved developer pricing for '{$examBody}' exam PIN is not configured."];
            }
            $unit = round((float)$examRow['developer_unit_price_ngn'], 2);
            $fee = round((float)$examRow['developer_fee_ngn'], 2);
            $ws = round((float)$examRow['wholesale_cost_ngn'], 2);
            $total = round(($unit + $fee) * $qty, 2);
            if ($ws > 0 && $total < ($ws * $qty)) {
                return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_LOSS_PROTECTED', 'message' => 'Exam PIN price is below wholesale cost safeguard.'];
            }
            return ['ok' => true, 'charge_amount_ngn' => $total, 'unit_price_ngn' => $unit, 'external_cost_ngn' => round($ws * $qty, 2), 'source' => 'hacos_developer_api_pricing'];
        }

        // Fixed unit-rate endpoints (NIN / BVN verify)
        if (!$baseApproved) {
            return ['ok' => false, 'http_status' => 422, 'error_code' => 'DEVELOPER_PRICE_NOT_APPROVED', 'message' => 'Approved developer API unit price awaits CEO approval before live wallet billing.'];
        }
        $unit = round((float)($baseRow['developer_unit_price_ngn'] ?? 0), 2);
        $total = round($unit + $devFee, 2);
        if ($baseWholesale > 0 && $total < $baseWholesale) {
            return ['ok' => false, 'http_status' => 422, 'error_code' => 'PLAN_LOSS_PROTECTED', 'message' => 'Verification price is below wholesale cost safeguard.'];
        }
        return ['ok' => true, 'charge_amount_ngn' => $total, 'unit_price_ngn' => $unit, 'external_cost_ngn' => $baseWholesale, 'source' => 'hacos_developer_api_pricing'];
    }

    private static function recordBillingUsageSafe(
        Database $db,
        string $accountId,
        string $userId,
        string $requestId,
        string $serviceCode,
        float $chargedNgn,
        float $externalCostNgn,
        ?string $walletTxId,
        string $billingMode
    ): void {
        try {
            $periodKey = gmdate('Y-m');
            $existing = $db->fetchOne(
                'SELECT id FROM `hacos_billing_usage_records` WHERE `api_account_id` = ? AND `source_request_id` = ? LIMIT 1',
                [$accountId, $requestId]
            );
            if ($existing) {
                return;
            }
            $internalCost = 2.50;
            $margin = round($chargedNgn - $externalCostNgn - $internalCost, 2);
            $id = 'hbur_' . bin2hex(random_bytes(6));
            $db->execute(
                'INSERT INTO `hacos_billing_usage_records`
                 (`id`, `api_account_id`, `user_id`, `source_request_id`, `service_code`, `period_key`, `units_consumed`,
                  `covered_by_allowance`, `billing_mode`, `external_provider_cost_ngn`, `internal_operational_cost_ngn`,
                  `gross_list_price_ngn`, `discount_amount_ngn`, `net_billable_ngn`, `gross_margin_ngn`, `wallet_transaction_id`, `reconciliation_status`)
                 VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, 0.00, ?, ?, ?, "settled")',
                [$id, $accountId, $userId, $requestId, $serviceCode, $periodKey, $billingMode, $externalCostNgn, $internalCost, $chargedNgn, $chargedNgn, $margin, $walletTxId]
            );
            $sub = $db->fetchOne(
                'SELECT id, requests_consumed, included_requests_snapshot FROM `hacos_commercial_subscriptions` WHERE `api_account_id` = ? AND `period_key` = ? AND `status` = "active" LIMIT 1',
                [$accountId, $periodKey]
            );
            if ($sub) {
                $nextConsumed = ((int)$sub['requests_consumed']) + 1;
                $nextOverage = max(0, $nextConsumed - (int)$sub['included_requests_snapshot']);
                $db->execute(
                    'UPDATE `hacos_commercial_subscriptions` SET `requests_consumed` = ?, `overage_requests` = ? WHERE `id` = ?',
                    [$nextConsumed, $nextOverage, $sub['id']]
                );
            }
        } catch (Throwable $e) {
            Security::logPrivateError('PublicApiBillingUsageRecord', $e);
        }
    }

    private static function reverseBillingUsageSafe(Database $db, string $accountId, string $requestId): void
    {
        try {
            $db->execute(
                'UPDATE `hacos_billing_usage_records`
                 SET `net_billable_ngn` = 0.00, `gross_margin_ngn` = 0.00, `reconciliation_status` = "refunded"
                 WHERE `api_account_id` = ? AND `source_request_id` = ?',
                [$accountId, $requestId]
            );
        } catch (Throwable $e) {
            Security::logPrivateError('PublicApiBillingUsageReverse', $e);
        }
    }

    /** @param array<string, mixed> $payload */
    private static function tryDispatchWebhook(
        Database $db,
        string $accountId,
        string $userId,
        string $eventType,
        array $payload,
        string $requestId,
        string $environment
    ): void {
        try {
            HacosWebhookService::dispatchEvent($db, $accountId, $userId, $eventType, $payload, $requestId, $environment);
        } catch (Throwable $e) {
            Security::logPrivateError('PublicApiWebhookDispatch', $e);
        }
    }

    /** @return array<int, string> */
    private static function getTableColumns(Database $db, string $table): array
    {
        try {
            $rows = $db->fetchAll("SHOW COLUMNS FROM `{$table}`");
            return array_values(array_map(fn($r) => (string)$r['Field'], $rows));
        } catch (Throwable) {
            return [];
        }
    }

    private static function validateEndpointInput(string $endpointKey, array $body): array
    {
        if ($endpointKey === 'public.telecom.airtime') {
            if (empty($body['network']) || empty($body['phone']) || (float)($body['amount_ngn'] ?? 0) < 50) {
                return ['valid' => false, 'error' => 'network, phone, and amount_ngn >= 50 are required.'];
            }
        } elseif ($endpointKey === 'public.telecom.data') {
            if (empty($body['network']) || empty($body['phone']) || empty($body['plan_code'])) {
                return ['valid' => false, 'error' => 'network, phone, and plan_code are required.'];
            }
        } elseif ($endpointKey === 'public.bills.electricity') {
            if (empty($body['disco']) || empty($body['meter_number']) || (float)($body['amount_ngn'] ?? 0) < 500) {
                return ['valid' => false, 'error' => 'disco, meter_number, and amount_ngn >= 500 are required.'];
            }
        } elseif ($endpointKey === 'public.education.exam_pin') {
            $bodyName = strtoupper((string)($body['exam_body'] ?? ''));
            if (!in_array($bodyName, ['WAEC', 'NECO', 'JAMB'], true) || (int)($body['quantity'] ?? 0) < 1) {
                return ['valid' => false, 'error' => 'exam_body (WAEC|NECO|JAMB) and quantity >= 1 are required.'];
            }
        } elseif ($endpointKey === 'public.identity.nin_verify') {
            $nin = preg_replace('/\D/', '', (string)($body['nin'] ?? ''));
            if (strlen($nin) !== 11) {
                return ['valid' => false, 'error' => 'A valid 11-digit NIN is required.'];
            }
        } elseif ($endpointKey === 'public.bills.cable') {
            $prov = strtoupper(trim((string)($body['provider'] ?? '')));
            if (!in_array($prov, ['DSTV', 'GOTV', 'STARTIMES'], true) || empty($body['smartcard_number']) || empty($body['package_code'])) {
                return ['valid' => false, 'error' => 'provider (DSTV|GOTV|STARTIMES), smartcard_number, and package_code are required.'];
            }
        } elseif ($endpointKey === 'public.identity.bvn_verify') {
            $bvn = preg_replace('/\D/', '', (string)($body['bvn'] ?? ''));
            if (strlen($bvn) !== 11) {
                return ['valid' => false, 'error' => 'A valid 11-digit BVN is required.'];
            }
        }
        return ['valid' => true];
    }

    // ---- ADMIN / GOVERNANCE CONTROL PLANE METHODS ----

    public static function getAdminOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.view', $db, $request);

        $gate = HacosCommercialService::getAuthorizationGate($db);
        $apps = $db->fetchAll(
            'SELECT app.*, a.account_code, u.full_name AS customer_name, u.email AS customer_email
             FROM hacos_public_api_apps app
             LEFT JOIN hacos_customer_api_accounts a ON a.id = app.api_account_id
             LEFT JOIN users u ON u.id = app.user_id
             ORDER BY app.created_at DESC
             LIMIT 100'
        );
        foreach ($apps as &$ap) {
            $ap['allowed_scopes'] = json_decode((string)($ap['allowed_scopes_json'] ?? '[]'), true) ?: [];
            $ap['ip_allowlist'] = json_decode((string)($ap['ip_allowlist_json'] ?? '[]'), true) ?: [];
            $ap['max_payload_bytes'] = (int)$ap['max_payload_bytes'];
            unset($ap['allowed_scopes_json'], $ap['ip_allowlist_json']);
        }
        unset($ap);

        $endpoints = $db->fetchAll(
            'SELECT * FROM hacos_public_api_endpoints ORDER BY service_category ASC, path_pattern ASC'
        );
        foreach ($endpoints as &$ep) {
            $ep['requires_wallet_billing'] = (bool)$ep['requires_wallet_billing'];
            $ep['is_runware_derived'] = (bool)$ep['is_runware_derived'];
            $ep['sandbox_supported'] = (bool)$ep['sandbox_supported'];
            $ep['production_supported'] = (bool)$ep['production_supported'];
            $ep['is_enabled'] = (bool)$ep['is_enabled'];
            $ep['rate_limit_rpm'] = (int)$ep['rate_limit_rpm'];
            $ep['max_payload_bytes'] = (int)$ep['max_payload_bytes'];
            $ep['request_schema'] = json_decode((string)($ep['request_schema_json'] ?? 'null'), true);
            $ep['response_example'] = json_decode((string)($ep['response_example_json'] ?? 'null'), true);
            $ep['error_codes'] = json_decode((string)($ep['error_codes_json'] ?? '[]'), true) ?: [];
            unset($ep['request_schema_json'], $ep['response_example_json'], $ep['error_codes_json']);
        }
        unset($ep);

        $requests = $db->fetchAll(
            'SELECT r.id, r.request_id, r.idempotency_key, r.api_account_id, r.api_key_id, r.app_id, r.user_id,
                    r.endpoint_key, r.http_method, r.request_path, r.environment, r.billing_mode,
                    r.sandbox_simulated, r.status, r.http_status, r.latency_ms, r.request_bytes, r.error_code,
                    r.units_consumed, r.charged_amount_ngn, r.wallet_transaction_id, r.created_at,
                    a.account_code, u.email AS customer_email,
                    k.key_prefix, k.secret_masked, k.key_label
             FROM hacos_public_api_requests r
             LEFT JOIN hacos_customer_api_accounts a ON a.id = r.api_account_id
             LEFT JOIN hacos_customer_api_keys k ON k.id = r.api_key_id
             LEFT JOIN users u ON u.id = r.user_id
             ORDER BY r.created_at DESC
             LIMIT 100'
        );
        foreach ($requests as &$rq) {
            $rq['sandbox_simulated'] = (bool)$rq['sandbox_simulated'];
            $rq['http_status'] = (int)$rq['http_status'];
            $rq['latency_ms'] = (int)$rq['latency_ms'];
            $rq['request_bytes'] = (int)$rq['request_bytes'];
            $rq['units_consumed'] = (int)$rq['units_consumed'];
            $rq['charged_amount_ngn'] = (float)$rq['charged_amount_ngn'];
        }
        unset($rq);

        $abuse = $db->fetchAll('SELECT * FROM hacos_public_api_abuse_counters ORDER BY updated_at DESC LIMIT 50');

        return [
            'summary' => [
                'customer_api_access_enabled' => !empty($gate['customer_api_access_enabled']),
                'live_wallet_billing_enabled' => !empty($gate['live_wallet_billing_enabled']),
                'runware_standalone_api_blocked' => !empty($gate['runware_standalone_api_blocked']),
                'apps_total' => count($apps),
                'apps_active' => count(array_filter($apps, fn($a) => $a['status'] === 'active')),
                'endpoints_total' => count($endpoints),
                'endpoints_enabled' => count(array_filter($endpoints, fn($e) => !empty($e['is_enabled']))),
                'requests_logged' => count($requests),
                'blocked_abuse_subjects' => count(array_filter($abuse, fn($c) => !empty($c['blocked_until']) && strtotime((string)$c['blocked_until']) > time())),
            ],
            'apps' => $apps,
            'endpoints' => $endpoints,
            'requests' => $requests,
            'abuse_counters' => $abuse,
            'valid_scopes' => self::VALID_SCOPES,
        ];
    }

    /**
     * Paginated, searchable, filterable individual API Request Logs for Admin Governance (zero secrets/PII).
     */
    public static function listAdminRequests(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.view', $db, $request);

        $page = max(1, (int)$request->query('page', 1));
        $limit = max(10, min(100, (int)$request->query('limit', 25)));
        $offset = ($page - 1) * $limit;

        $where = [];
        $params = [];

        $q = trim((string)$request->query('q', ''));
        if ($q !== '') {
            $like = '%' . $q . '%';
            $where[] = '(r.request_id LIKE ? OR r.idempotency_key LIKE ? OR r.wallet_transaction_id LIKE ? OR a.account_code LIKE ? OR u.email LIKE ? OR r.request_path LIKE ? OR r.error_code LIKE ? OR k.key_prefix LIKE ?)';
            array_push($params, $like, $like, $like, $like, $like, $like, $like, $like);
        }
        foreach (['status' => 'r.status', 'environment' => 'r.environment', 'billing_mode' => 'r.billing_mode', 'endpoint_key' => 'r.endpoint_key', 'http_method' => 'r.http_method', 'error_code' => 'r.error_code'] as $qp => $col) {
            $val = trim((string)$request->query($qp, ''));
            if ($val !== '') {
                $where[] = "{$col} = ?";
                $params[] = $val;
            }
        }
        $dateFrom = trim((string)$request->query('date_from', ''));
        if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
            $where[] = 'r.created_at >= ?';
            $params[] = $dateFrom . ' 00:00:00';
        }
        $dateTo = trim((string)$request->query('date_to', ''));
        if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
            $where[] = 'r.created_at <= ?';
            $params[] = $dateTo . ' 23:59:59';
        }

        $whereSql = $where ? ('WHERE ' . implode(' AND ', $where)) : '';
        $countRow = $db->fetchOne(
            "SELECT COUNT(*) AS cnt
             FROM hacos_public_api_requests r
             LEFT JOIN hacos_customer_api_accounts a ON a.id = r.api_account_id
             LEFT JOIN hacos_customer_api_keys k ON k.id = r.api_key_id
             LEFT JOIN users u ON u.id = r.user_id
             {$whereSql}",
            $params
        );
        $total = (int)($countRow['cnt'] ?? 0);

        $rows = $db->fetchAll(
            "SELECT r.id, r.request_id, r.idempotency_key, r.api_account_id, r.api_key_id, r.app_id, r.user_id,
                    r.endpoint_key, r.http_method, r.request_path, r.environment, r.billing_mode,
                    r.sandbox_simulated, r.status, r.http_status, r.latency_ms, r.request_bytes, r.error_code,
                    r.units_consumed, r.charged_amount_ngn, r.wallet_transaction_id, r.created_at,
                    a.account_code, u.email AS customer_email, u.full_name AS customer_name,
                    app.app_code, app.app_name,
                    k.key_prefix, k.secret_masked, k.key_label
             FROM hacos_public_api_requests r
             LEFT JOIN hacos_customer_api_accounts a ON a.id = r.api_account_id
             LEFT JOIN hacos_customer_api_keys k ON k.id = r.api_key_id
             LEFT JOIN hacos_public_api_apps app ON app.id = r.app_id
             LEFT JOIN users u ON u.id = r.user_id
             {$whereSql}
             ORDER BY r.created_at DESC
             LIMIT {$limit} OFFSET {$offset}",
            $params
        );
        foreach ($rows as &$rq) {
            $rq['sandbox_simulated'] = (bool)$rq['sandbox_simulated'];
            $rq['http_status'] = (int)$rq['http_status'];
            $rq['latency_ms'] = (int)$rq['latency_ms'];
            $rq['request_bytes'] = (int)$rq['request_bytes'];
            $rq['units_consumed'] = (int)$rq['units_consumed'];
            $rq['charged_amount_ngn'] = (float)$rq['charged_amount_ngn'];
        }
        unset($rq);

        return [
            'requests' => $rows,
            'pagination' => [
                'page' => $page,
                'limit' => $limit,
                'total' => $total,
                'total_pages' => max(1, (int)ceil($total / $limit)),
            ],
        ];
    }

    /**
     * Single API Request inspection record including masked response snapshot & linked webhook deliveries.
     */
    public static function getAdminRequestDetail(Database $db, array $ctx, string $idOrRequestId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.view', $db, $request);

        $row = $db->fetchOne(
            'SELECT r.*, a.account_code, a.plan_tier, u.email AS customer_email, u.full_name AS customer_name,
                    app.app_code, app.app_name, k.key_prefix, k.secret_masked, k.key_label, k.environment AS key_environment
             FROM hacos_public_api_requests r
             LEFT JOIN hacos_customer_api_accounts a ON a.id = r.api_account_id
             LEFT JOIN hacos_customer_api_keys k ON k.id = r.api_key_id
             LEFT JOIN hacos_public_api_apps app ON app.id = r.app_id
             LEFT JOIN users u ON u.id = r.user_id
             WHERE r.id = ? OR r.request_id = ?
             LIMIT 1',
            [$idOrRequestId, $idOrRequestId]
        );
        if (!$row) {
            Response::notFound('API request record not found.');
        }

        $row['sandbox_simulated'] = (bool)$row['sandbox_simulated'];
        $row['http_status'] = (int)$row['http_status'];
        $row['latency_ms'] = (int)$row['latency_ms'];
        $row['request_bytes'] = (int)$row['request_bytes'];
        $row['units_consumed'] = (int)$row['units_consumed'];
        $row['charged_amount_ngn'] = (float)$row['charged_amount_ngn'];
        $snap = json_decode((string)($row['response_snapshot_json'] ?? 'null'), true);
        $row['response_snapshot'] = is_array($snap) ? $snap : null;
        unset($row['response_snapshot_json']);

        $deliveries = [];
        try {
            $deliveries = $db->fetchAll(
                'SELECT d.id, d.webhook_id, d.event_type, d.status, d.http_status, d.attempt_count, d.max_attempts,
                        d.latency_ms, d.last_error, d.next_retry_at, d.delivered_at, d.created_at, w.webhook_url
                 FROM hacos_developer_webhook_deliveries d
                 LEFT JOIN hacos_developer_webhooks w ON w.id = d.webhook_id
                 WHERE d.request_id = ?
                 ORDER BY d.created_at DESC
                 LIMIT 20',
                [(string)$row['request_id']]
            );
        } catch (Throwable) {
        }

        $walletTx = null;
        if (!empty($row['wallet_transaction_id'])) {
            try {
                $walletTx = $db->fetchOne(
                    'SELECT id, reference, type, category, amount, status, created_at FROM transactions WHERE id = ? LIMIT 1',
                    [(string)$row['wallet_transaction_id']]
                );
            } catch (Throwable) {
            }
        }

        return [
            'request' => $row,
            'wallet_transaction' => $walletTx,
            'webhook_deliveries' => $deliveries,
        ];
    }

    /**
     * Admin view of all developer webhooks and delivery logs (secrets strictly masked).
     */
    public static function listAdminWebhooksAndDeliveries(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.view', $db, $request);

        $filters = [
            'status' => trim((string)$request->query('status', '')),
            'environment' => trim((string)$request->query('environment', '')),
            'event_type' => trim((string)$request->query('event_type', '')),
            'q' => trim((string)$request->query('q', '')),
        ];

        return [
            'webhooks' => HacosWebhookService::listAllWebhooksForAdmin($db, $filters, 100),
            'deliveries' => HacosWebhookService::listAllDeliveriesForAdmin($db, $filters, 100),
        ];
    }

    public static function retryAdminWebhookDelivery(Database $db, array $ctx, string $deliveryId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $res = HacosWebhookService::retryDelivery($db, $deliveryId, null);
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_ADMIN_WEBHOOK_DELIVERY_RETRY',
            'developer_webhook_delivery',
            $deliveryId,
            ['ok' => !empty($res['ok']), 'status' => $res['delivery']['status'] ?? null],
            !empty($res['ok']) ? 'success' : 'failed',
            $request
        );
        return $res;
    }

    public static function processDueAdminWebhookRetries(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $res = HacosWebhookService::processDueRetries($db, 50);
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_ADMIN_WEBHOOK_RETRIES_PROCESSED',
            'developer_webhook_delivery',
            'batch',
            $res,
            'success',
            $request
        );
        return $res;
    }

    public static function clearAbuseCounter(Database $db, array $ctx, string $counterId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $existing = $db->fetchOne('SELECT id, subject_key, failure_count, blocked_until FROM hacos_public_api_abuse_counters WHERE id = ? LIMIT 1', [$counterId]);
        if (!$existing) {
            Response::notFound('Abuse counter entry not found.');
        }
        $db->execute('DELETE FROM hacos_public_api_abuse_counters WHERE id = ?', [$counterId]);
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_PUBLIC_API_ABUSE_UNLOCKED',
            'public_api_abuse_counter',
            $counterId,
            ['prior_failure_count' => (int)($existing['failure_count'] ?? 0)],
            'success',
            $request
        );
        return ['cleared' => true, 'id' => $counterId];
    }

    public static function savePublicApp(Database $db, array $ctx, array $payload, Request $request, ?string $id = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $accountId = trim((string)($payload['api_account_id'] ?? ''));
        $appName = mb_substr(trim((string)($payload['app_name'] ?? '')), 0, 120);
        if ($id === null && ($accountId === '' || $appName === '')) {
            Response::error('api_account_id and app_name are required.', 422);
        }

        $existing = $id ? $db->fetchOne('SELECT * FROM hacos_public_api_apps WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        if ($id !== null && !$existing) {
            Response::notFound('Public API application not found.');
        }

        if ($existing) {
            $accountId = (string)$existing['api_account_id'];
            $appName = $appName ?: (string)$existing['app_name'];
        }
        $acct = $db->fetchOne('SELECT * FROM hacos_customer_api_accounts WHERE id = :id LIMIT 1', ['id' => $accountId]);
        if (!$acct) {
            Response::notFound('Customer API account not found.');
        }

        $env = strtolower(trim((string)($payload['environment'] ?? ($existing['environment'] ?? 'sandbox'))));
        if (!in_array($env, ['sandbox', 'production'], true)) {
            Response::error('environment must be sandbox or production.', 422);
        }

        $status = strtolower(trim((string)($payload['status'] ?? ($existing['status'] ?? 'pending_approval'))));
        if (!in_array($status, ['pending_approval', 'active', 'suspended', 'revoked'], true)) {
            Response::error('Invalid app status.', 422);
        }

        // Production activation requires CEO Tier 4 approval
        $approvalId = trim((string)($payload['approval_id'] ?? ($existing['approval_id'] ?? ''))) ?: null;
        if ($env === 'production' && $status === 'active') {
            if ($approvalId === null) {
                HacosPermissionService::requireCeo($ctx, $db, $request, 'activate_production_public_api_app', true);
            } else {
                $chk = HacosApprovalService::assertExecutableApproval($db, $approvalId, 'TECH', null, 'activate_production_public_api_app');
                if (empty($chk['ok'])) {
                    Response::error((string)($chk['message'] ?? 'Invalid production activation approval.'), 422, null, (string)($chk['code'] ?? 'APPROVAL_INVALID'));
                }
            }
        }

        $scopesRaw = is_array($payload['allowed_scopes'] ?? null)
            ? $payload['allowed_scopes']
            : (json_decode((string)($existing['allowed_scopes_json'] ?? '[]'), true) ?: ['public:read', 'catalog:read', 'telecom:read']);
        $cleanScopes = array_values(array_intersect(self::VALID_SCOPES, array_map('strval', $scopesRaw)));
        if (empty($cleanScopes)) {
            $cleanScopes = ['public:read', 'catalog:read'];
        }

        $ipAllow = is_array($payload['ip_allowlist'] ?? null)
            ? array_values(array_unique(array_filter(array_map('trim', array_map('strval', $payload['ip_allowlist'])))))
            : (json_decode((string)($existing['ip_allowlist_json'] ?? '[]'), true) ?: []);

        $maxPayload = max(1024, min(524288, (int)($payload['max_payload_bytes'] ?? ($existing['max_payload_bytes'] ?? 65536))));
        $webhookUrl = trim((string)($payload['webhook_url'] ?? ($existing['webhook_url'] ?? ''))) ?: null;
        $desc = mb_substr(trim((string)($payload['description'] ?? ($existing['description'] ?? ''))), 0, 500) ?: null;

        if ($existing) {
            $db->execute(
                'UPDATE hacos_public_api_apps
                 SET app_name = :an, description = :dsc, environment = :env, allowed_scopes_json = :sc,
                     ip_allowlist_json = :ip, webhook_url = :wh, max_payload_bytes = :mpb,
                     status = :st, approval_id = :aid,
                     approved_by_user_id = IF(:st2 = "active", :aby, approved_by_user_id),
                     approved_at = IF(:st3 = "active" AND approved_at IS NULL, NOW(), approved_at)
                 WHERE id = :id',
                [
                    'an' => $appName, 'dsc' => $desc, 'env' => $env,
                    'sc' => json_encode($cleanScopes), 'ip' => json_encode($ipAllow),
                    'wh' => $webhookUrl, 'mpb' => $maxPayload, 'st' => $status,
                    'aid' => $approvalId, 'st2' => $status, 'aby' => $ctx['user_id'],
                    'st3' => $status, 'id' => $id,
                ]
            );
            $appId = (string)$id;
        } else {
            $appId = 'happ_' . substr(bin2hex(random_bytes(8)), 0, 15);
            $appCode = 'APP-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
            $db->execute(
                'INSERT INTO hacos_public_api_apps
                 (id, api_account_id, user_id, app_code, app_name, description, environment, allowed_scopes_json,
                  ip_allowlist_json, webhook_url, max_payload_bytes, status, approval_id, approved_by_user_id, approved_at, created_by_user_id)
                 VALUES
                 (:id, :aid, :uid, :ac, :an, :dsc, :env, :sc, :ip, :wh, :mpb, :st, :apid, :aby, IF(:st2 = "active", NOW(), NULL), :cby)',
                [
                    'id' => $appId, 'aid' => $accountId, 'uid' => $acct['user_id'], 'ac' => $appCode,
                    'an' => $appName, 'dsc' => $desc, 'env' => $env, 'sc' => json_encode($cleanScopes),
                    'ip' => json_encode($ipAllow), 'wh' => $webhookUrl, 'mpb' => $maxPayload,
                    'st' => $status, 'apid' => $approvalId,
                    'aby' => $status === 'active' ? $ctx['user_id'] : null,
                    'st2' => $status, 'cby' => $ctx['user_id'],
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $existing ? 'HACOS_PUBLIC_API_APP_UPDATED' : 'HACOS_PUBLIC_API_APP_CREATED',
            'public_api_app',
            $appId,
            ['environment' => $env, 'status' => $status, 'scopes' => $cleanScopes],
            'success',
            $request
        );

        $saved = $db->fetchOne('SELECT * FROM hacos_public_api_apps WHERE id = :id LIMIT 1', ['id' => $appId]) ?: [];
        if ($saved) {
            $saved['allowed_scopes'] = json_decode((string)($saved['allowed_scopes_json'] ?? '[]'), true) ?: [];
            $saved['ip_allowlist'] = json_decode((string)($saved['ip_allowlist_json'] ?? '[]'), true) ?: [];
            unset($saved['allowed_scopes_json'], $saved['ip_allowlist_json']);
        }
        return $saved;
    }

    public static function updateEndpointConfig(Database $db, array $ctx, string $endpointKey, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $ep = $db->fetchOne('SELECT * FROM hacos_public_api_endpoints WHERE endpoint_key = :ek LIMIT 1', ['ek' => $endpointKey]);
        if (!$ep) {
            Response::notFound('Public API endpoint not found.');
        }

        $isEnabled = array_key_exists('is_enabled', $payload) ? (!empty($payload['is_enabled']) ? 1 : 0) : (int)$ep['is_enabled'];
        $prodSupported = array_key_exists('production_supported', $payload) ? (!empty($payload['production_supported']) ? 1 : 0) : (int)$ep['production_supported'];
        $rpm = max(1, min(1000, (int)($payload['rate_limit_rpm'] ?? $ep['rate_limit_rpm'])));
        $maxBytes = max(1024, min(524288, (int)($payload['max_payload_bytes'] ?? $ep['max_payload_bytes'])));

        if (!empty($ep['is_runware_derived']) && $isEnabled === 1) {
            $gate = HacosCommercialService::getAuthorizationGate($db);
            if (!empty($gate['runware_standalone_api_blocked'])) {
                Response::error('Cannot enable a Runware-derived endpoint while standalone resale lock is active.', 403, null, 'RUNWARE_RESALE_LOCK_ENFORCED');
            }
        }

        $db->execute(
            'UPDATE hacos_public_api_endpoints
             SET is_enabled = :ie, production_supported = :ps, rate_limit_rpm = :rpm, max_payload_bytes = :mpb, updated_by_user_id = :uby
             WHERE id = :id',
            ['ie' => $isEnabled, 'ps' => $prodSupported, 'rpm' => $rpm, 'mpb' => $maxBytes, 'uby' => $ctx['user_id'], 'id' => $ep['id']]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_PUBLIC_ENDPOINT_UPDATED',
            'public_api_endpoint',
            (string)$ep['id'],
            ['endpoint_key' => $endpointKey, 'is_enabled' => $isEnabled, 'production_supported' => $prodSupported, 'rate_limit_rpm' => $rpm],
            'success',
            $request
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_public_api_endpoints WHERE id = :id LIMIT 1', ['id' => $ep['id']]) ?: [];
        $updated['is_enabled'] = (bool)($updated['is_enabled'] ?? false);
        $updated['production_supported'] = (bool)($updated['production_supported'] ?? false);
        $updated['sandbox_supported'] = (bool)($updated['sandbox_supported'] ?? true);
        $updated['requires_wallet_billing'] = (bool)($updated['requires_wallet_billing'] ?? false);
        $updated['is_runware_derived'] = (bool)($updated['is_runware_derived'] ?? false);
        return $updated;
    }

    public static function issueOrRotateKey(Database $db, array $ctx, string $accountId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);

        $account = $db->fetchOne('SELECT * FROM hacos_customer_api_accounts WHERE id = :id LIMIT 1', ['id' => $accountId]);
        if (!$account) {
            Response::notFound('Customer API account not found.');
        }

        $appId = trim((string)($payload['app_id'] ?? '')) ?: null;
        $env = strtolower(trim((string)($payload['environment'] ?? 'sandbox')));
        if (!in_array($env, ['sandbox', 'production'], true)) {
            Response::error('environment must be sandbox or production.', 422);
        }

        if ($appId !== null) {
            $app = $db->fetchOne('SELECT * FROM hacos_public_api_apps WHERE id = :id AND api_account_id = :aid LIMIT 1', ['id' => $appId, 'aid' => $accountId]);
            if (!$app) {
                Response::notFound('Linked public API app not found for this account.');
            }
            $env = strtolower((string)$app['environment']);
        }

        $rotateKeyId = trim((string)($payload['rotate_from_key_id'] ?? '')) ?: null;
        if ($rotateKeyId !== null) {
            $db->execute(
                'UPDATE hacos_customer_api_keys SET status = "revoked", revoked_by_user_id = :rby, revoked_at = NOW() WHERE id = :id AND api_account_id = :aid',
                ['rby' => $ctx['user_id'], 'id' => $rotateKeyId, 'aid' => $accountId]
            );
        }

        $label = mb_substr(trim((string)($payload['key_label'] ?? ($env === 'sandbox' ? 'Sandbox Key' : 'Production Key'))), 0, 100);
        $prefixTag = $env === 'production' ? 'hbk_live_' : 'hbk_test_';
        $plaintextKey = $prefixTag . bin2hex(random_bytes(16));
        $keyPrefix = substr($plaintextKey, 0, 14);
        $keyHash = hash('sha256', $plaintextKey);
        $secretMasked = $keyPrefix . '...' . substr($plaintextKey, -4);
        $keyId = 'ckey_' . substr(bin2hex(random_bytes(8)), 0, 15);

        $scopes = is_array($payload['scopes'] ?? null)
            ? array_values(array_intersect(self::VALID_SCOPES, array_map('strval', $payload['scopes'])))
            : null;
        $ipAllow = is_array($payload['ip_allowlist'] ?? null)
            ? array_values(array_unique(array_filter(array_map('trim', array_map('strval', $payload['ip_allowlist'])))))
            : null;
        $allowedCodes = is_array($payload['allowed_service_codes'] ?? null)
            ? json_encode(array_values(array_unique(array_filter(array_map('strval', $payload['allowed_service_codes'])))))
            : null;
        $rpmOverride = isset($payload['rpm_limit_override']) && $payload['rpm_limit_override'] !== '' && $payload['rpm_limit_override'] !== null
            ? max(1, min(10000, (int)$payload['rpm_limit_override']))
            : null;
        $expiresAt = trim((string)($payload['expires_at'] ?? '')) ?: null;

        $db->execute(
            'INSERT INTO hacos_customer_api_keys
             (id, api_account_id, app_id, user_id, key_label, key_prefix, key_hash, secret_masked, environment,
              allowed_service_codes_json, scopes_json, ip_allowlist_json, rpm_limit_override, status, expires_at, rotated_from_key_id, created_by_user_id)
             VALUES
             (:id, :aid, :appid, :uid, :lbl, :pfx, :kh, :msk, :env, :asc, :sc, :ip, :rpm, "active", :exp, :rf, :cby)',
            [
                'id' => $keyId,
                'aid' => $accountId,
                'appid' => $appId,
                'uid' => $account['user_id'],
                'lbl' => $label,
                'pfx' => $keyPrefix,
                'kh' => $keyHash,
                'msk' => $secretMasked,
                'env' => $env,
                'asc' => $allowedCodes,
                'sc' => $scopes !== null ? json_encode($scopes) : null,
                'ip' => $ipAllow !== null ? json_encode($ipAllow) : null,
                'rpm' => $rpmOverride,
                'exp' => $expiresAt,
                'rf' => $rotateKeyId,
                'cby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $rotateKeyId ? 'HACOS_PUBLIC_API_KEY_ROTATED' : 'HACOS_PUBLIC_API_KEY_ISSUED',
            'customer_api_key',
            $keyId,
            ['api_account_id' => $accountId, 'app_id' => $appId, 'environment' => $env, 'rotated_from_key_id' => $rotateKeyId],
            'success',
            $request
        );

        $safeRecord = $db->fetchOne(
            'SELECT id, api_account_id, app_id, user_id, key_label, key_prefix, secret_masked, environment,
                    allowed_service_codes_json, scopes_json, ip_allowlist_json, rpm_limit_override, status, expires_at, rotated_from_key_id, created_at
             FROM hacos_customer_api_keys WHERE id = :id LIMIT 1',
            ['id' => $keyId]
        ) ?: [];
        if ($safeRecord) {
            $safeRecord['allowed_service_codes'] = json_decode((string)($safeRecord['allowed_service_codes_json'] ?? 'null'), true);
            $safeRecord['scopes'] = json_decode((string)($safeRecord['scopes_json'] ?? 'null'), true);
            $safeRecord['ip_allowlist'] = json_decode((string)($safeRecord['ip_allowlist_json'] ?? 'null'), true);
            unset($safeRecord['allowed_service_codes_json'], $safeRecord['scopes_json'], $safeRecord['ip_allowlist_json']);
        }

        return [
            'api_key' => $safeRecord,
            'plaintext_key_once' => $plaintextKey,
            'one_time_secret_warning' => 'Copy this API key now. Only its SHA-256 digest is persisted on the server.',
        ];
    }

    // ---- PRIVATE HELPERS ----

    private static function resolveRequestId(Request $request): string
    {
        $raw = trim((string)($request->getHeader('x-request-id') ?? ''));
        if ($raw !== '' && preg_match('/^[a-zA-Z0-9_\-]{6,64}$/', $raw)) {
            return $raw;
        }
        return 'preq_' . bin2hex(random_bytes(8));
    }

    private static function normalizePath(string $path): string
    {
        $clean = rtrim($path, '/') ?: '/';
        if (str_starts_with($clean, '/backend')) {
            $clean = substr($clean, strlen('/backend')) ?: '/';
        }
        return $clean;
    }

    private static function extractApiKey(Request $request): ?string
    {
        $xKey = trim((string)($request->getHeader('x-api-key') ?? ''));
        if ($xKey !== '') {
            return $xKey;
        }
        $bearer = trim((string)($request->getBearerToken() ?? ''));
        if ($bearer !== '') {
            return $bearer;
        }
        return null;
    }

    private static function ipMatchesAllowlist(string $clientIp, array $allowlist): bool
    {
        foreach ($allowlist as $ruleRaw) {
            $rule = trim((string)$ruleRaw);
            if ($rule === '') continue;
            if ($rule === $clientIp) return true;
            if (str_contains($rule, '/')) {
                [$subnet, $bitsStr] = explode('/', $rule, 2);
                $bits = (int)$bitsStr;
                $ipBin = @inet_pton($clientIp);
                $subBin = @inet_pton($subnet);
                if ($ipBin !== false && $subBin !== false && strlen($ipBin) === strlen($subBin)) {
                    $byteLen = strlen($ipBin);
                    $maxBits = $byteLen * 8;
                    if ($bits < 0 || $bits > $maxBits) continue;
                    $fullBytes = intdiv($bits, 8);
                    $remBits = $bits % 8;
                    $mask = str_repeat("\xff", $fullBytes);
                    if ($remBits > 0) {
                        $mask .= chr(0xff << (8 - $remBits) & 0xff);
                    }
                    $mask = str_pad($mask, $byteLen, "\x00");
                    if (($ipBin & $mask) === ($subBin & $mask)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private static function assertNotAbuseLocked(Database $db, string $subjectKey, string $requestId): void
    {
        $row = $db->fetchOne('SELECT * FROM hacos_public_api_abuse_counters WHERE subject_key = :sk LIMIT 1', ['sk' => $subjectKey]);
        if ($row && !empty($row['blocked_until']) && strtotime((string)$row['blocked_until']) > time()) {
            $retryAfter = max(1, strtotime((string)$row['blocked_until']) - time());
            Response::json([
                'success' => false,
                'status' => 'error',
                'code' => 'API_AUTH_ABUSE_LOCKOUT',
                'message' => 'Too many invalid API key attempts. Temporary security lockout active.',
                'retry_after_seconds' => $retryAfter,
                'request_id' => $requestId,
                'timestamp' => gmdate('c'),
            ], 429, ['X-Request-Id' => $requestId, 'Retry-After' => (string)$retryAfter]);
        }
    }

    private static function recordAbuseFailure(Database $db, string $subjectKey, string $errCode): void
    {
        try {
            $row = $db->fetchOne('SELECT * FROM hacos_public_api_abuse_counters WHERE subject_key = :sk LIMIT 1', ['sk' => $subjectKey]);
            $nowTs = time();
            if (!$row || strtotime((string)$row['window_started_at']) < ($nowTs - self::ABUSE_WINDOW_SEC)) {
                $id = 'ab_' . substr(bin2hex(random_bytes(8)), 0, 15);
                $db->execute(
                    'INSERT INTO hacos_public_api_abuse_counters (id, subject_key, failure_count, window_started_at, blocked_until, last_error_code)
                     VALUES (:id, :sk, 1, NOW(), NULL, :ec)
                     ON DUPLICATE KEY UPDATE failure_count = 1, window_started_at = NOW(), blocked_until = NULL, last_error_code = :ec2',
                    ['id' => $id, 'sk' => $subjectKey, 'ec' => $errCode, 'ec2' => $errCode]
                );
                return;
            }
            $nextCount = ((int)$row['failure_count']) + 1;
            $blockedSql = $nextCount >= self::ABUSE_THRESHOLD
                ? gmdate('Y-m-d H:i:s', $nowTs + self::ABUSE_LOCKOUT_SEC)
                : null;
            $db->execute(
                'UPDATE hacos_public_api_abuse_counters SET failure_count = :fc, blocked_until = COALESCE(:bu, blocked_until), last_error_code = :ec WHERE subject_key = :sk',
                ['fc' => $nextCount, 'bu' => $blockedSql, 'ec' => $errCode, 'sk' => $subjectKey]
            );
        } catch (Throwable) {
        }
    }

    private static function rejectAndLog(
        Database $db,
        float $startedAt,
        string $requestId,
        string $method,
        string $path,
        int $rawLen,
        string $ipHash,
        string $accountId,
        string $keyId,
        ?string $appId,
        string $userId,
        string $env,
        int $httpStatus,
        string $errorCode,
        string $message,
        ?string $endpointKey = null,
        string $status = 'blocked'
    ): never {
        self::logGatewayRequest($db, [
            'request_id' => $requestId,
            'api_account_id' => $accountId,
            'api_key_id' => $keyId,
            'app_id' => $appId,
            'user_id' => $userId,
            'endpoint_key' => $endpointKey,
            'http_method' => $method,
            'request_path' => $path,
            'environment' => $env,
            'status' => $status,
            'http_status' => $httpStatus,
            'latency_ms' => self::elapsedMs($startedAt),
            'request_bytes' => $rawLen,
            'error_code' => $errorCode,
            'client_ip_hash' => $ipHash,
        ]);
        Response::json([
            'success' => false,
            'status' => 'error',
            'code' => $errorCode,
            'message' => $message,
            'request_id' => $requestId,
            'timestamp' => gmdate('c'),
        ], $httpStatus, ['X-Request-Id' => $requestId]);
        exit;
    }

    private static function logGatewayRequest(Database $db, array $row): void
    {
        try {
            $id = 'hpar_' . substr(bin2hex(random_bytes(8)), 0, 15);
            $db->execute(
                'INSERT INTO hacos_public_api_requests
                 (id, request_id, idempotency_key, payload_sha256, api_account_id, api_key_id, app_id, user_id,
                  endpoint_key, http_method, request_path, environment, billing_mode, sandbox_simulated, status,
                  http_status, latency_ms, request_bytes, error_code, client_ip_hash, units_consumed,
                  charged_amount_ngn, wallet_transaction_id, response_snapshot_json)
                 VALUES
                 (:id, :rid, :ik, :psh, :aid, :kid, :apid, :uid, :ek, :hm, :rp, :env, :bm, :ss, :st, :hs, :lat, :rb, :ec, :iph, :uc, :ca, :wtx, :rs)',
                [
                    'id' => $id,
                    'rid' => $row['request_id'],
                    'ik' => $row['idempotency_key'] ?? null,
                    'psh' => $row['payload_sha256'] ?? null,
                    'aid' => $row['api_account_id'] ?? null,
                    'kid' => $row['api_key_id'] ?? null,
                    'apid' => $row['app_id'] ?? null,
                    'uid' => $row['user_id'] ?? null,
                    'ek' => $row['endpoint_key'] ?? null,
                    'hm' => $row['http_method'],
                    'rp' => mb_substr((string)$row['request_path'], 0, 190),
                    'env' => $row['environment'] ?? 'sandbox',
                    'bm' => $row['billing_mode'] ?? 'none',
                    'ss' => (int)($row['sandbox_simulated'] ?? 1),
                    'st' => $row['status'] ?? 'blocked',
                    'hs' => (int)($row['http_status'] ?? 403),
                    'lat' => (int)($row['latency_ms'] ?? 0),
                    'rb' => (int)($row['request_bytes'] ?? 0),
                    'ec' => $row['error_code'] ?? null,
                    'iph' => $row['client_ip_hash'],
                    'uc' => (int)($row['units_consumed'] ?? 1),
                    'ca' => (float)($row['charged_amount_ngn'] ?? 0.0),
                    'wtx' => $row['wallet_transaction_id'] ?? null,
                    'rs' => isset($row['response_snapshot']) ? json_encode($row['response_snapshot']) : null,
                ]
            );
        } catch (Throwable) {
        }
    }

    private static function elapsedMs(float $startedAt): int
    {
        return max(1, (int)round((microtime(true) - $startedAt) * 1000));
    }
}
