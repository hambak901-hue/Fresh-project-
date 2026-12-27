<?php
/**
 * @file HacosAiProviderService.php
 * HACOS Phase E — Multi-Provider AI Registry, Model Registry & Department Model Policies.
 *
 * Security Guarantees:
 * - Provider API keys are encrypted via AEAD/HKDF Encryption::encryptSecret() before DB write.
 * - API responses NEVER return api_key_encrypted or plaintext credentials (only has_secret + secret_masked).
 * - SSRF guard rejects loopback, private IPv4/IPv6 ranges, and non-HTTPS endpoints for provider base URLs.
 * - Zero hardcoded vendor/model names in runtime routing logic.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use Hambak\Core\Encryption;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\Hacos\Adapters\AiAdapterRegistry;
use Throwable;

class HacosAiProviderService
{
    public const SECRET_CONTEXT = 'hacos_ai_provider_secret_v1';

    public static function listProviders(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $rows = $db->fetchAll(
            'SELECT p.id, p.provider_code, p.display_name, p.vendor_type, p.base_url, p.auth_mode, p.auth_header_name,
                    p.key_version, p.key_fingerprint, p.secret_masked, p.modalities_json, p.rpm_limit, p.tpm_limit,
                    p.timeout_sec, p.data_retention_policy, p.health_status, p.last_health_check_at,
                    p.last_health_message, p.status, p.created_at, p.updated_at,
                    (p.api_key_encrypted IS NOT NULL AND p.api_key_encrypted != "") AS has_api_key,
                    c.circuit_state, c.consecutive_failures, c.last_latency_ms, c.total_requests, c.total_failures
             FROM hacos_ai_providers p
             LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
             ORDER BY p.provider_code ASC'
        );

        foreach ($rows as &$r) {
            $r['modalities'] = json_decode((string)($r['modalities_json'] ?? '[]'), true) ?: ['text'];
            $r['has_api_key'] = (bool)($r['has_api_key'] ?? false);
            $r['circuit_state'] = (string)($r['circuit_state'] ?? 'closed');
            $r['consecutive_failures'] = (int)($r['consecutive_failures'] ?? 0);
            $r['last_latency_ms'] = (int)($r['last_latency_ms'] ?? 0);
            $r['total_requests'] = (int)($r['total_requests'] ?? 0);
            $r['total_failures'] = (int)($r['total_failures'] ?? 0);
            unset($r['modalities_json'], $r['api_key_encrypted']);
        }
        unset($r);
        return $rows;
    }

    public static function saveProvider(Database $db, array $ctx, array $payload, Request $request, ?string $providerId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $db, $request);

        $providerCode = strtoupper(preg_replace('/[^A-Z0-9_-]/', '', strtoupper(trim((string)($payload['provider_code'] ?? '')))) ?: '');
        $displayName = mb_substr(trim((string)($payload['display_name'] ?? '')), 0, 120);
        $vendorType = strtolower(preg_replace('/[^a-z0-9_-]/', '', strtolower(trim((string)($payload['vendor_type'] ?? 'custom_http')))) ?: 'custom_http');
        $baseUrl = trim((string)($payload['base_url'] ?? ''));
        $authMode = strtolower(trim((string)($payload['auth_mode'] ?? 'bearer')));
        $authHeader = mb_substr(trim((string)($payload['auth_header_name'] ?? 'Authorization')), 0, 64);
        $apiKeyPlain = trim((string)($payload['api_key'] ?? ''));
        $rpmLimit = max(1, min(10000, (int)($payload['rpm_limit'] ?? 60)));
        $tpmLimit = max(1000, min(10000000, (int)($payload['tpm_limit'] ?? 120000)));
        $timeoutSec = max(5, min(120, (int)($payload['timeout_sec'] ?? 30)));
        $retention = mb_substr(trim((string)($payload['data_retention_policy'] ?? 'Zero training retention')), 0, 160);
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));
        $modalities = is_array($payload['modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $payload['modalities']))))
            : ['text'];

        if ($providerCode === '' || $displayName === '' || $baseUrl === '') {
            Response::error('provider_code, display_name, and base_url are required.', 422);
        }
        if (!in_array($authMode, ['bearer', 'header_key', 'query_key', 'none'], true)) {
            Response::error('auth_mode must be bearer, header_key, query_key, or none.', 422);
        }
        if (!in_array($status, ['active', 'paused', 'disabled'], true)) {
            Response::error('status must be active, paused, or disabled.', 422);
        }
        if ($vendorType === 'mock_sandbox' && \HambakTech\Services\Hacos\Adapters\MockAiAdapter::isProductionEnvironment()) {
            Response::error(
                'mock_sandbox providers cannot be registered or activated in production.',
                403,
                ['vendor_type' => 'mock_sandbox'],
                'SANDBOX_DISABLED_IN_PRODUCTION'
            );
        }

        self::assertSafeProviderUrl($baseUrl);

        $existing = null;
        if ($providerId !== null && $providerId !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_ai_providers WHERE id = :id LIMIT 1', ['id' => $providerId]);
            if (!$existing) {
                Response::notFound('AI Provider not found.');
            }
        }

        $targetId = $existing ? (string)$existing['id'] : ('prv_' . substr(bin2hex(random_bytes(8)), 0, 16));
        $dup = $db->fetchOne(
            'SELECT id FROM hacos_ai_providers WHERE provider_code = :pc AND id != :id LIMIT 1',
            ['pc' => $providerCode, 'id' => $targetId]
        );
        if ($dup) {
            Response::error("Provider code '{$providerCode}' already exists.", 409);
        }

        $encrypted = $existing ? ($existing['api_key_encrypted'] ?? null) : null;
        $keyVersion = $existing ? (int)($existing['key_version'] ?? 1) : 1;
        $fingerprint = $existing ? ($existing['key_fingerprint'] ?? null) : null;
        $masked = $existing ? ($existing['secret_masked'] ?? null) : null;

        if ($apiKeyPlain !== '') {
            $keyVersion = $existing ? ($keyVersion + 1) : 1;
            $encrypted = Encryption::encryptSecret($apiKeyPlain, self::SECRET_CONTEXT, $keyVersion);
            $fingerprint = Encryption::fingerprintSecret($apiKeyPlain, self::SECRET_CONTEXT);
            $masked = Encryption::maskSecret($apiKeyPlain);
        }

        if ($existing) {
            $db->execute(
                'UPDATE hacos_ai_providers
                 SET provider_code = :pc, display_name = :dn, vendor_type = :vt, base_url = :url,
                     auth_mode = :am, auth_header_name = :ahn, api_key_encrypted = :enc,
                     key_version = :kv, key_fingerprint = :fp, secret_masked = :msk,
                     modalities_json = :mod, rpm_limit = :rpm, tpm_limit = :tpm,
                     timeout_sec = :to, data_retention_policy = :drp, status = :st
                 WHERE id = :id',
                [
                    'pc' => $providerCode,
                    'dn' => $displayName,
                    'vt' => $vendorType,
                    'url' => $baseUrl,
                    'am' => $authMode,
                    'ahn' => $authHeader,
                    'enc' => $encrypted,
                    'kv' => $keyVersion,
                    'fp' => $fingerprint,
                    'msk' => $masked,
                    'mod' => json_encode($modalities),
                    'rpm' => $rpmLimit,
                    'tpm' => $tpmLimit,
                    'to' => $timeoutSec,
                    'drp' => $retention,
                    'st' => $status,
                    'id' => $targetId,
                ]
            );
            $action = 'HACOS_AI_PROVIDER_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_ai_providers
                 (id, provider_code, display_name, vendor_type, base_url, auth_mode, auth_header_name, api_key_encrypted, key_version, key_fingerprint, secret_masked, modalities_json, rpm_limit, tpm_limit, timeout_sec, data_retention_policy, health_status, status, created_by_user_id)
                 VALUES (:id, :pc, :dn, :vt, :url, :am, :ahn, :enc, :kv, :fp, :msk, :mod, :rpm, :tpm, :to, :drp, "unknown", :st, :cby)',
                [
                    'id' => $targetId,
                    'pc' => $providerCode,
                    'dn' => $displayName,
                    'vt' => $vendorType,
                    'url' => $baseUrl,
                    'am' => $authMode,
                    'ahn' => $authHeader,
                    'enc' => $encrypted,
                    'kv' => $keyVersion,
                    'fp' => $fingerprint,
                    'msk' => $masked,
                    'mod' => json_encode($modalities),
                    'rpm' => $rpmLimit,
                    'tpm' => $tpmLimit,
                    'to' => $timeoutSec,
                    'drp' => $retention,
                    'st' => $status,
                    'cby' => $ctx['user_id'],
                ]
            );
            $action = 'HACOS_AI_PROVIDER_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $action,
            'ai_provider',
            $targetId,
            [
                'provider_code' => $providerCode,
                'vendor_type' => $vendorType,
                'secret_rotated' => $apiKeyPlain !== '',
                'key_version' => $keyVersion,
                'status' => $status,
            ],
            'success',
            $request
        );

        return self::getSafeProvider($db, $targetId);
    }

    public static function testProviderHealth(Database $db, array $ctx, string $providerId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $db, $request);

        $provider = $db->fetchOne('SELECT * FROM hacos_ai_providers WHERE id = :id LIMIT 1', ['id' => $providerId]);
        if (!$provider) {
            Response::notFound('AI Provider not found.');
        }

        self::assertSafeProviderUrl((string)$provider['base_url']);

        $decrypted = AiProviderGateway::resolveProviderSecret($provider);
        $adapter = AiAdapterRegistry::resolve((string)($provider['vendor_type'] ?? 'custom_http'));
        $probe = $adapter->healthCheck($provider, $decrypted);
        $health = (string)($probe['health_status'] ?? 'unhealthy');
        $msg = (string)($probe['message'] ?? 'Health probe completed.');
        $latencyMs = (int)($probe['latency_ms'] ?? 0);

        $db->execute(
            'UPDATE hacos_ai_providers
             SET health_status = :hs, last_health_check_at = NOW(), last_health_message = :hm
             WHERE id = :id',
            ['hs' => $health, 'hm' => mb_substr($msg, 0, 250), 'id' => $providerId]
        );

        if ($health === 'healthy') {
            try {
                // Do NOT close credit-exhausted circuits from a TLS/models reachability ping alone.
                $db->execute(
                    'UPDATE hacos_ai_provider_circuits
                     SET circuit_state = "closed", consecutive_failures = 0, open_until = NULL, last_error_code = NULL, updated_at = NOW()
                     WHERE provider_id = :pid AND COALESCE(last_error_code, "") <> "AI_INSUFFICIENT_CREDITS"',
                    ['pid' => $providerId]
                );
            } catch (Throwable) {
            }
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_AI_PROVIDER_HEALTH_TESTED',
            'ai_provider',
            $providerId,
            ['provider_code' => $provider['provider_code'], 'health_status' => $health, 'latency_ms' => $latencyMs],
            $health === 'unhealthy' ? 'failed' : 'success',
            $request
        );

        return [
            'provider' => self::getSafeProvider($db, $providerId),
            'health_status' => $health,
            'message' => $msg,
            'latency_ms' => $latencyMs,
        ];
    }

    /**
     * Dynamically discover and optionally persist accessible OpenAI-compatible models via GET /v1/models.
     * Never invents prices (pricing_verified=0) and never marks unverified capabilities as verified.
     *
     * @return array<string, mixed>
     */
    public static function syncProviderModels(Database $db, array $ctx, string $providerId, array $payload, Request $request, ?callable $httpTransport = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $db, $request);

        $provider = $db->fetchOne('SELECT * FROM hacos_ai_providers WHERE id = :id LIMIT 1', ['id' => $providerId]);
        if (!$provider) {
            Response::notFound('AI Provider not found.');
        }
        self::assertSafeProviderUrl((string)$provider['base_url']);

        $vendorType = strtolower((string)($provider['vendor_type'] ?? 'custom_http'));
        if ($vendorType !== 'openai_compatible') {
            return HacosCommercialService::syncProviderCatalogue($db, $ctx, $providerId, $payload, $request);
        }

        $includeLegacy = !empty($payload['include_legacy']);
        $persist = !array_key_exists('persist', $payload) || !empty($payload['persist']);
        $apiKey = AiProviderGateway::resolveProviderSecret($provider);
        $adapter = new \HambakTech\Services\Hacos\Adapters\OpenAiCompatibleAdapter();
        $disc = $adapter->listModels($provider, $apiKey, $httpTransport);

        if (empty($disc['ok'])) {
            $db->execute(
                'UPDATE hacos_ai_providers SET health_status = :hs, last_health_check_at = NOW(), last_health_message = :hm WHERE id = :id',
                [
                    'hs' => ($disc['error_code'] ?? '') === 'AI_RATE_LIMITED' ? 'degraded' : 'unhealthy',
                    'hm' => mb_substr((string)$disc['message'], 0, 250),
                    'id' => $providerId,
                ]
            );
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_AI_PROVIDER_MODELS_SYNC_FAILED',
                'ai_provider',
                $providerId,
                ['provider_code' => $provider['provider_code'], 'error_code' => $disc['error_code'] ?? 'SYNC_FAILED', 'http_status' => $disc['http_status'] ?? 0],
                'failed',
                $request
            );
            return [
                'synced' => false,
                'provider_code' => $provider['provider_code'],
                'error_code' => $disc['error_code'] ?? 'SYNC_FAILED',
                'message' => $disc['message'],
                'synced_count' => 0,
                'skipped_legacy_count' => 0,
                'models' => [],
            ];
        }

        $db->execute(
            'UPDATE hacos_ai_providers SET health_status = "healthy", last_health_check_at = NOW(), last_health_message = :hm WHERE id = :id',
            ['hm' => mb_substr((string)$disc['message'], 0, 250), 'id' => $providerId]
        );

        $syncedIds = [];
        $items = [];
        $skippedLegacy = 0;
        $syncSource = 'openai_models_api';

        foreach ($disc['models'] as $m) {
            if (!$includeLegacy && !empty($m['is_legacy_or_excluded'])) {
                $skippedLegacy++;
                continue;
            }
            $pmid = mb_substr((string)$m['provider_model_id'], 0, 120);
            $cat = (string)$m['category'];
            $meta = [
                'owned_by' => $m['owned_by'] ?? null,
                'created' => $m['created'] ?? null,
                'is_reasoning' => !empty($m['is_reasoning']),
                'is_legacy_or_excluded' => !empty($m['is_legacy_or_excluded']),
                'recommended_api' => $m['recommended_api'] ?? 'chat/completions',
                'synced_at' => gmdate('c'),
                'source' => $syncSource,
            ];

            $targetMdlId = null;
            if ($persist) {
                $existing = $db->fetchOne(
                    'SELECT id FROM hacos_ai_models WHERE provider_id = :pid AND provider_model_id = :pmid LIMIT 1',
                    ['pid' => $providerId, 'pmid' => $pmid]
                );
                if ($existing) {
                    $targetMdlId = (string)$existing['id'];
                    $db->execute(
                        'UPDATE hacos_ai_models
                         SET last_synced_at = NOW(), provider_sync_source = :src, discovery_metadata_json = :dm
                         WHERE id = :id',
                        ['src' => $syncSource, 'dm' => json_encode($meta, JSON_UNESCAPED_SLASHES), 'id' => $targetMdlId]
                    );
                } else {
                    $targetMdlId = 'mdl_' . substr(bin2hex(random_bytes(8)), 0, 16);
                    $db->execute(
                        'INSERT INTO hacos_ai_models
                         (id, provider_id, provider_model_id, display_name, description, category, capabilities_json,
                          input_modalities_json, output_modalities_json, context_window_tokens, max_input_tokens, max_output_tokens,
                          supports_tool_calling, supports_structured_output, pricing_unit, cost_currency, pricing_basis,
                          pricing_source, pricing_verified, capabilities_verified, availability_status, health_status,
                          last_synced_at, provider_sync_source, discovery_metadata_json, status, created_by_user_id)
                         VALUES
                         (:id, :pid, :pmid, :dn, :desc, :cat, :caps, :imod, :omod, 128000, 64000, 8192,
                          :tc, :so, :punit, "USD", :pbasis, "openai_models_api_unpriced", 0, 0, "available", "unknown",
                          NOW(), :src, :dm, "active", :cby)',
                        [
                            'id' => $targetMdlId,
                            'pid' => $providerId,
                            'pmid' => $pmid,
                            'dn' => $pmid,
                            'desc' => 'Discovered live via GET /v1/models (' . ($m['owned_by'] ?? 'provider') . '). Pricing and capabilities await verification.',
                            'cat' => $cat,
                            'caps' => json_encode($m['capabilities']),
                            'imod' => json_encode($m['input_modalities']),
                            'omod' => json_encode($m['output_modalities']),
                            'tc' => !empty($m['supports_tool_calling']) ? 1 : 0,
                            'so' => !empty($m['supports_structured_output']) ? 1 : 0,
                            'punit' => in_array($cat, ['image', 'audio_tts', 'audio_stt'], true) ? 'per_request' : 'per_1m_tokens',
                            'pbasis' => in_array($cat, ['image', 'audio_tts', 'audio_stt'], true) ? 'per_request' : 'per_1m_tokens',
                            'src' => $syncSource,
                            'dm' => json_encode($meta, JSON_UNESCAPED_SLASHES),
                            'cby' => $ctx['user_id'] ?? null,
                        ]
                    );
                }
                $syncedIds[] = $targetMdlId;
            }
            $items[] = array_merge($m, [
                'id' => $targetMdlId,
                'provider_id' => $providerId,
                'provider_code' => $provider['provider_code'],
                'pricing_verified' => false,
                'capabilities_verified' => false,
            ]);
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_AI_PROVIDER_MODELS_SYNCED',
            'ai_provider',
            $providerId,
            [
                'provider_code' => $provider['provider_code'],
                'discovered_total' => count($disc['models']),
                'synced_count' => count($items),
                'skipped_legacy_count' => $skippedLegacy,
                'persisted' => $persist,
            ],
            'success',
            $request
        );

        return [
            'synced' => true,
            'provider_code' => $provider['provider_code'],
            'synced_count' => count($items),
            'persisted_count' => count($syncedIds),
            'skipped_legacy_count' => $skippedLegacy,
            'model_ids' => $syncedIds,
            'models' => $items,
            'latency_ms' => $disc['latency_ms'],
            'message' => sprintf(
                'Synced %d live model(s) from %s (skipped %d legacy/excluded). Prices remain unverified until confirmed.',
                count($items),
                $provider['provider_code'],
                $skippedLegacy
            ),
        ];
    }

    public static function listModels(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $cat = strtolower(trim((string)($filters['category'] ?? '')));
        $providerId = trim((string)($filters['provider_id'] ?? ''));
        $q = trim((string)($filters['q'] ?? ''));

        $sql = 'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.status AS provider_status,
                       p.health_status AS provider_health_status, p.last_health_message AS provider_health_message,
                       c.circuit_state AS provider_circuit_state, c.open_until AS provider_circuit_open_until
                FROM hacos_ai_models m
                INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                WHERE 1=1';
        $params = [];
        if ($cat !== '') {
            $sql .= ' AND m.category = :cat';
            $params['cat'] = $cat;
        }
        if ($providerId !== '') {
            $sql .= ' AND m.provider_id = :pid';
            $params['pid'] = $providerId;
        }
        if ($q !== '') {
            $sql .= ' AND (m.display_name LIKE :q1 OR m.provider_model_id LIKE :q2 OR m.description LIKE :q3 OR p.provider_code LIKE :q4 OR p.display_name LIKE :q5)';
            $like = '%' . $q . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
            $params['q5'] = $like;
        }
        $sql .= ' ORDER BY m.category ASC, m.is_default_for_category DESC, m.display_name ASC';

        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r = self::hydrateModelRow($r);
        }
        unset($r);
        return $rows;
    }

    public static function listModelsPaginated(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $cat = strtolower(trim((string)($filters['category'] ?? '')));
        $providerId = trim((string)($filters['provider_id'] ?? ''));
        $q = trim((string)($filters['q'] ?? ''));
        $page = max(1, (int)($filters['page'] ?? 1));
        $limit = max(1, min(200, (int)($filters['limit'] ?? 50)));
        $offset = ($page - 1) * $limit;

        $where = ' WHERE 1=1';
        $params = [];
        if ($cat !== '') {
            $where .= ' AND m.category = :cat';
            $params['cat'] = $cat;
        }
        if ($providerId !== '') {
            $where .= ' AND m.provider_id = :pid';
            $params['pid'] = $providerId;
        }
        if ($q !== '') {
            $where .= ' AND (m.display_name LIKE :q1 OR m.provider_model_id LIKE :q2 OR m.description LIKE :q3 OR p.provider_code LIKE :q4 OR p.display_name LIKE :q5)';
            $like = '%' . $q . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
            $params['q5'] = $like;
        }

        $countRow = $db->fetchOne(
            'SELECT COUNT(*) AS cnt
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id' . $where,
            $params
        );
        $total = (int)($countRow['cnt'] ?? 0);
        $totalPages = max(1, (int)ceil($total / $limit));
        if ($page > $totalPages) {
            $page = $totalPages;
            $offset = ($page - 1) * $limit;
        }

        $sql = 'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.status AS provider_status,
                       p.health_status AS provider_health_status, p.last_health_message AS provider_health_message,
                       c.circuit_state AS provider_circuit_state, c.open_until AS provider_circuit_open_until
                FROM hacos_ai_models m
                INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id' . $where .
               ' ORDER BY m.category ASC, m.is_default_for_category DESC, m.display_name ASC
                LIMIT ' . (int)$limit . ' OFFSET ' . (int)$offset;

        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r = self::hydrateModelRow($r);
        }
        unset($r);

        return [
            'models' => $rows,
            'total' => $total,
            'page' => $page,
            'limit' => $limit,
            'total_pages' => $totalPages,
        ];
    }

    public static function saveModel(Database $db, array $ctx, array $payload, Request $request, ?string $modelId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.manage', $db, $request);

        $providerId = trim((string)($payload['provider_id'] ?? ''));
        $providerModelId = mb_substr(trim((string)($payload['provider_model_id'] ?? '')), 0, 120);
        $displayName = mb_substr(trim((string)($payload['display_name'] ?? '')), 0, 150);
        $category = strtolower(trim((string)($payload['category'] ?? 'text')));
        $ctxWindow = max(512, min(10000000, (int)($payload['context_window_tokens'] ?? 128000)));
        $maxIn = max(256, min($ctxWindow, (int)($payload['max_input_tokens'] ?? 100000)));
        $maxOut = max(64, min($ctxWindow, (int)($payload['max_output_tokens'] ?? 8192)));
        $toolCalling = !empty($payload['supports_tool_calling']) ? 1 : 0;
        $structOut = !empty($payload['supports_structured_output']) ? 1 : 0;
        $pricingUnit = mb_substr(trim((string)($payload['pricing_unit'] ?? 'per_1m_tokens')), 0, 32);
        $inCost = max(0.0, (float)($payload['input_cost_usd'] ?? 0));
        $outCost = max(0.0, (float)($payload['output_cost_usd'] ?? 0));
        $unitCost = max(0.0, (float)($payload['unit_cost_usd'] ?? 0));
        $rpmLimit = isset($payload['rpm_limit']) && $payload['rpm_limit'] !== '' && $payload['rpm_limit'] !== null ? max(1, (int)$payload['rpm_limit']) : null;
        $tpmLimit = isset($payload['tpm_limit']) && $payload['tpm_limit'] !== '' && $payload['tpm_limit'] !== null ? max(100, (int)$payload['tpm_limit']) : null;
        $dailyReqLimit = isset($payload['daily_request_limit']) && $payload['daily_request_limit'] !== '' && $payload['daily_request_limit'] !== null ? max(1, (int)$payload['daily_request_limit']) : null;
        $monthlyReqLimit = isset($payload['monthly_request_limit']) && $payload['monthly_request_limit'] !== '' && $payload['monthly_request_limit'] !== null ? max($dailyReqLimit ?? 1, (int)$payload['monthly_request_limit']) : null;
        $pricingNotes = mb_substr(trim((string)($payload['pricing_notes'] ?? '')), 0, 255) ?: null;
        $hasPricingVerified = array_key_exists('pricing_verified', $payload);
        $isDefault = !empty($payload['is_default_for_category']) ? 1 : 0;
        $avail = strtolower(trim((string)($payload['availability_status'] ?? 'available')));
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));

        // Never invent capabilities or modalities if omitted
        $caps = is_array($payload['capabilities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($c) => strtolower(trim((string)$c)), $payload['capabilities']))))
            : [];
        $inModalities = is_array($payload['input_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $payload['input_modalities']))))
            : [];
        $outModalities = is_array($payload['output_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $payload['output_modalities']))))
            : [];

        if ($providerId === '' || $providerModelId === '' || $displayName === '') {
            Response::error('provider_id, provider_model_id, and display_name are required.', 422);
        }
        if (!in_array($category, ['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal'], true)) {
            Response::error('Invalid model category.', 422);
        }
        if (!in_array($avail, ['available', 'degraded', 'unavailable', 'deprecated'], true)) {
            Response::error('Invalid availability_status.', 422);
        }
        if (!in_array($status, ['active', 'paused', 'disabled'], true)) {
            Response::error('Invalid model status.', 422);
        }

        $prov = $db->fetchOne('SELECT id FROM hacos_ai_providers WHERE id = :pid LIMIT 1', ['pid' => $providerId]);
        if (!$prov) {
            Response::notFound('Selected AI Provider does not exist.');
        }

        $existing = null;
        if ($modelId !== null && $modelId !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
            if (!$existing) {
                Response::notFound('AI Model not found.');
            }
        }
        $targetId = $existing ? (string)$existing['id'] : ('mdl_' . substr(bin2hex(random_bytes(8)), 0, 16));

        $dup = $db->fetchOne(
            'SELECT id FROM hacos_ai_models WHERE provider_id = :pid AND provider_model_id = :pmid AND id != :id LIMIT 1',
            ['pid' => $providerId, 'pmid' => $providerModelId, 'id' => $targetId]
        );
        if ($dup) {
            Response::error("Model '{$providerModelId}' is already registered under this provider.", 409);
        }

        if ($isDefault === 1) {
            $db->execute(
                'UPDATE hacos_ai_models SET is_default_for_category = 0 WHERE category = :cat AND id != :id',
                ['cat' => $category, 'id' => $targetId]
            );
        }

        $pricingVerified = $hasPricingVerified
            ? (!empty($payload['pricing_verified']) ? 1 : 0)
            : ($existing ? (int)($existing['pricing_verified'] ?? 0) : 0);

        if ($existing) {
            $db->execute(
                'UPDATE hacos_ai_models
                 SET provider_id = :pid, provider_model_id = :pmid, display_name = :dn, category = :cat,
                     capabilities_json = :caps, input_modalities_json = :imod, output_modalities_json = :omod,
                     context_window_tokens = :cw, max_input_tokens = :mi,
                     max_output_tokens = :mo, supports_tool_calling = :tc, supports_structured_output = :so,
                     pricing_unit = :pu, input_cost_usd = :ic, output_cost_usd = :oc, unit_cost_usd = :uc,
                     rpm_limit = :rpm, tpm_limit = :tpm, daily_request_limit = :drl, monthly_request_limit = :mrl,
                     pricing_notes = :pn, pricing_verified = :pv, is_default_for_category = :def, availability_status = :av, status = :st
                 WHERE id = :id',
                [
                    'pid' => $providerId, 'pmid' => $providerModelId, 'dn' => $displayName, 'cat' => $category,
                    'caps' => json_encode($caps), 'imod' => json_encode($inModalities), 'omod' => json_encode($outModalities),
                    'cw' => $ctxWindow, 'mi' => $maxIn, 'mo' => $maxOut,
                    'tc' => $toolCalling, 'so' => $structOut, 'pu' => $pricingUnit,
                    'ic' => $inCost, 'oc' => $outCost, 'uc' => $unitCost,
                    'rpm' => $rpmLimit, 'tpm' => $tpmLimit, 'drl' => $dailyReqLimit, 'mrl' => $monthlyReqLimit,
                    'pn' => $pricingNotes, 'pv' => $pricingVerified, 'def' => $isDefault, 'av' => $avail, 'st' => $status, 'id' => $targetId,
                ]
            );
            $act = 'HACOS_AI_MODEL_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_ai_models
                 (id, provider_id, provider_model_id, display_name, category, capabilities_json, input_modalities_json, output_modalities_json,
                  context_window_tokens, max_input_tokens, max_output_tokens, supports_tool_calling, supports_structured_output,
                  pricing_unit, input_cost_usd, output_cost_usd, unit_cost_usd,
                  rpm_limit, tpm_limit, daily_request_limit, monthly_request_limit, pricing_notes, pricing_verified,
                  is_default_for_category, availability_status, health_status, status, created_by_user_id)
                 VALUES
                 (:id, :pid, :pmid, :dn, :cat, :caps, :imod, :omod,
                  :cw, :mi, :mo, :tc, :so,
                  :pu, :ic, :oc, :uc,
                  :rpm, :tpm, :drl, :mrl, :pn, :pv,
                  :def, :av, "unknown", :st, :cby)',
                [
                    'id' => $targetId, 'pid' => $providerId, 'pmid' => $providerModelId, 'dn' => $displayName, 'cat' => $category,
                    'caps' => json_encode($caps), 'imod' => json_encode($inModalities), 'omod' => json_encode($outModalities),
                    'cw' => $ctxWindow, 'mi' => $maxIn, 'mo' => $maxOut,
                    'tc' => $toolCalling, 'so' => $structOut, 'pu' => $pricingUnit,
                    'ic' => $inCost, 'oc' => $outCost, 'uc' => $unitCost,
                    'rpm' => $rpmLimit, 'tpm' => $tpmLimit, 'drl' => $dailyReqLimit, 'mrl' => $monthlyReqLimit,
                    'pn' => $pricingNotes, 'pv' => $pricingVerified, 'def' => $isDefault, 'av' => $avail, 'st' => $status, 'cby' => $ctx['user_id'],
                ]
            );
            $act = 'HACOS_AI_MODEL_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'ai_model',
            $targetId,
            ['provider_model_id' => $providerModelId, 'category' => $category, 'status' => $status, 'availability_status' => $avail],
            'success',
            $request
        );

        $saved = $db->fetchOne(
            'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.status AS provider_status
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
             WHERE m.id = :id LIMIT 1',
            ['id' => $targetId]
        );
        return $saved ? self::hydrateModelRow($saved) : [];
    }

    public static function getModelDetail(Database $db, array $ctx, string $modelId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $row = $db->fetchOne(
            'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.vendor_type, p.status AS provider_status,
                    p.health_status AS provider_health_status, p.last_health_message AS provider_health_message,
                    c.circuit_state AS provider_circuit_state, c.open_until AS provider_circuit_open_until
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
             LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
             WHERE m.id = :id LIMIT 1',
            ['id' => $modelId]
        );
        if (!$row) {
            Response::notFound('AI Model not found.');
        }

        $snapshots = [];
        try {
            $snapshots = $db->fetchAll(
                'SELECT s.*, u.full_name AS created_by_name
                 FROM hacos_provider_cost_snapshots s
                 LEFT JOIN users u ON u.id = s.created_by_user_id
                 WHERE s.model_id = :mid
                 ORDER BY s.version_number DESC, s.created_at DESC
                 LIMIT 50',
                ['mid' => $modelId]
            );
            foreach ($snapshots as &$sn) {
                $sn['version_number'] = (int)$sn['version_number'];
                $sn['input_cost_usd'] = (float)$sn['input_cost_usd'];
                $sn['output_cost_usd'] = (float)$sn['output_cost_usd'];
                $sn['unit_cost_usd'] = (float)$sn['unit_cost_usd'];
                $sn['pricing_verified'] = (bool)$sn['pricing_verified'];
                $sn['schema_pricing_rules'] = json_decode((string)($sn['schema_pricing_rules_json'] ?? 'null'), true);
                unset($sn['schema_pricing_rules_json']);
            }
            unset($sn);
        } catch (Throwable) {
        }

        $assignments = [];
        try {
            $assignments = $db->fetchAll(
                'SELECT a.id, a.assignment_code, a.assignment_scope, a.department_code, a.role_slug,
                        a.user_id, a.ai_employee_id, a.task_category, a.workflow_step, a.workflow_stage, a.status,
                        u.full_name AS user_name, ae.display_name AS ai_employee_name
                 FROM hacos_staff_model_assignments a
                 LEFT JOIN users u ON u.id = a.user_id
                 LEFT JOIN hacos_ai_employees ae ON ae.id = a.ai_employee_id
                 WHERE a.primary_model_id = :mid
                 ORDER BY a.updated_at DESC
                 LIMIT 50',
                ['mid' => $modelId]
            );
        } catch (Throwable) {
        }

        return [
            'model' => self::hydrateModelRow($row),
            'cost_snapshots' => $snapshots,
            'staff_assignments' => $assignments,
        ];
    }

    public static function verifyModelCapabilities(Database $db, array $ctx, string $modelId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.manage', $db, $request);

        $existing = $db->fetchOne('SELECT * FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
        if (!$existing) {
            Response::notFound('AI Model not found.');
        }

        $caps = is_array($payload['capabilities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($c) => strtolower(trim((string)$c)), $payload['capabilities']))))
            : (json_decode((string)($existing['capabilities_json'] ?? '[]'), true) ?: []);
        $inMods = is_array($payload['input_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $payload['input_modalities']))))
            : (json_decode((string)($existing['input_modalities_json'] ?? '[]'), true) ?: []);
        $outMods = is_array($payload['output_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $payload['output_modalities']))))
            : (json_decode((string)($existing['output_modalities_json'] ?? '[]'), true) ?: []);
        $supportedParams = is_array($payload['supported_parameters'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($p) => trim((string)$p), $payload['supported_parameters']))))
            : (json_decode((string)($existing['supported_parameters_json'] ?? '[]'), true) ?: []);
        $modelSchema = is_array($payload['model_schema'] ?? null)
            ? $payload['model_schema']
            : json_decode((string)($existing['model_schema_json'] ?? 'null'), true);

        $supportsTools = array_key_exists('supports_tool_calling', $payload)
            ? (!empty($payload['supports_tool_calling']) ? 1 : 0)
            : (int)($existing['supports_tool_calling'] ?? 0);
        $supportsStruct = array_key_exists('supports_structured_output', $payload)
            ? (!empty($payload['supports_structured_output']) ? 1 : 0)
            : (int)($existing['supports_structured_output'] ?? 0);
        $verified = array_key_exists('capabilities_verified', $payload) ? (!empty($payload['capabilities_verified']) ? 1 : 0) : 1;
        $capSource = mb_substr(trim((string)($payload['capability_source'] ?? 'provider_schema_verified')), 0, 64) ?: 'provider_schema_verified';

        $db->execute(
            'UPDATE hacos_ai_models
             SET capabilities_json = :caps,
                 input_modalities_json = :imod,
                 output_modalities_json = :omod,
                 supported_parameters_json = :sp,
                 model_schema_json = :ms,
                 supports_tool_calling = :tc,
                 supports_structured_output = :so,
                 capabilities_verified = :cv,
                 capabilities_verified_at = ' . ($verified ? 'NOW()' : 'NULL') . ',
                 capabilities_verified_by = :cvby,
                 capability_source = :csrc
             WHERE id = :id',
            [
                'caps' => json_encode($caps),
                'imod' => json_encode($inMods),
                'omod' => json_encode($outMods),
                'sp' => json_encode($supportedParams),
                'ms' => $modelSchema !== null ? json_encode($modelSchema, JSON_UNESCAPED_SLASHES) : null,
                'tc' => $supportsTools,
                'so' => $supportsStruct,
                'cv' => $verified,
                'cvby' => $verified ? $ctx['user_id'] : null,
                'csrc' => $capSource,
                'id' => $modelId,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_AI_MODEL_CAPABILITIES_VERIFIED',
            'ai_model',
            $modelId,
            [
                'provider_model_id' => $existing['provider_model_id'],
                'capabilities_verified' => (bool)$verified,
                'capability_source' => $capSource,
                'capabilities' => $caps,
            ],
            'success',
            $request
        );

        $updated = $db->fetchOne(
            'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.status AS provider_status
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
             WHERE m.id = :id LIMIT 1',
            ['id' => $modelId]
        );
        return $updated ? self::hydrateModelRow($updated) : [];
    }

    public static function testModelHealth(Database $db, array $ctx, string $modelId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.manage', $db, $request);

        $row = $db->fetchOne(
            'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.vendor_type, p.base_url,
                    p.auth_mode, p.auth_header_name, p.api_key_encrypted, p.timeout_sec, p.status AS provider_status
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
             WHERE m.id = :id LIMIT 1',
            ['id' => $modelId]
        );
        if (!$row) {
            Response::notFound('AI Model not found.');
        }

        self::assertSafeProviderUrl((string)$row['base_url']);

        $decrypted = AiProviderGateway::resolveProviderSecret($row);
        $adapter = AiAdapterRegistry::resolve((string)($row['vendor_type'] ?? 'custom_http'));
        $probe = $adapter->healthCheck($row, $decrypted);
        $health = (string)($probe['health_status'] ?? 'unhealthy');
        if (!in_array($health, ['healthy', 'degraded', 'unhealthy'], true)) {
            $health = 'unhealthy';
        }
        $msg = (string)($probe['message'] ?? 'Model health check completed.');
        $latencyMs = max(0, (int)($probe['latency_ms'] ?? 0));

        if (($row['availability_status'] ?? '') === 'unavailable' || ($row['status'] ?? '') !== 'active' || ($row['provider_status'] ?? '') !== 'active') {
            $health = 'unhealthy';
            $msg = 'Model or provider is disabled/unavailable in catalogue.';
        }

        $prevLatency = (int)($row['avg_latency_ms'] ?? 0);
        $newAvgLatency = $latencyMs > 0 ? ($prevLatency > 0 ? (int)round(($prevLatency + $latencyMs) / 2) : $latencyMs) : $prevLatency;
        $consec = $health === 'healthy' ? 0 : ((int)($row['consecutive_failures'] ?? 0) + 1);

        $db->execute(
            'UPDATE hacos_ai_models
             SET health_status = :hs, last_health_check_at = NOW(), last_health_message = :hm,
                 consecutive_failures = :cf, avg_latency_ms = :lat
             WHERE id = :id',
            [
                'hs' => $health,
                'hm' => mb_substr($msg, 0, 250),
                'cf' => $consec,
                'lat' => $newAvgLatency,
                'id' => $modelId,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_AI_MODEL_HEALTH_TESTED',
            'ai_model',
            $modelId,
            ['provider_model_id' => $row['provider_model_id'], 'health_status' => $health, 'latency_ms' => $latencyMs],
            $health === 'unhealthy' ? 'failed' : 'success',
            $request
        );

        $updated = $db->fetchOne(
            'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.status AS provider_status
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
             WHERE m.id = :id LIMIT 1',
            ['id' => $modelId]
        );

        return [
            'model' => $updated ? self::hydrateModelRow($updated) : [],
            'health_status' => $health,
            'message' => $msg,
            'latency_ms' => $latencyMs,
        ];
    }

    public static function listRoutingRules(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $sql = 'SELECT r.*,
                       pm.display_name AS primary_model_name, pm.provider_model_id AS primary_provider_model_id,
                       ae.display_name AS ai_employee_name, ae.employee_code AS ai_employee_code
                FROM hacos_ai_routing_rules r
                LEFT JOIN hacos_ai_models pm ON pm.id = r.primary_model_id
                LEFT JOIN hacos_ai_employees ae ON ae.id = r.ai_employee_id
                WHERE 1=1';
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'rrdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $sql .= ' AND r.department_code IN ("*", ' . implode(', ', $ph) . ')';
        }
        $sql .= ' ORDER BY r.priority ASC, r.created_at ASC';
        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r = self::hydrateRoutingRuleRow($r);
        }
        unset($r);
        return $rows;
    }

    public static function saveRoutingRule(Database $db, array $ctx, array $payload, Request $request, ?string $ruleId = null): array
    {
        HacosFoundationService::ensureInitialized($db);

        $name = mb_substr(trim((string)($payload['name'] ?? '')), 0, 150);
        $ruleCode = strtoupper(preg_replace('/[^A-Z0-9_-]/', '', strtoupper(trim((string)($payload['rule_code'] ?? '')))) ?: '');
        $priority = max(1, min(10000, (int)($payload['priority'] ?? 100)));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? '*'))) ?: '*';
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '*'))) ?: '*';
        $aiEmpId = trim((string)($payload['ai_employee_id'] ?? '')) ?: null;
        $taskType = strtolower(trim((string)($payload['task_type'] ?? '*'))) ?: '*';
        $taskCat = strtolower(trim((string)($payload['task_category'] ?? 'text'))) ?: 'text';
        $strategy = strtolower(trim((string)($payload['routing_strategy'] ?? 'priority_order')));
        $primaryModelId = trim((string)($payload['primary_model_id'] ?? '')) ?: null;
        $fallbackIds = is_array($payload['fallback_model_ids'] ?? null)
            ? array_values(array_unique(array_filter(array_map('strval', $payload['fallback_model_ids']), fn($x) => $x !== '' && $x !== $primaryModelId)))
            : [];
        $reqCaps = is_array($payload['required_capabilities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($c) => strtolower(trim((string)$c)), $payload['required_capabilities']))))
            : [];
        $reqInMods = is_array($payload['required_input_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $payload['required_input_modalities']))))
            : [];
        $reqOutMods = is_array($payload['required_output_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $payload['required_output_modalities']))))
            : [];
        $reqTools = !empty($payload['require_tool_calling']) ? 1 : 0;
        $reqStruct = !empty($payload['require_structured_output']) ? 1 : 0;
        $maxTokens = max(128, min(1000000, (int)($payload['max_tokens_cap'] ?? 8192)));
        $tempCap = max(0.0, min(2.0, (float)($payload['temperature_cap'] ?? 0.7)));
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));

        if ($name === '') {
            Response::error('Routing rule name is required.', 422);
        }
        if (!in_array($taskCat, ['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal', '*'], true)) {
            Response::error('Invalid task_category for routing rule.', 422);
        }
        if (!in_array($strategy, ['priority_order', 'lowest_cost', 'lowest_latency', 'capability_match'], true)) {
            Response::error('Invalid routing_strategy.', 422);
        }
        if (!in_array($status, ['active', 'paused', 'disabled'], true)) {
            Response::error('Invalid routing rule status.', 422);
        }

        $deptScope = $deptCode !== '*' ? $deptCode : null;
        HacosPermissionService::requirePermission($ctx, 'hacos.models.manage', $db, $request, $deptScope);

        if ($deptCode !== '*' && !$db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $deptCode])) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }
        if ($aiEmpId !== null && !$db->fetchOne('SELECT id FROM hacos_ai_employees WHERE id = :id LIMIT 1', ['id' => $aiEmpId])) {
            Response::notFound('Selected AI employee does not exist.');
        }
        if ($primaryModelId !== null && !$db->fetchOne('SELECT id FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $primaryModelId])) {
            Response::error('primary_model_id does not exist.', 422);
        }

        $existing = null;
        if ($ruleId !== null && $ruleId !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_ai_routing_rules WHERE id = :id LIMIT 1', ['id' => $ruleId]);
            if (!$existing) {
                Response::notFound('Routing rule not found.');
            }
        }
        $targetId = $existing ? (string)$existing['id'] : ('rrl_' . substr(bin2hex(random_bytes(8)), 0, 14));
        if ($ruleCode === '') {
            $ruleCode = $existing ? (string)$existing['rule_code'] : ('RTE-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6)));
        }

        $dup = $db->fetchOne('SELECT id FROM hacos_ai_routing_rules WHERE rule_code = :rc AND id != :id LIMIT 1', ['rc' => $ruleCode, 'id' => $targetId]);
        if ($dup) {
            Response::error("Rule code '{$ruleCode}' already exists.", 409);
        }

        $params = [
            'rc' => $ruleCode,
            'nm' => $name,
            'pr' => $priority,
            'cc' => substr($countryCode, 0, 2),
            'dc' => substr($deptCode, 0, 24),
            'eid' => $aiEmpId,
            'tt' => substr($taskType, 0, 64),
            'tc' => substr($taskCat, 0, 32),
            'rs' => $strategy,
            'pm' => $primaryModelId,
            'fm' => json_encode($fallbackIds),
            'caps' => json_encode($reqCaps),
            'imod' => json_encode($reqInMods),
            'omod' => json_encode($reqOutMods),
            'rtc' => $reqTools,
            'rso' => $reqStruct,
            'mt' => $maxTokens,
            'temp' => $tempCap,
            'st' => $status,
        ];

        if ($existing) {
            $db->execute(
                'UPDATE hacos_ai_routing_rules
                 SET rule_code = :rc, name = :nm, priority = :pr, country_code = :cc, department_code = :dc,
                     ai_employee_id = :eid, task_type = :tt, task_category = :tc, routing_strategy = :rs,
                     primary_model_id = :pm, fallback_model_ids_json = :fm, required_capabilities_json = :caps,
                     required_input_modalities_json = :imod, required_output_modalities_json = :omod,
                     require_tool_calling = :rtc, require_structured_output = :rso,
                     max_tokens_cap = :mt, temperature_cap = :temp, status = :st
                 WHERE id = :id',
                array_merge($params, ['id' => $targetId])
            );
            $act = 'HACOS_ROUTING_RULE_UPDATED';
        } else {
            $db->execute(
                'INSERT INTO hacos_ai_routing_rules
                 (id, rule_code, name, priority, tenant_id, country_code, department_code, ai_employee_id,
                  task_type, task_category, routing_strategy, primary_model_id, fallback_model_ids_json,
                  required_capabilities_json, required_input_modalities_json, required_output_modalities_json,
                  require_tool_calling, require_structured_output, max_tokens_cap, temperature_cap, status, created_by_user_id)
                 VALUES
                 (:id, :rc, :nm, :pr, "hambak_ng", :cc, :dc, :eid,
                  :tt, :tc, :rs, :pm, :fm, :caps, :imod, :omod,
                  :rtc, :rso, :mt, :temp, :st, :cby)',
                array_merge($params, ['id' => $targetId, 'cby' => $ctx['user_id']])
            );
            $act = 'HACOS_ROUTING_RULE_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'ai_routing_rule',
            $targetId,
            ['rule_code' => $ruleCode, 'department_code' => $deptCode, 'task_type' => $taskType, 'strategy' => $strategy],
            'success',
            $request
        );

        $saved = $db->fetchOne(
            'SELECT r.*, pm.display_name AS primary_model_name, pm.provider_model_id AS primary_provider_model_id,
                    ae.display_name AS ai_employee_name, ae.employee_code AS ai_employee_code
             FROM hacos_ai_routing_rules r
             LEFT JOIN hacos_ai_models pm ON pm.id = r.primary_model_id
             LEFT JOIN hacos_ai_employees ae ON ae.id = r.ai_employee_id
             WHERE r.id = :id LIMIT 1',
            ['id' => $targetId]
        );
        return $saved ? self::hydrateRoutingRuleRow($saved) : [];
    }

    public static function deleteRoutingRule(Database $db, array $ctx, string $ruleId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $rule = $db->fetchOne('SELECT * FROM hacos_ai_routing_rules WHERE id = :id LIMIT 1', ['id' => $ruleId]);
        if (!$rule) {
            Response::notFound('Routing rule not found.');
        }
        $deptScope = ((string)$rule['department_code'] !== '*') ? (string)$rule['department_code'] : null;
        HacosPermissionService::requirePermission($ctx, 'hacos.models.manage', $db, $request, $deptScope);

        $db->execute('DELETE FROM hacos_ai_routing_rules WHERE id = :id', ['id' => $ruleId]);

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_ROUTING_RULE_DELETED',
            'ai_routing_rule',
            $ruleId,
            ['rule_code' => $rule['rule_code'], 'name' => $rule['name']],
            'success',
            $request
        );
        return ['deleted' => true, 'id' => $ruleId];
    }

    public static function simulateRouting(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $aiEmpId = trim((string)($payload['ai_employee_id'] ?? ''));
        $aiEmp = null;
        if ($aiEmpId !== '') {
            $aiEmp = $db->fetchOne('SELECT * FROM hacos_ai_employees WHERE id = :id LIMIT 1', ['id' => $aiEmpId]) ?: null;
        }
        return AiProviderGateway::inspectRoutingPlan($db, $aiEmp, $payload);
    }

    public static function listDepartmentPolicies(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $db, $request);

        $sql = 'SELECT dmp.*, d.name AS department_name,
                       pm.display_name AS primary_model_name, pm.provider_model_id AS primary_provider_model_id,
                       fm.display_name AS fallback_model_name, fm.provider_model_id AS fallback_provider_model_id
                FROM hacos_department_model_policies dmp
                LEFT JOIN hacos_departments d ON d.dept_code = dmp.department_code
                LEFT JOIN hacos_ai_models pm ON pm.id = dmp.primary_model_id
                LEFT JOIN hacos_ai_models fm ON fm.id = dmp.fallback_model_id
                WHERE 1=1';
        $params = [];

        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'mdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $sql .= ' AND dmp.department_code IN (' . implode(', ', $ph) . ')';
        }
        $sql .= ' ORDER BY dmp.department_code ASC, dmp.task_category ASC';
        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['allowed_model_ids'] = json_decode((string)($r['allowed_model_ids_json'] ?? '[]'), true) ?: [];
            $r['require_human_review'] = (bool)$r['require_human_review'];
            $r['temperature_cap'] = (float)$r['temperature_cap'];
            unset($r['allowed_model_ids_json']);
        }
        unset($r);
        return $rows;
    }

    public static function saveDepartmentPolicy(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);

        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        $taskCat = strtolower(trim((string)($payload['task_category'] ?? 'text'))) ?: 'text';
        $primaryId = trim((string)($payload['primary_model_id'] ?? '')) ?: null;
        $fallbackId = trim((string)($payload['fallback_model_id'] ?? '')) ?: null;
        $maxTokens = max(128, min(1000000, (int)($payload['max_tokens_cap'] ?? 4096)));
        $tempCap = max(0.0, min(2.0, (float)($payload['temperature_cap'] ?? 0.7)));
        $review = !empty($payload['require_human_review']) ? 1 : 0;
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));
        $allowedModels = is_array($payload['allowed_model_ids'] ?? null)
            ? array_values(array_unique(array_map('strval', $payload['allowed_model_ids'])))
            : [];

        if ($deptCode === '') {
            Response::error('department_code is required.', 422);
        }
        HacosPermissionService::requirePermission($ctx, 'hacos.models.manage', $db, $request, $deptCode, $countryCode);

        $dept = $db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $deptCode]);
        if (!$dept) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }
        if ($primaryId !== null && !$db->fetchOne('SELECT id FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $primaryId])) {
            Response::error('primary_model_id does not exist.', 422);
        }
        if ($fallbackId !== null && !$db->fetchOne('SELECT id FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $fallbackId])) {
            Response::error('fallback_model_id does not exist.', 422);
        }
        if ($primaryId !== null && $fallbackId !== null && $primaryId === $fallbackId) {
            Response::error('Fallback model should differ from primary model.', 422);
        }

        $id = 'dmp_' . substr(bin2hex(random_bytes(8)), 0, 16);
        $allowedJson = json_encode($allowedModels);
        $db->execute(
            'INSERT INTO hacos_department_model_policies
             (id, tenant_id, country_code, department_code, task_category, primary_model_id, fallback_model_id, max_tokens_cap, temperature_cap, require_human_review, allowed_model_ids_json, status, updated_by_user_id)
             VALUES (:id, "hambak_ng", :cc, :dc, :tc, :pm, :fm, :mt, :temp, :rev, :am, :st, :uby)
             ON DUPLICATE KEY UPDATE
               primary_model_id = :pm2, fallback_model_id = :fm2, max_tokens_cap = :mt2,
               temperature_cap = :temp2, require_human_review = :rev2, allowed_model_ids_json = :am2,
               status = :st2, updated_by_user_id = :uby2',
            [
                'id' => $id, 'cc' => $countryCode, 'dc' => $deptCode, 'tc' => $taskCat,
                'pm' => $primaryId, 'fm' => $fallbackId, 'mt' => $maxTokens, 'temp' => $tempCap,
                'rev' => $review, 'am' => $allowedJson, 'st' => $status, 'uby' => $ctx['user_id'],
                'pm2' => $primaryId, 'fm2' => $fallbackId, 'mt2' => $maxTokens, 'temp2' => $tempCap,
                'rev2' => $review, 'am2' => $allowedJson, 'st2' => $status, 'uby2' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEPT_MODEL_POLICY_SAVED',
            'department_model_policy',
            $deptCode . ':' . $taskCat,
            ['primary_model_id' => $primaryId, 'fallback_model_id' => $fallbackId, 'max_tokens_cap' => $maxTokens],
            'success',
            $request,
            (string)$dept['id']
        );

        return $db->fetchOne(
            'SELECT * FROM hacos_department_model_policies WHERE tenant_id = "hambak_ng" AND country_code = :cc AND department_code = :dc AND task_category = :tc LIMIT 1',
            ['cc' => $countryCode, 'dc' => $deptCode, 'tc' => $taskCat]
        ) ?: [];
    }

    public static function hydrateModelRow(array $r): array
    {
        $r['capabilities'] = json_decode((string)($r['capabilities_json'] ?? '[]'), true) ?: [];
        $r['input_modalities'] = json_decode((string)($r['input_modalities_json'] ?? '[]'), true) ?: [];
        $r['output_modalities'] = json_decode((string)($r['output_modalities_json'] ?? '[]'), true) ?: [];
        $r['model_schema'] = json_decode((string)($r['model_schema_json'] ?? 'null'), true);
        $r['supported_parameters'] = json_decode((string)($r['supported_parameters_json'] ?? '[]'), true) ?: [];
        $r['schema_pricing_rules'] = json_decode((string)($r['schema_pricing_rules_json'] ?? 'null'), true);
        $r['supports_tool_calling'] = (bool)($r['supports_tool_calling'] ?? false);
        $r['supports_structured_output'] = (bool)($r['supports_structured_output'] ?? false);
        $r['is_default_for_category'] = (bool)($r['is_default_for_category'] ?? false);
        $r['input_cost_usd'] = (float)($r['input_cost_usd'] ?? 0);
        $r['output_cost_usd'] = (float)($r['output_cost_usd'] ?? 0);
        $r['unit_cost_usd'] = (float)($r['unit_cost_usd'] ?? 0);
        $r['pricing_verified'] = (bool)($r['pricing_verified'] ?? false);
        $r['capabilities_verified'] = (bool)($r['capabilities_verified'] ?? false);
        $r['capabilities_verified_at'] = $r['capabilities_verified_at'] ?? null;
        $r['capabilities_verified_by'] = $r['capabilities_verified_by'] ?? null;
        $r['capability_source'] = $r['capability_source'] ?? null;
        $r['discovery_metadata'] = json_decode((string)($r['discovery_metadata_json'] ?? 'null'), true);
        $r['pricing_version'] = (int)($r['pricing_version'] ?? 1);
        $r['cost_currency'] = (string)($r['cost_currency'] ?? 'USD');
        $r['pricing_basis'] = (string)($r['pricing_basis'] ?? ($r['pricing_unit'] ?? 'per_1m_tokens'));
        $r['pricing_source'] = (string)($r['pricing_source'] ?? 'manual_verified');
        $r['rpm_limit'] = isset($r['rpm_limit']) && $r['rpm_limit'] !== null ? (int)$r['rpm_limit'] : null;
        $r['tpm_limit'] = isset($r['tpm_limit']) && $r['tpm_limit'] !== null ? (int)$r['tpm_limit'] : null;
        $r['daily_request_limit'] = isset($r['daily_request_limit']) && $r['daily_request_limit'] !== null ? (int)$r['daily_request_limit'] : null;
        $r['monthly_request_limit'] = isset($r['monthly_request_limit']) && $r['monthly_request_limit'] !== null ? (int)$r['monthly_request_limit'] : null;
        $r['health_status'] = (string)($r['health_status'] ?? 'unknown');
        $r['consecutive_failures'] = (int)($r['consecutive_failures'] ?? 0);
        $r['avg_latency_ms'] = (int)($r['avg_latency_ms'] ?? 0);
        $r['total_requests'] = (int)($r['total_requests'] ?? 0);
        $r['total_failures'] = (int)($r['total_failures'] ?? 0);

        // Derive honest effective health/availability inheriting parent provider status & circuit breaker state
        $provStatus = strtolower((string)($r['provider_status'] ?? 'active'));
        $provHealth = strtolower((string)($r['provider_health_status'] ?? 'unknown'));
        $circuitState = strtolower((string)($r['provider_circuit_state'] ?? 'closed'));
        $modelAvail = strtolower((string)($r['availability_status'] ?? 'available'));
        $modelStatus = strtolower((string)($r['status'] ?? 'active'));

        $effectiveReason = null;
        if ($provStatus !== 'active') {
            $effectiveHealth = 'unhealthy';
            $effectiveAvail = 'unavailable';
            $effectiveReason = 'parent_provider_' . $provStatus;
        } elseif ($circuitState === 'open') {
            $effectiveHealth = 'unhealthy';
            $effectiveAvail = 'unavailable';
            $effectiveReason = 'parent_provider_circuit_open';
        } elseif ($provHealth === 'unhealthy') {
            $effectiveHealth = 'unhealthy';
            $effectiveAvail = 'unavailable';
            $effectiveReason = 'parent_provider_unhealthy';
        } elseif ($provHealth === 'degraded') {
            $effectiveHealth = $r['health_status'] === 'unhealthy' ? 'unhealthy' : 'degraded';
            $effectiveAvail = $modelAvail === 'unavailable' ? 'unavailable' : 'degraded';
            $effectiveReason = 'parent_provider_degraded';
        } elseif ($modelStatus !== 'active') {
            $effectiveHealth = 'unhealthy';
            $effectiveAvail = 'unavailable';
            $effectiveReason = 'model_' . $modelStatus;
        } else {
            $effectiveHealth = $r['health_status'];
            $effectiveAvail = $modelAvail;
        }

        $r['effective_health_status'] = $effectiveHealth;
        $r['effective_availability_status'] = $effectiveAvail;
        $r['effective_health_reason'] = $effectiveReason;
        $r['blocked_by_provider'] = in_array($effectiveReason, [
            'parent_provider_paused',
            'parent_provider_disabled',
            'parent_provider_circuit_open',
            'parent_provider_unhealthy',
            'parent_provider_degraded',
        ], true);

        unset(
            $r['capabilities_json'],
            $r['input_modalities_json'],
            $r['output_modalities_json'],
            $r['model_schema_json'],
            $r['supported_parameters_json'],
            $r['schema_pricing_rules_json'],
            $r['discovery_metadata_json']
        );
        return $r;
    }

    private static function hydrateRoutingRuleRow(array $r): array
    {
        $r['priority'] = (int)($r['priority'] ?? 100);
        $r['fallback_model_ids'] = json_decode((string)($r['fallback_model_ids_json'] ?? '[]'), true) ?: [];
        $r['required_capabilities'] = json_decode((string)($r['required_capabilities_json'] ?? '[]'), true) ?: [];
        $r['required_input_modalities'] = json_decode((string)($r['required_input_modalities_json'] ?? '[]'), true) ?: [];
        $r['required_output_modalities'] = json_decode((string)($r['required_output_modalities_json'] ?? '[]'), true) ?: [];
        $r['require_tool_calling'] = (bool)($r['require_tool_calling'] ?? false);
        $r['require_structured_output'] = (bool)($r['require_structured_output'] ?? false);
        $r['max_tokens_cap'] = (int)($r['max_tokens_cap'] ?? 8192);
        $r['temperature_cap'] = (float)($r['temperature_cap'] ?? 0.7);
        unset(
            $r['fallback_model_ids_json'],
            $r['required_capabilities_json'],
            $r['required_input_modalities_json'],
            $r['required_output_modalities_json']
        );
        return $r;
    }

    public static function getSafeProvider(Database $db, string $providerId): array
    {
        $row = $db->fetchOne(
            'SELECT id, provider_code, display_name, vendor_type, base_url, auth_mode, auth_header_name,
                    key_version, key_fingerprint, secret_masked, modalities_json, rpm_limit, tpm_limit,
                    timeout_sec, data_retention_policy, health_status, last_health_check_at,
                    last_health_message, status, created_at, updated_at,
                    (api_key_encrypted IS NOT NULL AND api_key_encrypted != "") AS has_api_key
             FROM hacos_ai_providers WHERE id = :id LIMIT 1',
            ['id' => $providerId]
        );
        if (!$row) {
            return [];
        }
        $row['modalities'] = json_decode((string)($row['modalities_json'] ?? '[]'), true) ?: ['text'];
        $row['has_api_key'] = (bool)($row['has_api_key'] ?? false);
        unset($row['modalities_json']);
        return $row;
    }

    /**
     * Validate provider URL against SSRF vectors (requires https://, rejects userinfo, non-443 ports,
     * bracketed/mapped IPv6 private/loopback ranges, internal hostnames, and optionally DNS-resolved private IPs).
     *
     * @throws \InvalidArgumentException
     */
    public static function validateSafeProviderUrl(string $url, bool $resolveDns = false): void
    {
        $parts = parse_url(trim($url));
        if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
            throw new \InvalidArgumentException('Provider base_url must be a valid URL.');
        }
        if (strtolower((string)$parts['scheme']) !== 'https') {
            throw new \InvalidArgumentException('Security policy requires HTTPS URLs for external AI providers.');
        }
        if (isset($parts['user']) || isset($parts['pass'])) {
            throw new \InvalidArgumentException('URL userinfo credentials are not allowed in provider endpoints.');
        }
        if (isset($parts['port']) && (int)$parts['port'] !== 443) {
            throw new \InvalidArgumentException('Only standard HTTPS port 443 is permitted for external AI provider endpoints.');
        }

        $rawHost = strtolower(trim((string)$parts['host']));
        $host = trim($rawHost, '[]');
        if (str_contains($host, '%')) {
            // Reject IPv6 zone indices like fe80::1%eth0
            throw new \InvalidArgumentException('Blocked SSRF host in provider base_url.');
        }

        $blockedExact = ['localhost', '127.0.0.1', '::1', '::', '0.0.0.0', 'metadata.google.internal', '169.254.169.254', 'metadata'];
        if (
            in_array($host, $blockedExact, true)
            || str_ends_with($host, '.localhost')
            || str_ends_with($host, '.local')
            || str_ends_with($host, '.internal')
        ) {
            throw new \InvalidArgumentException('Blocked SSRF host in provider base_url.');
        }

        self::assertPublicIpOrDomain($host);

        if ($resolveDns && !filter_var($host, FILTER_VALIDATE_IP)) {
            $ips = [];
            if (function_exists('dns_get_record')) {
                $recs = @dns_get_record($host, DNS_A | DNS_AAAA);
                if (is_array($recs)) {
                    foreach ($recs as $rec) {
                        if (!empty($rec['ip'])) {
                            $ips[] = (string)$rec['ip'];
                        }
                        if (!empty($rec['ipv6'])) {
                            $ips[] = (string)$rec['ipv6'];
                        }
                    }
                }
            }
            if (empty($ips) && function_exists('gethostbynamel')) {
                $v4s = @gethostbynamel($host);
                if (is_array($v4s)) {
                    $ips = $v4s;
                }
            }
            foreach ($ips as $resolvedIp) {
                self::assertPublicIpOrDomain(strtolower(trim($resolvedIp, '[]')));
            }
        }
    }

    private static function assertPublicIpOrDomain(string $host): void
    {
        if (str_starts_with($host, '::ffff:')) {
            $mapped = substr($host, 7);
            if (filter_var($mapped, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                $host = $mapped;
            } else {
                // Convert hex mapped form ::ffff:7f00:1 if present
                $packed = @inet_pton('::ffff:' . $mapped);
                if ($packed !== false && strlen($packed) === 16) {
                    $v4 = @inet_ntop(substr($packed, 12, 4));
                    if (is_string($v4)) {
                        $host = $v4;
                    }
                }
            }
        }
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            $validPublic = filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
            if ($validPublic === false) {
                throw new \InvalidArgumentException('Private or reserved IP ranges are not permitted for provider endpoints.');
            }
        }
    }

    /**
     * Strict SSRF protection for provider URLs (requires https:// and blocks loopback/RFC1918/link-local hosts).
     */
    public static function assertSafeProviderUrl(string $url): void
    {
        try {
            self::validateSafeProviderUrl($url, false);
        } catch (\InvalidArgumentException $e) {
            $code = str_contains($e->getMessage(), 'IP') ? 'SSRF_IP_BLOCKED' : 'SSRF_HOST_BLOCKED';
            Response::error($e->getMessage(), 422, null, $code);
        }
    }

    public static function decryptProviderKey(?string $encrypted): ?string
    {
        if ($encrypted === null || $encrypted === '') {
            return null;
        }
        return Encryption::decryptSecret($encrypted, self::SECRET_CONTEXT);
    }
}
