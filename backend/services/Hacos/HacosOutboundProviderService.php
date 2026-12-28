<?php
/**
 * @file HacosOutboundProviderService.php
 * HACOS Phase P — Outbound External Provider Integrations Service.
 *
 * Security & Architectural Guarantees:
 * - Outbound-only boundary (strictly separated from Phase Q public consumer gateway & Phase R docs).
 * - Credentials encrypted at rest via AEAD HKDF context 'hacos_outbound_provider_secret_v1' (never returned/logged).
 * - Strict SSRF protection on base_url via HacosAiProviderService::assertSafeProviderUrl.
 * - Tier 3/4 governance approval required before assigning 'production' environment or raising safety ceilings.
 * - Bounded retry, circuit breaker, priority failover, idempotency replay, and honest simulated_sandbox vs live status.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use Hambak\Core\Encryption;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\Hacos\Outbound\CoreProviderBridgeAdapter;
use Throwable;

class HacosOutboundProviderService
{
    public const SECRET_CONTEXT = 'hacos_outbound_provider_secret_v1';
    private const CIRCUIT_FAILURE_THRESHOLD = 3;
    private const CIRCUIT_COOLDOWN_SEC = 60;
    private const SAFE_SINGLE_AMOUNT_CEILING_NGN = 250000.0;
    private const SAFE_DAILY_REQUESTS_CEILING = 25000;

    private const VALID_CATEGORIES = [
        'telecom',
        'payment',
        'identity',
        'messaging_sms',
        'messaging_email',
        'ai',
        'education',
        'storage_media',
        'custom_http',
    ];

    private const VALID_AUTH_METHODS = ['bearer', 'header_key', 'basic', 'hmac', 'query_key', 'smtp_auth', 'none'];
    private const VALID_AVAILABILITY = ['active', 'paused', 'degraded', 'disabled', 'maintenance'];
    private const VALID_ENVIRONMENTS = ['sandbox', 'staging', 'production'];

    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.view', $db, $request);

        $providers = self::listProviders($db, $ctx);
        $routes = self::listRoutes($db);
        $logs = self::listLogs($db);
        $proposals = self::listProposals($db, $ctx);

        $activeCnt = count(array_filter($providers, fn($p) => ($p['availability_status'] ?? '') === 'active'));
        $healthyCnt = count(array_filter($providers, fn($p) => ($p['health_status'] ?? '') === 'healthy'));
        $sandboxCnt = count(array_filter($providers, fn($p) => ($p['health_status'] ?? '') === 'sandbox'));
        $pausedCnt = count(array_filter($providers, fn($p) => in_array(($p['availability_status'] ?? ''), ['paused', 'disabled', 'maintenance'], true) || ($p['health_status'] ?? '') === 'paused'));
        $unconfiguredCnt = count(array_filter($providers, fn($p) => empty($p['has_credentials']) && empty($p['core_credentials_detected'])));
        $openCircuits = count(array_filter($providers, fn($p) => ($p['circuit_state'] ?? '') === 'open'));
        $vaultCredConfigured = count(array_filter($providers, fn($p) => !empty($p['has_credentials'])));
        $coreCredConfigured = count(array_filter($providers, fn($p) => !empty($p['core_credentials_detected'])));
        $anyCredConfigured = count(array_filter($providers, fn($p) => !empty($p['has_credentials']) || !empty($p['core_credentials_detected'])));

        return [
            'summary' => [
                'providers_count' => count($providers),
                'active_providers_count' => $activeCnt,
                'healthy_providers_count' => $healthyCnt,
                'sandbox_providers_count' => $sandboxCnt,
                'paused_providers_count' => $pausedCnt,
                'unconfigured_providers_count' => $unconfiguredCnt,
                'open_circuits_count' => $openCircuits,
                'credentials_configured_count' => $vaultCredConfigured,
                'core_credentials_configured_count' => $coreCredConfigured,
                'total_credentials_detected_count' => $anyCredConfigured,
                'routes_count' => count($routes),
                'logs_count' => count($logs),
                'awaiting_approval_proposals' => count(array_filter($proposals, fn($p) => ($p['status'] ?? '') === 'awaiting_approval')),
                'outbound_boundary_isolated' => true,
            ],
            'providers' => $providers,
            'routes' => $routes,
            'logs' => $logs,
            'proposals' => $proposals,
            'categories' => self::VALID_CATEGORIES,
            'auth_methods' => self::VALID_AUTH_METHODS,
        ];
    }

    public static function saveProvider(
        Database $db,
        array $ctx,
        array $payload,
        Request $request,
        ?string $existingProviderKey = null
    ): array {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.manage', $db, $request);

        $providerKey = strtolower(preg_replace('/[^a-z0-9_-]/', '', strtolower(trim((string)($existingProviderKey ?? ($payload['provider_key'] ?? ''))))) ?: '');
        $displayName = mb_substr(trim((string)($payload['display_name'] ?? '')), 0, 120);
        $baseUrl = trim((string)($payload['base_url'] ?? ''));

        $existing = $providerKey !== '' ? $db->fetchOne('SELECT * FROM hacos_outbound_providers WHERE provider_key = :pk LIMIT 1', ['pk' => $providerKey]) : null;
        if ($existingProviderKey !== null && !$existing) {
            Response::notFound('Outbound provider not found.');
        }

        if ($providerKey === '' || ($displayName === '' && !$existing) || ($baseUrl === '' && !$existing)) {
            Response::error('provider_key, display_name, and base_url are required.', 422);
        }

        $targetBaseUrl = $baseUrl !== '' ? $baseUrl : (string)$existing['base_url'];
        HacosAiProviderService::assertSafeProviderUrl($targetBaseUrl);

        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? ($existing['department_code'] ?? 'TECH')))) ?: 'TECH';
        HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);

        $envAssign = strtolower(trim((string)($payload['environment_assignment'] ?? ($existing['environment_assignment'] ?? 'sandbox'))));
        if (!in_array($envAssign, self::VALID_ENVIRONMENTS, true)) {
            Response::error('Invalid environment_assignment.', 422);
        }

        $existingLimits = $existing ? (json_decode((string)($existing['operational_limits_json'] ?? '{}'), true) ?: []) : [];
        $newLimits = is_array($payload['operational_limits'] ?? null) ? $payload['operational_limits'] : $existingLimits;
        $maxSingleAmt = (float)($newLimits['max_single_amount_ngn'] ?? 0);
        $maxDailyReq = (int)($newLimits['max_daily_requests'] ?? 0);

        $isPromotingToProd = ($envAssign === 'production' && (!$existing || strtolower((string)$existing['environment_assignment']) !== 'production'));
        $isRaisingCeiling = ($maxSingleAmt > self::SAFE_SINGLE_AMOUNT_CEILING_NGN && $maxSingleAmt > (float)($existingLimits['max_single_amount_ngn'] ?? 0))
            || ($maxDailyReq > self::SAFE_DAILY_REQUESTS_CEILING && $maxDailyReq > (int)($existingLimits['max_daily_requests'] ?? 0));

        $approvalId = trim((string)($payload['approval_id'] ?? ''));
        if ($isPromotingToProd || $isRaisingCeiling) {
            $changeType = $isPromotingToProd ? 'outbound_provider_production_promote' : 'outbound_provider_limit_raise';
            $tier = $isPromotingToProd ? 4 : 3;
            $risk = $isPromotingToProd ? 'critical' : 'high';
            $verified = false;
            if ($approvalId !== '') {
                $chk = HacosApprovalService::assertExecutableApproval($db, $approvalId, $deptCode, null, $changeType);
                if (empty($chk['ok'])) {
                    Response::error((string)$chk['message'], 422, null, (string)$chk['code']);
                }
                $verified = true;
            }
            if (!$verified) {
                $propId = Security::generateUuid();
                $propCode = 'OPP-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
                $rationale = mb_substr(trim((string)($payload['rationale'] ?? "Requesting {$changeType} for outbound provider '{$providerKey}'.")), 0, 1000);
                $reqChanges = [
                    'provider_key' => $providerKey,
                    'environment_assignment' => $envAssign,
                    'operational_limits' => $newLimits,
                    'base_url' => $targetBaseUrl,
                ];
                $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
                    'action_type' => $changeType,
                    'resource_type' => 'outbound_provider',
                    'resource_id' => $existing['id'] ?? $propId,
                    'department_code' => $deptCode,
                    'country_code' => (string)($ctx['country_scope'] ?? 'NG'),
                    'tier' => $tier,
                    'risk_level' => $risk,
                    'reason' => $rationale,
                    'payload_snapshot' => $reqChanges,
                ], $request);
                $db->execute(
                    'INSERT INTO hacos_outbound_provider_proposals
                     (id, proposal_code, provider_key, change_type, department_code, country_code, rationale, requested_changes_json, approval_tier, approval_id, status, proposed_by_user_id)
                     VALUES (:id, :code, :pk, :ct, :dc, :cc, :rsn, :rc, :tier, :aid, "awaiting_approval", :pby)',
                    [
                        'id' => $propId,
                        'code' => $propCode,
                        'pk' => $providerKey,
                        'ct' => $changeType,
                        'dc' => $deptCode,
                        'cc' => strtoupper((string)($ctx['country_scope'] ?? 'NG')),
                        'rsn' => $rationale,
                        'rc' => json_encode($reqChanges),
                        'tier' => $tier,
                        'aid' => $apr['id'] ?? null,
                        'pby' => $ctx['user_id'],
                    ]
                );
                HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_OUTBOUND_PROVIDER_APPROVAL_REQUIRED', 'outbound_provider_proposal', $propId, ['provider_key' => $providerKey, 'change_type' => $changeType], 'escalated', $request);
                return [
                    'approval_required' => true,
                    'proposal' => $db->fetchOne('SELECT * FROM hacos_outbound_provider_proposals WHERE id = :id LIMIT 1', ['id' => $propId]) ?: [],
                    'approval' => $apr,
                ];
            }
        }

        $credentialsInput = is_array($payload['credentials'] ?? null) ? $payload['credentials'] : [];
        if (!empty($credentialsInput)) {
            HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $db, $request);
        }

        $category = strtolower(trim((string)($payload['category'] ?? ($existing['category'] ?? 'custom_http'))));
        if (!in_array($category, self::VALID_CATEGORIES, true)) {
            $category = 'custom_http';
        }
        $authMethod = strtolower(trim((string)($payload['auth_method'] ?? ($existing['auth_method'] ?? 'bearer'))));
        if (!in_array($authMethod, self::VALID_AUTH_METHODS, true)) {
            $authMethod = 'bearer';
        }
        $availability = strtolower(trim((string)($payload['availability_status'] ?? ($existing['availability_status'] ?? 'paused'))));
        if (!in_array($availability, self::VALID_AVAILABILITY, true)) {
            $availability = 'paused';
        }

        $ops = is_array($payload['supported_operations'] ?? null)
            ? array_values(array_map('strval', $payload['supported_operations']))
            : ($existing ? (json_decode((string)($existing['supported_operations_json'] ?? '[]'), true) ?: []) : ['health_check']);
        $countries = is_array($payload['supported_countries'] ?? null)
            ? array_values(array_map(fn($c) => strtoupper((string)$c), $payload['supported_countries']))
            : ($existing ? (json_decode((string)($existing['supported_countries_json'] ?? '["NG"]'), true) ?: ['NG']) : ['NG']);
        $capabilities = is_array($payload['capabilities'] ?? null)
            ? $payload['capabilities']
            : ($existing ? (json_decode((string)($existing['capabilities_json'] ?? '{}'), true) ?: []) : []);
        $pricingMeta = is_array($payload['pricing_metadata'] ?? null)
            ? $payload['pricing_metadata']
            : ($existing ? (json_decode((string)($existing['pricing_metadata_json'] ?? '{}'), true) ?: []) : []);

        $credEncrypted = $existing ? ($existing['credentials_encrypted'] ?? null) : null;
        $keyVersion = $existing ? max(1, (int)($existing['key_version'] ?? 1)) : 1;
        $keyFingerprint = $existing ? ($existing['key_fingerprint'] ?? null) : null;
        $secretMasked = $existing ? ($existing['secret_masked'] ?? null) : null;
        $lastRotatedAt = $existing ? ($existing['last_rotated_at'] ?? null) : null;
        $revokedAt = $existing ? ($existing['revoked_at'] ?? null) : null;

        if (!empty($credentialsInput)) {
            [$credEncrypted, $keyVersion, $keyFingerprint, $secretMasked] = self::encryptCredentialBundle($credentialsInput, $existing ? $keyVersion : 1);
            $lastRotatedAt = gmdate('Y-m-d H:i:s');
            $revokedAt = null;
        }

        $id = $existing ? (string)$existing['id'] : ('hop_' . Security::generateUuid());
        if ($existing) {
            $db->execute(
                'UPDATE hacos_outbound_providers SET
                    display_name = :dn, category = :cat, service_description = :desc, adapter_class = :ac,
                    base_url = :url, auth_method = :am, auth_header_name = :ahn, api_version = :av,
                    supported_operations_json = :ops, supported_countries_json = :ctry, capabilities_json = :cap,
                    timeout_ms = :tms, retry_max = :rmax, retry_backoff_ms = :rbm, rate_limit_rpm = :rpm,
                    availability_status = :avail, environment_assignment = :env,
                    pricing_metadata_json = :pm, docs_ref = :docs, operational_limits_json = :lim,
                    credentials_encrypted = :cenc, key_version = :kv, key_fingerprint = :kfp, secret_masked = :smask,
                    last_rotated_at = :lrot, revoked_at = :rev, department_code = :dc
                 WHERE id = :id',
                [
                    'dn' => $displayName !== '' ? $displayName : $existing['display_name'],
                    'cat' => $category,
                    'desc' => (string)($payload['service_description'] ?? ($existing['service_description'] ?? '')),
                    'ac' => (string)($payload['adapter_class'] ?? ($existing['adapter_class'] ?? 'CoreProviderBridgeAdapter')),
                    'url' => $targetBaseUrl,
                    'am' => $authMethod,
                    'ahn' => trim((string)($payload['auth_header_name'] ?? ($existing['auth_header_name'] ?? 'Authorization'))) ?: 'Authorization',
                    'av' => trim((string)($payload['api_version'] ?? ($existing['api_version'] ?? 'v1'))) ?: 'v1',
                    'ops' => json_encode($ops),
                    'ctry' => json_encode($countries),
                    'cap' => json_encode($capabilities),
                    'tms' => max(1000, min(60000, (int)($payload['timeout_ms'] ?? $existing['timeout_ms']))),
                    'rmax' => max(0, min(5, (int)($payload['retry_max'] ?? $existing['retry_max']))),
                    'rbm' => max(100, min(5000, (int)($payload['retry_backoff_ms'] ?? $existing['retry_backoff_ms']))),
                    'rpm' => max(1, min(10000, (int)($payload['rate_limit_rpm'] ?? $existing['rate_limit_rpm']))),
                    'avail' => $availability,
                    'env' => $envAssign,
                    'pm' => json_encode($pricingMeta),
                    'docs' => $payload['docs_ref'] ?? $existing['docs_ref'],
                    'lim' => json_encode($newLimits),
                    'cenc' => $credEncrypted,
                    'kv' => $keyVersion,
                    'kfp' => $keyFingerprint,
                    'smask' => $secretMasked,
                    'lrot' => $lastRotatedAt,
                    'rev' => $revokedAt,
                    'dc' => $deptCode,
                    'id' => $id,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_outbound_providers (
                    id, provider_key, display_name, category, service_description, adapter_class,
                    base_url, auth_method, auth_header_name, api_version,
                    supported_operations_json, supported_countries_json, capabilities_json,
                    timeout_ms, retry_max, retry_backoff_ms, rate_limit_rpm,
                    health_status, availability_status, environment_assignment,
                    pricing_metadata_json, docs_ref, operational_limits_json,
                    credentials_encrypted, key_version, key_fingerprint, secret_masked, last_rotated_at,
                    department_code, created_by_user_id
                 ) VALUES (
                    :id, :pk, :dn, :cat, :desc, :ac,
                    :url, :am, :ahn, :av,
                    :ops, :ctry, :cap,
                    :tms, :rmax, :rbm, :rpm,
                    "unknown", :avail, :env,
                    :pm, :docs, :lim,
                    :cenc, :kv, :kfp, :smask, :lrot,
                    :dc, :cby
                 )',
                [
                    'id' => $id,
                    'pk' => $providerKey,
                    'dn' => $displayName,
                    'cat' => $category,
                    'desc' => (string)($payload['service_description'] ?? ''),
                    'ac' => (string)($payload['adapter_class'] ?? 'CoreProviderBridgeAdapter'),
                    'url' => $targetBaseUrl,
                    'am' => $authMethod,
                    'ahn' => trim((string)($payload['auth_header_name'] ?? 'Authorization')) ?: 'Authorization',
                    'av' => trim((string)($payload['api_version'] ?? 'v1')) ?: 'v1',
                    'ops' => json_encode($ops),
                    'ctry' => json_encode($countries),
                    'cap' => json_encode($capabilities),
                    'tms' => max(1000, min(60000, (int)($payload['timeout_ms'] ?? 30000))),
                    'rmax' => max(0, min(5, (int)($payload['retry_max'] ?? 2))),
                    'rbm' => max(100, min(5000, (int)($payload['retry_backoff_ms'] ?? 350))),
                    'rpm' => max(1, min(10000, (int)($payload['rate_limit_rpm'] ?? 120))),
                    'avail' => $availability,
                    'env' => $envAssign,
                    'pm' => json_encode($pricingMeta),
                    'docs' => $payload['docs_ref'] ?? null,
                    'lim' => json_encode($newLimits),
                    'cenc' => $credEncrypted,
                    'kv' => $keyVersion,
                    'kfp' => $keyFingerprint,
                    'smask' => $secretMasked,
                    'lrot' => $lastRotatedAt,
                    'dc' => $deptCode,
                    'cby' => $ctx['user_id'],
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $existing ? 'HACOS_OUTBOUND_PROVIDER_UPDATED' : 'HACOS_OUTBOUND_PROVIDER_CREATED',
            'outbound_provider',
            $id,
            ['provider_key' => $providerKey, 'environment_assignment' => $envAssign, 'availability_status' => $availability, 'credentials_supplied' => !empty($credentialsInput)],
            'success',
            $request
        );

        return [
            'approval_required' => false,
            'provider' => self::getSafeProvider($db, $providerKey),
        ];
    }

    public static function rotateCredentials(Database $db, array $ctx, string $providerKey, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $db, $request);

        $row = $db->fetchOne('SELECT * FROM hacos_outbound_providers WHERE provider_key = :pk LIMIT 1', ['pk' => $providerKey]);
        if (!$row) {
            Response::notFound('Outbound provider not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $db, $request);

        $creds = is_array($payload['credentials'] ?? null) ? $payload['credentials'] : [];
        if (empty($creds)) {
            foreach (['api_key', 'secret_key', 'public_key', 'password', 'webhook_secret'] as $k) {
                if (!empty($payload[$k])) {
                    $creds[$k] = (string)$payload[$k];
                }
            }
        }
        if (empty($creds)) {
            Response::error('New credentials payload (e.g. api_key or secret_key) is required for rotation.', 422);
        }

        $nextVersion = max(1, (int)($row['key_version'] ?? 1)) + 1;
        [$encrypted, $kv, $fp, $masked] = self::encryptCredentialBundle($creds, $nextVersion);

        $db->execute(
            'UPDATE hacos_outbound_providers
             SET credentials_encrypted = :cenc, key_version = :kv, key_fingerprint = :kfp, secret_masked = :smask,
                 last_rotated_at = NOW(), revoked_at = NULL
             WHERE id = :id',
            [
                'cenc' => $encrypted,
                'kv' => $kv,
                'kfp' => $fp,
                'smask' => $masked,
                'id' => $row['id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_OUTBOUND_CREDENTIAL_ROTATED',
            'outbound_provider',
            (string)$row['id'],
            ['provider_key' => $providerKey, 'key_version' => $kv, 'secret_masked' => $masked],
            'success',
            $request
        );

        return self::getSafeProvider($db, $providerKey);
    }

    public static function revokeCredentials(Database $db, array $ctx, string $providerKey, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $db, $request);

        $row = $db->fetchOne('SELECT * FROM hacos_outbound_providers WHERE provider_key = :pk LIMIT 1', ['pk' => $providerKey]);
        if (!$row) {
            Response::notFound('Outbound provider not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $db, $request);

        $reason = mb_substr(trim((string)($payload['reason'] ?? 'Operator credential revocation')), 0, 240);
        $db->execute(
            'UPDATE hacos_outbound_providers
             SET credentials_encrypted = NULL, key_fingerprint = NULL, secret_masked = NULL,
                 revoked_at = NOW(), availability_status = "paused", health_status = "unknown"
             WHERE id = :id',
            ['id' => $row['id']]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_OUTBOUND_CREDENTIAL_REVOKED',
            'outbound_provider',
            (string)$row['id'],
            ['provider_key' => $providerKey, 'reason' => $reason],
            'success',
            $request
        );

        return self::getSafeProvider($db, $providerKey);
    }

    public static function saveRoute(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.manage', $db, $request);

        $serviceKey = strtolower(preg_replace('/[^a-z0-9_]/', '', strtolower(trim((string)($payload['business_service_key'] ?? '')))) ?: '');
        $providerKey = strtolower(trim((string)($payload['provider_key'] ?? '')));
        $adapterKey = trim((string)($payload['linked_adapter_key'] ?? 'service_availability'));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        $priorityOrder = max(1, min(100, (int)($payload['priority_order'] ?? 1)));
        $isPrimary = !empty($payload['is_primary']) ? 1 : 0;
        $isEnabled = array_key_exists('is_enabled', $payload) ? (!empty($payload['is_enabled']) ? 1 : 0) : 1;
        $failoverEnabled = array_key_exists('failover_enabled', $payload) ? (!empty($payload['failover_enabled']) ? 1 : 0) : 1;
        $limits = is_array($payload['operational_limits'] ?? null) ? $payload['operational_limits'] : [];

        if ($serviceKey === '' || $providerKey === '') {
            Response::error('business_service_key and provider_key are required.', 422);
        }

        $prov = $db->fetchOne('SELECT id, provider_key, category, department_code, environment_assignment, supported_operations_json, capabilities_json FROM hacos_outbound_providers WHERE provider_key = :pk LIMIT 1', ['pk' => $providerKey]);
        if (!$prov) {
            Response::notFound("Provider '{$providerKey}' does not exist.");
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$prov['department_code'], $db, $request);

        // Enforce active business safeguards: Paystack remains active customer wallet funding gateway
        $fundingServiceKeys = ['wallet_funding', 'dva_funding', 'customer_funding', 'funding', 'deposit'];
        if (str_contains($providerKey, 'flutterwave') && in_array($serviceKey, $fundingServiceKeys, true) && $isEnabled === 1) {
            Response::error(
                'Flutterwave customer wallet funding is disabled. Paystack remains the active customer wallet funding gateway.',
                403,
                ['provider_key' => $providerKey, 'business_service_key' => $serviceKey],
                'FLUTTERWAVE_FUNDING_DISABLED'
            );
        }

        // Block unauthorized public exposure of Runware / internal-only AI providers
        $provCaps = json_decode((string)($prov['capabilities_json'] ?? '{}'), true) ?: [];
        if (str_contains($providerKey, 'runware') || !empty($provCaps['standalone_customer_resale_blocked'])) {
            if (str_starts_with($serviceKey, 'public_') || str_starts_with($serviceKey, 'resale_') || str_contains($serviceKey, 'customer_api')) {
                Response::error(
                    "Provider '{$providerKey}' is restricted to internal use and cannot be routed to public customer APIs.",
                    403,
                    ['provider_key' => $providerKey, 'business_service_key' => $serviceKey],
                    'INTERNAL_PROVIDER_PUBLIC_ROUTE_BLOCKED'
                );
            }
        }

        // Validate category compatibility when provider has an explicit domain category
        $categoryServiceMap = [
            'telecom' => ['airtime', 'data', 'cable', 'electricity', 'telecom', 'vtu', 'bills', 'exam'],
            'payment' => ['payment', 'wallet', 'funding', 'dva', 'transfer', 'payout', 'verify_payment'],
            'identity' => ['nin', 'bvn', 'identity', 'kyc', 'verification'],
            'messaging_sms' => ['sms', 'otp', 'notification', 'termii'],
            'messaging_email' => ['email', 'smtp', 'mail', 'notification'],
            'education' => ['neco', 'ncee', 'exam', 'education', 'pin'],
        ];
        $pCat = strtolower((string)($prov['category'] ?? 'custom_http'));
        if (isset($categoryServiceMap[$pCat])) {
            $compatible = false;
            foreach ($categoryServiceMap[$pCat] as $token) {
                if (str_contains($serviceKey, $token)) {
                    $compatible = true;
                    break;
                }
            }
            if (!$compatible) {
                Response::error(
                    "Provider '{$providerKey}' (category: {$pCat}) is incompatible with service route '{$serviceKey}'.",
                    422,
                    ['provider_key' => $providerKey, 'category' => $pCat, 'business_service_key' => $serviceKey],
                    'INCOMPATIBLE_PROVIDER_ROUTE'
                );
            }
        }

        $existing = $db->fetchOne(
            'SELECT * FROM hacos_service_provider_routes WHERE business_service_key = :bsk AND provider_key = :pk AND country_code = :cc LIMIT 1',
            ['bsk' => $serviceKey, 'pk' => $providerKey, 'cc' => $countryCode]
        );

        if ($isPrimary === 1) {
            $db->execute(
                'UPDATE hacos_service_provider_routes SET is_primary = 0 WHERE business_service_key = :bsk AND country_code = :cc',
                ['bsk' => $serviceKey, 'cc' => $countryCode]
            );
        }

        if ($existing) {
            $db->execute(
                'UPDATE hacos_service_provider_routes SET
                    linked_adapter_key = :lak, priority_order = :prio, is_primary = :ip, is_enabled = :ie,
                    failover_enabled = :fe, operational_limits_json = :lim
                 WHERE id = :id',
                [
                    'lak' => $adapterKey,
                    'prio' => $priorityOrder,
                    'ip' => $isPrimary,
                    'ie' => $isEnabled,
                    'fe' => $failoverEnabled,
                    'lim' => json_encode($limits),
                    'id' => $existing['id'],
                ]
            );
            $routeId = (string)$existing['id'];
        } else {
            $routeId = 'hspr_' . Security::generateUuid();
            $routeCode = 'RTE-' . strtoupper(substr($serviceKey, 0, 8)) . '-' . strtoupper(substr($providerKey, 0, 8)) . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 3));
            $db->execute(
                'INSERT INTO hacos_service_provider_routes
                 (id, route_code, business_service_key, linked_adapter_key, country_code, provider_key, priority_order, is_primary, is_enabled, failover_enabled, operational_limits_json, created_by_user_id)
                 VALUES (:id, :rc, :bsk, :lak, :cc, :pk, :prio, :ip, :ie, :fe, :lim, :cby)',
                [
                    'id' => $routeId,
                    'rc' => $routeCode,
                    'bsk' => $serviceKey,
                    'lak' => $adapterKey,
                    'cc' => $countryCode,
                    'pk' => $providerKey,
                    'prio' => $priorityOrder,
                    'ip' => $isPrimary,
                    'ie' => $isEnabled,
                    'fe' => $failoverEnabled,
                    'lim' => json_encode($limits),
                    'cby' => $ctx['user_id'],
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_OUTBOUND_ROUTE_SAVED',
            'outbound_route',
            $routeId,
            ['business_service_key' => $serviceKey, 'provider_key' => $providerKey, 'priority_order' => $priorityOrder, 'is_enabled' => $isEnabled],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_service_provider_routes WHERE id = :id LIMIT 1', ['id' => $routeId]) ?: [];
    }

    public static function testProviderHealth(Database $db, array $ctx, string $providerKey, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.view', $db, $request);

        $row = $db->fetchOne('SELECT * FROM hacos_outbound_providers WHERE provider_key = :pk LIMIT 1', ['pk' => $providerKey]);
        if (!$row) {
            Response::notFound('Outbound provider not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $db, $request);

        $creds = self::decryptCredentialBundle($row['credentials_encrypted'] ?? null);
        $adapter = new CoreProviderBridgeAdapter();
        $res = $adapter->healthCheck($row, $creds);

        $db->execute(
            'UPDATE hacos_outbound_providers
             SET health_status = :hs, last_health_check_at = NOW(), last_health_message = :hm, last_latency_ms = :lat
             WHERE id = :id',
            [
                'hs' => $res['health_status'],
                'hm' => mb_substr((string)$res['message'], 0, 250),
                'lat' => (int)$res['latency_ms'],
                'id' => $row['id'],
            ]
        );

        self::insertLog($db, [
            'request_id' => 'hlth_' . bin2hex(random_bytes(5)),
            'idempotency_key' => null,
            'business_service_key' => 'health_probe',
            'operation' => 'health_check',
            'provider_key' => $providerKey,
            'fallback_from_provider_key' => null,
            'attempt_number' => 1,
            'execution_mode' => 'health_probe',
            'environment_assignment' => (string)$row['environment_assignment'],
            'status' => $res['ok'] ? 'success' : ($res['execution_mode'] === 'unconfigured' ? 'unconfigured' : 'failed'),
            'normalized_error_code' => $res['normalized_error_code'],
            'http_status' => $res['http_status'],
            'latency_ms' => (int)$res['latency_ms'],
            'usage_units' => 0.0,
            'estimated_cost_ngn' => 0.0,
            'estimated_cost_usd' => 0.0,
            'request_summary' => ['probe' => 'health_check'],
            'response_summary' => ['message' => $res['message'], 'execution_mode' => $res['execution_mode']],
            'actor_user_id' => $ctx['user_id'],
        ]);

        return [
            'provider' => self::getSafeProvider($db, $providerKey),
            'health_result' => $res,
        ];
    }

    public static function resetCircuitBreaker(Database $db, array $ctx, string $providerKey, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.manage', $db, $request);

        $row = $db->fetchOne('SELECT * FROM hacos_outbound_providers WHERE provider_key = :pk LIMIT 1', ['pk' => $providerKey]);
        if (!$row) {
            Response::notFound('Outbound provider not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $db, $request);

        $db->execute(
            'UPDATE hacos_outbound_providers SET circuit_state = "closed", consecutive_failures = 0, circuit_opened_at = NULL WHERE id = :id',
            ['id' => $row['id']]
        );
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_OUTBOUND_CIRCUIT_RESET',
            'outbound_provider',
            (string)$row['id'],
            ['provider_key' => $providerKey],
            'success',
            $request
        );
        return self::getSafeProvider($db, $providerKey);
    }

    /**
     * Check whether an enabled outbound provider route is available BEFORE debiting a customer wallet.
     */
    public static function hasEnabledRoute(Database $db, string $serviceKey, string $countryCode = 'NG', string $mode = 'live'): bool
    {
        HacosFoundationService::ensureInitialized($db);
        $serviceKey = strtolower(trim($serviceKey));
        $countryCode = strtoupper(trim($countryCode)) ?: 'NG';
        $mode = strtolower(trim($mode));

        $routes = $db->fetchAll(
            'SELECT p.availability_status, p.environment_assignment, p.circuit_state, p.circuit_opened_at
             FROM hacos_service_provider_routes r
             INNER JOIN hacos_outbound_providers p ON p.provider_key = r.provider_key
             WHERE r.business_service_key = :bsk AND r.country_code = :cc AND r.is_enabled = 1
             ORDER BY r.is_primary DESC, r.priority_order ASC',
            ['bsk' => $serviceKey, 'cc' => $countryCode]
        );
        foreach ($routes as $row) {
            $avail = strtolower((string)($row['availability_status'] ?? 'paused'));
            if ($avail === 'disabled') {
                continue;
            }
            if ($mode === 'live' && in_array($avail, ['paused', 'maintenance'], true)) {
                continue;
            }
            if ($mode === 'live' && strtolower((string)($row['environment_assignment'] ?? 'sandbox')) !== 'production') {
                continue;
            }
            $cState = strtolower((string)($row['circuit_state'] ?? 'closed'));
            if ($cState === 'open') {
                $openedAt = !empty($row['circuit_opened_at']) ? strtotime((string)$row['circuit_opened_at']) : 0;
                if ((time() - $openedAt) < self::CIRCUIT_COOLDOWN_SEC) {
                    continue;
                }
            }
            return true;
        }
        return false;
    }

    public static function executeOutbound(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.execute', $db, $request);

        $serviceKey = strtolower(trim((string)($payload['business_service_key'] ?? '')));
        $operation = strtolower(trim((string)($payload['operation'] ?? '')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        $mode = strtolower(trim((string)($payload['mode'] ?? 'sandbox_test')));
        $idempotencyKey = trim((string)($payload['idempotency_key'] ?? '')) ?: null;
        $returnErrorsOnly = !empty($payload['return_errors_only']);

        if ($serviceKey === '' || $operation === '') {
            if ($returnErrorsOnly) {
                return [
                    'ok' => false,
                    'status' => 'failed',
                    'normalized_error_code' => 'INVALID_OUTBOUND_REQUEST',
                    'message' => 'business_service_key and operation are required.',
                ];
            }
            Response::error('business_service_key and operation are required.', 422);
        }

        // 1. Idempotency check FIRST — exact replay without duplicate outbound execution or duplicate log row
        if ($idempotencyKey !== null) {
            $prior = $db->fetchOne(
                'SELECT * FROM hacos_outbound_provider_logs WHERE business_service_key = :bsk AND idempotency_key = :ik LIMIT 1',
                ['bsk' => $serviceKey, 'ik' => $idempotencyKey]
            );
            if ($prior) {
                $respSum = json_decode((string)($prior['response_summary_json'] ?? '{}'), true) ?: [];
                return [
                    'ok' => $prior['status'] === 'success',
                    'idempotent_replay' => true,
                    'request_id' => $prior['request_id'],
                    'provider_key' => $prior['provider_key'],
                    'fallback_from_provider_key' => $prior['fallback_from_provider_key'],
                    'execution_mode' => $prior['execution_mode'],
                    'status' => $prior['status'],
                    'normalized_error_code' => $prior['normalized_error_code'],
                    'estimated_cost_ngn' => (float)$prior['estimated_cost_ngn'],
                    'estimated_cost_usd' => (float)$prior['estimated_cost_usd'],
                    'response_summary' => $respSum,
                    'data' => is_array($respSum['data'] ?? null) ? $respSum['data'] : [],
                ];
            }
        }

        // 2. Resolve enabled routes ordered by primary & priority (explicit aliases prevent r.*/p.* column collisions)
        $routes = $db->fetchAll(
            'SELECT r.id AS route_id, r.route_code, r.business_service_key, r.linked_adapter_key,
                    r.country_code AS route_country_code, r.priority_order, r.is_primary, r.is_enabled,
                    r.failover_enabled, r.operational_limits_json AS route_limits_json,
                    p.*
             FROM hacos_service_provider_routes r
             INNER JOIN hacos_outbound_providers p ON p.provider_key = r.provider_key
             WHERE r.business_service_key = :bsk AND r.country_code = :cc AND r.is_enabled = 1
             ORDER BY r.is_primary DESC, r.priority_order ASC',
            ['bsk' => $serviceKey, 'cc' => $countryCode]
        );
        if (empty($routes)) {
            $msg = "No enabled outbound provider routes found for '{$serviceKey}' ({$countryCode}).";
            if ($returnErrorsOnly) {
                return [
                    'ok' => false,
                    'status' => 'failed',
                    'normalized_error_code' => 'OUTBOUND_ROUTE_UNAVAILABLE',
                    'message' => $msg,
                ];
            }
            Response::error($msg, 422, null, 'OUTBOUND_ROUTE_UNAVAILABLE');
        }

        $reqId = 'out_' . bin2hex(random_bytes(6));
        $adapter = new CoreProviderBridgeAdapter();
        $simFailures = is_array($payload['simulate_provider_failures'] ?? null) ? $payload['simulate_provider_failures'] : [];
        $scrubbedReq = self::scrubSensitive($payload['payload'] ?? ['operation' => $operation, 'country_code' => $countryCode]);

        $fallbackFrom = null;
        $lastOutcome = null;
        $attemptsTotal = 0;

        foreach ($routes as $idx => $routeRow) {
            $pk = (string)$routeRow['provider_key'];
            $avail = strtolower((string)($routeRow['availability_status'] ?? 'paused'));
            if ($avail === 'disabled') {
                continue;
            }
            if ($mode === 'live' && in_array($avail, ['paused', 'maintenance'], true)) {
                continue;
            }
            if ($mode === 'live' && strtolower((string)($routeRow['environment_assignment'] ?? 'sandbox')) !== 'production') {
                continue;
            }

            // Circuit breaker check
            $cState = strtolower((string)($routeRow['circuit_state'] ?? 'closed'));
            if ($cState === 'open') {
                $openedAt = !empty($routeRow['circuit_opened_at']) ? strtotime((string)$routeRow['circuit_opened_at']) : 0;
                if ((time() - $openedAt) < self::CIRCUIT_COOLDOWN_SEC) {
                    if ($fallbackFrom === null) {
                        $fallbackFrom = $pk;
                    }
                    continue;
                }
                $db->execute('UPDATE hacos_outbound_providers SET circuit_state = "half_open" WHERE provider_key = :pk', ['pk' => $pk]);
            }

            $val = $adapter->validateRequest($routeRow, $operation, is_array($payload['payload'] ?? null) ? $payload['payload'] : []);
            if (empty($val['valid'])) {
                return [
                    'ok' => false,
                    'request_id' => $reqId,
                    'provider_key' => $pk,
                    'normalized_error_code' => 'PROVIDER_VALIDATION_ERROR',
                    'message' => $val['error'],
                ];
            }

            $creds = self::decryptCredentialBundle($routeRow['credentials_encrypted'] ?? null);
            $maxRetries = max(0, min(3, (int)($routeRow['retry_max'] ?? 1)));
            $attemptRes = null;

            for ($try = 0; $try <= $maxRetries; $try++) {
                $attemptsTotal++;
                $execPayload = is_array($payload['payload'] ?? null) ? $payload['payload'] : [];
                $execPayload['mode'] = $mode;
                if (isset($simFailures[$pk])) {
                    $execPayload['simulate_error'] = (string)$simFailures[$pk];
                } elseif (!empty($payload['simulate_error']) && $idx === 0) {
                    $execPayload['simulate_error'] = (string)$payload['simulate_error'];
                }

                $attemptRes = $adapter->execute($routeRow, $creds, $operation, $execPayload);
                if (!empty($attemptRes['ok']) || empty($attemptRes['retryable'])) {
                    break;
                }
            }

            $lastOutcome = $attemptRes;
            if ($attemptRes && !empty($attemptRes['ok'])) {
                $isLiveExec = ($attemptRes['execution_mode'] ?? '') === 'live_provider';
                if ($isLiveExec) {
                    $db->execute(
                        'UPDATE hacos_outbound_providers SET circuit_state = "closed", consecutive_failures = 0, circuit_opened_at = NULL, health_status = "healthy", last_latency_ms = :lat WHERE provider_key = :pk',
                        ['lat' => (int)$attemptRes['latency_ms'], 'pk' => $pk]
                    );
                } else {
                    // Never allow sandbox/dry-run tests to falsely mark a provider healthy in production
                    $db->execute(
                        'UPDATE hacos_outbound_providers SET circuit_state = "closed", consecutive_failures = 0, circuit_opened_at = NULL, health_status = IF(health_status = "unknown", "sandbox", health_status), last_latency_ms = :lat WHERE provider_key = :pk',
                        ['lat' => (int)$attemptRes['latency_ms'], 'pk' => $pk]
                    );
                }

                self::insertLog($db, [
                    'request_id' => $reqId,
                    'idempotency_key' => $idempotencyKey,
                    'business_service_key' => $serviceKey,
                    'operation' => $operation,
                    'provider_key' => $pk,
                    'fallback_from_provider_key' => $fallbackFrom,
                    'attempt_number' => $attemptsTotal,
                    'execution_mode' => (string)$attemptRes['execution_mode'],
                    'environment_assignment' => (string)$routeRow['environment_assignment'],
                    'status' => 'success',
                    'normalized_error_code' => null,
                    'http_status' => $attemptRes['http_status'],
                    'latency_ms' => (int)$attemptRes['latency_ms'],
                    'usage_units' => (float)$attemptRes['usage_units'],
                    'estimated_cost_ngn' => (float)$attemptRes['estimated_cost_ngn'],
                    'estimated_cost_usd' => (float)$attemptRes['estimated_cost_usd'],
                    'request_summary' => $scrubbedReq,
                    'response_summary' => self::scrubSensitive(['message' => $attemptRes['message'], 'data' => $attemptRes['data']]),
                    'actor_user_id' => $ctx['user_id'],
                ]);

                return [
                    'ok' => true,
                    'idempotent_replay' => false,
                    'failover_used' => $fallbackFrom !== null,
                    'attempts_total' => $attemptsTotal,
                    'request_id' => $reqId,
                    'provider_key' => $pk,
                    'fallback_from_provider_key' => $fallbackFrom,
                    'execution_mode' => $attemptRes['execution_mode'],
                    'status' => 'success',
                    'latency_ms' => (int)$attemptRes['latency_ms'],
                    'estimated_cost_ngn' => (float)$attemptRes['estimated_cost_ngn'],
                    'estimated_cost_usd' => (float)$attemptRes['estimated_cost_usd'],
                    'message' => $attemptRes['message'],
                    'data' => $attemptRes['data'],
                ];
            }

            // Record failure & trip circuit breaker if threshold hit
            $fails = ((int)($routeRow['consecutive_failures'] ?? 0)) + 1;
            $tripOpen = $fails >= self::CIRCUIT_FAILURE_THRESHOLD;
            $db->execute(
                'UPDATE hacos_outbound_providers
                 SET consecutive_failures = :cf,
                     circuit_state = :cs,
                     circuit_opened_at = IF(:cs2 = "open", NOW(), circuit_opened_at),
                     health_status = IF(:cs3 = "open", "unhealthy", "degraded")
                 WHERE provider_key = :pk',
                [
                    'cf' => $fails,
                    'cs' => $tripOpen ? 'open' : 'closed',
                    'cs2' => $tripOpen ? 'open' : 'closed',
                    'cs3' => $tripOpen ? 'open' : 'closed',
                    'pk' => $pk,
                ]
            );

            if ($fallbackFrom === null) {
                $fallbackFrom = $pk;
            }
            if (empty($routeRow['failover_enabled'])) {
                break;
            }
        }

        $finalProv = $fallbackFrom ?? (string)$routes[0]['provider_key'];
        self::insertLog($db, [
            'request_id' => $reqId,
            'idempotency_key' => $idempotencyKey,
            'business_service_key' => $serviceKey,
            'operation' => $operation,
            'provider_key' => $finalProv,
            'fallback_from_provider_key' => $fallbackFrom,
            'attempt_number' => max(1, $attemptsTotal),
            'execution_mode' => (string)($lastOutcome['execution_mode'] ?? 'simulated_sandbox'),
            'environment_assignment' => 'sandbox',
            'status' => ($lastOutcome['execution_mode'] ?? '') === 'unconfigured' ? 'unconfigured' : 'failed',
            'normalized_error_code' => (string)($lastOutcome['normalized_error_code'] ?? 'OUTBOUND_EXECUTION_FAILED'),
            'http_status' => $lastOutcome['http_status'] ?? null,
            'latency_ms' => (int)($lastOutcome['latency_ms'] ?? 0),
            'usage_units' => 0.0,
            'estimated_cost_ngn' => 0.0,
            'estimated_cost_usd' => 0.0,
            'request_summary' => $scrubbedReq,
            'response_summary' => self::scrubSensitive(['message' => $lastOutcome['message'] ?? 'All enabled routes failed']),
            'actor_user_id' => $ctx['user_id'],
        ]);

        return [
            'ok' => false,
            'idempotent_replay' => false,
            'failover_used' => count($routes) > 1,
            'attempts_total' => $attemptsTotal,
            'request_id' => $reqId,
            'provider_key' => $finalProv,
            'execution_mode' => $lastOutcome['execution_mode'] ?? 'simulated_sandbox',
            'status' => 'failed',
            'normalized_error_code' => $lastOutcome['normalized_error_code'] ?? 'OUTBOUND_EXECUTION_FAILED',
            'message' => $lastOutcome['message'] ?? 'Outbound execution failed across enabled routes.',
        ];
    }

    // ---- INTERNAL HELPERS ----

    /**
     * @return array{0: string, 1: int, 2: string, 3: string}
     */
    private static function encryptCredentialBundle(array $credentials, int $keyVersion): array
    {
        $clean = [];
        foreach ($credentials as $k => $v) {
            if (is_string($v) && trim($v) !== '') {
                $clean[(string)$k] = trim($v);
            }
        }
        $primary = (string)($clean['secret_key'] ?? $clean['api_key'] ?? $clean['password'] ?? reset($clean) ?: '');
        $json = json_encode($clean, JSON_UNESCAPED_SLASHES) ?: '{}';
        $encrypted = Encryption::encryptSecret($json, self::SECRET_CONTEXT, $keyVersion);
        $fingerprint = Encryption::fingerprintSecret($primary, self::SECRET_CONTEXT);
        $masked = Encryption::maskSecret($primary);
        return [$encrypted, $keyVersion, $fingerprint, $masked];
    }

    /**
     * @return array<string, string>
     */
    private static function decryptCredentialBundle(?string $encrypted): array
    {
        if ($encrypted === null || $encrypted === '') {
            return [];
        }
        $raw = Encryption::decryptSecret($encrypted, self::SECRET_CONTEXT);
        if (!$raw) {
            return [];
        }
        $decoded = json_decode($raw, true);
        return is_array($decoded) ? array_map('strval', $decoded) : [];
    }

    public static function getSafeProvider(Database $db, string $providerKey): array
    {
        $row = $db->fetchOne(
            'SELECT id, provider_key, display_name, category, service_description, adapter_class,
                    base_url, auth_method, auth_header_name, api_version,
                    supported_operations_json, supported_countries_json, capabilities_json,
                    timeout_ms, retry_max, retry_backoff_ms, rate_limit_rpm,
                    health_status, availability_status, environment_assignment,
                    pricing_metadata_json, docs_ref, operational_limits_json,
                    linked_core_provider_id, linked_ai_provider_id,
                    key_version, key_fingerprint, secret_masked, last_rotated_at, revoked_at,
                    circuit_state, consecutive_failures, circuit_opened_at,
                    last_health_check_at, last_health_message, last_latency_ms,
                    department_code, created_at, updated_at,
                    (credentials_encrypted IS NOT NULL AND credentials_encrypted != "") AS has_credentials
             FROM hacos_outbound_providers
             WHERE provider_key = :pk LIMIT 1',
            ['pk' => $providerKey]
        );
        if (!$row) {
            return [];
        }
        return self::hydrateSafeProvider($row);
    }

    private static function listProviders(Database $db, array $ctx): array
    {
        $sql = 'SELECT id, provider_key, display_name, category, service_description, adapter_class,
                       base_url, auth_method, auth_header_name, api_version,
                       supported_operations_json, supported_countries_json, capabilities_json,
                       timeout_ms, retry_max, retry_backoff_ms, rate_limit_rpm,
                       health_status, availability_status, environment_assignment,
                       pricing_metadata_json, docs_ref, operational_limits_json,
                       linked_core_provider_id, linked_ai_provider_id,
                       key_version, key_fingerprint, secret_masked, last_rotated_at, revoked_at,
                       circuit_state, consecutive_failures, circuit_opened_at,
                       last_health_check_at, last_health_message, last_latency_ms,
                       department_code, created_at, updated_at,
                       (credentials_encrypted IS NOT NULL AND credentials_encrypted != "") AS has_credentials
                FROM hacos_outbound_providers';
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'pdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $sql .= ' WHERE department_code IN (' . implode(', ', $ph) . ')';
        }
        $sql .= ' ORDER BY category ASC, display_name ASC';
        $rows = $db->fetchAll($sql, $params);
        return array_map([self::class, 'hydrateSafeProvider'], $rows);
    }

    private static function detectCoreCredentials(array $row): array
    {
        $coreLinked = trim((string)($row['linked_core_provider_id'] ?? ''));
        $pk = strtolower(trim((string)($row['provider_key'] ?? '')));
        try {
            if ($coreLinked !== '') {
                $c = Database::getInstance()->fetchOne(
                    'SELECT api_key, secret_key, public_key, is_active FROM providers WHERE id = :id LIMIT 1',
                    ['id' => $coreLinked]
                );
                if (!empty($c) && (!empty($c['api_key']) || !empty($c['secret_key']))) {
                    return [true, 'core_providers_table'];
                }
            } elseif ($pk === 'termii_sms') {
                $sms = (new \HambakTech\Services\SmsService())->getDiagnosticsSummary();
                if (!empty($sms['configured'])) {
                    return [true, 'env_sms_service'];
                }
            } elseif ($pk === 'hambak_smtp') {
                $s = Database::getInstance()->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "smtp_config" LIMIT 1');
                $cfg = $s ? (json_decode((string)$s['setting_value'], true) ?: []) : [];
                if (!empty($cfg['host']) && !empty($cfg['username'])) {
                    return [true, 'system_settings_smtp'];
                }
            } elseif (str_contains($pk, 'runware')) {
                $rwKey = trim((string)($_ENV['RUNWARE_API_KEY'] ?? getenv('RUNWARE_API_KEY') ?: ''));
                if ($rwKey !== '') {
                    return [true, 'env_runware'];
                }
            }
        } catch (Throwable) {
        }
        return [false, null];
    }

    private static function hydrateSafeProvider(array $row): array
    {
        unset($row['credentials_encrypted']);
        [$coreDetected, $coreSource] = self::detectCoreCredentials($row);
        $row['has_credentials'] = !empty($row['has_credentials']);
        $row['core_credentials_detected'] = $coreDetected;
        $row['credential_source'] = $row['has_credentials'] ? 'encrypted_vault' : ($coreSource ?? 'none');
        $row['supported_operations'] = json_decode((string)($row['supported_operations_json'] ?? '[]'), true) ?: [];
        $row['supported_countries'] = json_decode((string)($row['supported_countries_json'] ?? '[]'), true) ?: [];
        $row['capabilities'] = json_decode((string)($row['capabilities_json'] ?? '{}'), true) ?: [];
        $row['pricing_metadata'] = json_decode((string)($row['pricing_metadata_json'] ?? '{}'), true) ?: [];
        $row['operational_limits'] = json_decode((string)($row['operational_limits_json'] ?? '{}'), true) ?: [];
        $row['key_version'] = (int)($row['key_version'] ?? 1);
        $row['timeout_ms'] = (int)($row['timeout_ms'] ?? 30000);
        $row['retry_max'] = (int)($row['retry_max'] ?? 2);
        $row['rate_limit_rpm'] = (int)($row['rate_limit_rpm'] ?? 120);
        $row['consecutive_failures'] = (int)($row['consecutive_failures'] ?? 0);
        $row['last_latency_ms'] = (int)($row['last_latency_ms'] ?? 0);
        unset(
            $row['supported_operations_json'],
            $row['supported_countries_json'],
            $row['capabilities_json'],
            $row['pricing_metadata_json'],
            $row['operational_limits_json']
        );
        return $row;
    }

    private static function listRoutes(Database $db): array
    {
        $rows = $db->fetchAll('SELECT * FROM hacos_service_provider_routes ORDER BY business_service_key ASC, priority_order ASC');
        foreach ($rows as &$r) {
            $r['priority_order'] = (int)$r['priority_order'];
            $r['is_primary'] = !empty($r['is_primary']);
            $r['is_enabled'] = !empty($r['is_enabled']);
            $r['failover_enabled'] = !empty($r['failover_enabled']);
            $r['operational_limits'] = json_decode((string)($r['operational_limits_json'] ?? '{}'), true) ?: [];
            unset($r['operational_limits_json']);
        }
        unset($r);
        return $rows;
    }

    private static function listLogs(Database $db): array
    {
        $rows = $db->fetchAll('SELECT * FROM hacos_outbound_provider_logs ORDER BY created_at DESC LIMIT 60');
        foreach ($rows as &$r) {
            $r['request_summary'] = json_decode((string)($r['request_summary_json'] ?? '{}'), true) ?: [];
            $r['response_summary'] = json_decode((string)($r['response_summary_json'] ?? '{}'), true) ?: [];
            $r['estimated_cost_ngn'] = (float)$r['estimated_cost_ngn'];
            $r['estimated_cost_usd'] = (float)$r['estimated_cost_usd'];
            unset($r['request_summary_json'], $r['response_summary_json']);
        }
        unset($r);
        return $rows;
    }

    private static function listProposals(Database $db, array $ctx): array
    {
        $rows = $db->fetchAll('SELECT * FROM hacos_outbound_provider_proposals ORDER BY created_at DESC LIMIT 40');
        foreach ($rows as &$r) {
            $r['requested_changes'] = json_decode((string)($r['requested_changes_json'] ?? '{}'), true) ?: [];
            unset($r['requested_changes_json']);
        }
        unset($r);
        if (empty($ctx['is_department_scoped'])) {
            return $rows;
        }
        $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        return array_values(array_filter($rows, fn($r) => in_array(strtoupper((string)$r['department_code']), $allowed, true)));
    }

    private static function insertLog(Database $db, array $entry): void
    {
        try {
            $db->execute(
                'INSERT INTO hacos_outbound_provider_logs
                 (id, request_id, idempotency_key, business_service_key, operation, provider_key, fallback_from_provider_key,
                  attempt_number, execution_mode, environment_assignment, status, normalized_error_code, http_status,
                  latency_ms, usage_units, estimated_cost_ngn, estimated_cost_usd, request_summary_json, response_summary_json, actor_user_id)
                 VALUES
                 (:id, :rid, :ik, :bsk, :op, :pk, :ffpk, :att, :em, :env, :st, :nec, :hs, :lat, :uu, :cngn, :cusd, :reqs, :ress, :auid)',
                [
                    'id' => 'hopl_' . Security::generateUuid(),
                    'rid' => $entry['request_id'],
                    'ik' => $entry['idempotency_key'],
                    'bsk' => $entry['business_service_key'],
                    'op' => $entry['operation'],
                    'pk' => $entry['provider_key'],
                    'ffpk' => $entry['fallback_from_provider_key'],
                    'att' => $entry['attempt_number'],
                    'em' => $entry['execution_mode'],
                    'env' => $entry['environment_assignment'],
                    'st' => $entry['status'],
                    'nec' => $entry['normalized_error_code'],
                    'hs' => $entry['http_status'],
                    'lat' => $entry['latency_ms'],
                    'uu' => $entry['usage_units'],
                    'cngn' => $entry['estimated_cost_ngn'],
                    'cusd' => $entry['estimated_cost_usd'],
                    'reqs' => json_encode($entry['request_summary'] ?? []),
                    'ress' => json_encode($entry['response_summary'] ?? []),
                    'auid' => $entry['actor_user_id'],
                ]
            );
        } catch (Throwable) {
        }
    }

    private static function scrubSensitive(mixed $data): mixed
    {
        if (is_string($data)) {
            $s = preg_replace('/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/', '[EMAIL]', $data) ?? $data;
            $s = preg_replace('/(?:\+?234|0)[789][01]\d{8}\b/', '[PHONE]', $s) ?? $s;
            $s = preg_replace('/\b\d{11}\b/', '[ID_11]', $s) ?? $s;
            return $s;
        }
        if (!is_array($data)) {
            return $data;
        }
        $secretKeys = ['api_key', 'secret_key', 'public_key', 'password', 'webhook_secret', 'token', 'authorization', 'credentials', 'credentials_encrypted', 'nin', 'bvn', 'pin', 'account_number'];
        $out = [];
        foreach ($data as $k => $v) {
            if (in_array(strtolower((string)$k), $secretKeys, true)) {
                $out[$k] = '[REDACTED]';
            } elseif (is_array($v)) {
                $out[$k] = self::scrubSensitive($v);
            } elseif (is_string($v)) {
                $out[$k] = self::scrubSensitive($v);
            } else {
                $out[$k] = $v;
            }
        }
        return $out;
    }
}
