<?php
/**
 * @file HacosScaleMultiTenantService.php
 * HACOS Phase Y — Scale, Multi-Tenant Isolation, Multi-Country, Multi-Currency, Mobile & Service Expansion Engine
 *
 * Guarantees:
 * - Hierarchy: Platform -> Tenant/Organization -> Country -> Business Unit -> Department -> Human & AI Employees
 * - Strict row-level tenant context & anti-spoofing isolation (blocks cross-tenant reads/writes/IDOR with 403 HACOS_TENANT_SCOPE_DENIED)
 * - HambakTech Nigeria (`tnt_hambaktech`) operates seamlessly as default primary tenant
 * - DB-driven multi-country configs (config readiness explicitly separated from legal/regulatory approval)
 * - Multi-currency pricing keeps upstream provider costs separate from customer tariffs and NEVER silently converts currencies
 * - Paginated queries, short-TTL in-process query caching, mobile v1 device/version/rate-limit readiness, and reusable integration contracts
 * - Preserves all 6 HACOS safety locks (`task_orchestration=false`, `cron_worker=false`, `customer_api_access_enabled=false`, `live_wallet_billing_enabled=false`, `runware_standalone_api_blocked=true`, `runware_written_permission_verified=false`)
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use DateTimeZone;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosScaleMultiTenantService
{
    public const DEFAULT_TENANT_ID = 'tnt_hambaktech';
    public const MOBILE_API_VERSION = 'v1';
    public const MOBILE_MIN_SUPPORTED_VERSION = '1.0.0';
    public const CACHE_TTL_SECONDS = 15;

    /** @var array<string, array{expires_at: int, data: mixed}> */
    private static array $cache = [];

    private static function newId(string $prefix): string
    {
        return $prefix . '_' . substr(str_replace('-', '', Security::generateUuid()), 0, 20);
    }

    public static function invalidateCache(): void
    {
        self::$cache = [];
    }

    private static function getCached(string $key): mixed
    {
        if (!isset(self::$cache[$key])) {
            return null;
        }
        if (time() > self::$cache[$key]['expires_at']) {
            unset(self::$cache[$key]);
            return null;
        }
        return self::$cache[$key]['data'];
    }

    private static function setCached(string $key, mixed $value): void
    {
        if (count(self::$cache) > 64) {
            self::$cache = [];
        }
        self::$cache[$key] = [
            'expires_at' => time() + self::CACHE_TTL_SECONDS,
            'data' => $value,
        ];
    }

    private static function decodeJson(?string $raw, array $fallback = []): array
    {
        if ($raw === null || trim($raw) === '') {
            return $fallback;
        }
        $decoded = json_decode($raw, true);
        return is_array($decoded) ? $decoded : $fallback;
    }

    private static function cleanTenantId(?string $id, string $fallback = self::DEFAULT_TENANT_ID): string
    {
        $clean = preg_replace('/[^a-zA-Z0-9_-]/', '', trim((string)($id ?? '')));
        return $clean !== '' ? substr($clean, 0, 36) : $fallback;
    }

    /**
     * Resolve caller's tenant context with fail-closed anti-spoofing and cross-tenant isolation checks.
     *
     * @return array<string, mixed>
     */
    public static function resolveTenantContext(
        Database $db,
        array $ctx,
        Request $request,
        ?string $requestedTenantId = null
    ): array {
        $userId = (string)($ctx['user_id'] ?? '');
        $headerTenant = trim((string)($request->getHeader('x-tenant-id', '') ?? ''));
        $queryTenant = trim((string)($request->query('tenant_id', '') ?? ''));
        $candidate = $requestedTenantId !== null && trim($requestedTenantId) !== ''
            ? trim($requestedTenantId)
            : ($headerTenant !== '' ? $headerTenant : ($queryTenant !== '' ? $queryTenant : ''));

        $memberships = [];
        try {
            $memberships = $db->fetchAll(
                'SELECT m.*, t.tenant_code, t.display_name, t.primary_country_code, t.default_currency, t.status AS tenant_status
                 FROM hacos_tenant_memberships m
                 JOIN hacos_tenants t ON t.id = m.tenant_id
                 WHERE m.user_id = :uid AND m.status = "active"
                 ORDER BY m.created_at ASC',
                ['uid' => $userId]
            );
        } catch (Throwable) {
            $memberships = [];
        }

        $isPlatformSuperAdmin = !empty($ctx['is_primary_superadmin'])
            && !empty($ctx['is_ceo'])
            && HacosPermissionService::hasPermissionInContext($ctx, 'hacos.platform.tenants.manage');

        $allowedTenantIds = array_values(array_unique(array_map(
            static fn(array $m): string => (string)$m['tenant_id'],
            $memberships
        )));

        // If user has explicit tenant memberships, validate strict isolation
        $targetTenantId = $candidate !== ''
            ? self::cleanTenantId($candidate)
            : (!empty($allowedTenantIds) ? $allowedTenantIds[0] : self::DEFAULT_TENANT_ID);

        $spoofAttempt = $headerTenant !== '' && $candidate !== '' && self::cleanTenantId($headerTenant) !== $targetTenantId;
        if ($spoofAttempt && !$isPlatformSuperAdmin) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? null,
                'HACOS_TENANT_SPOOF_BLOCKED',
                'tenant_isolation',
                $targetTenantId,
                ['header_tenant' => $headerTenant, 'requested_tenant' => $targetTenantId],
                'denied',
                $request
            );
            Response::error(
                'Cross-tenant header spoofing blocked.',
                403,
                ['tenant_id' => $targetTenantId],
                'HACOS_TENANT_SCOPE_DENIED'
            );
        }

        $hasExplicitMemberships = !empty($allowedTenantIds);
        $hasDirectMembership = in_array($targetTenantId, $allowedTenantIds, true);

        if ($hasDirectMembership) {
            // Permitted directly as active member of target tenant
        } elseif ($hasExplicitMemberships && !$isPlatformSuperAdmin) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? null,
                'HACOS_TENANT_ISOLATION_VIOLATION_BLOCK',
                'tenant_isolation',
                $targetTenantId,
                [
                    'requested_tenant' => $targetTenantId,
                    'assigned_tenants' => $allowedTenantIds,
                    'path' => $request->getPath(),
                ],
                'denied',
                $request
            );
            Response::error(
                "Access denied: your tenant membership does not permit access to tenant '{$targetTenantId}'.",
                403,
                ['requested_tenant' => $targetTenantId, 'assigned_tenants' => $allowedTenantIds],
                'HACOS_TENANT_SCOPE_DENIED'
            );
        } elseif (!$hasExplicitMemberships && $targetTenantId !== self::DEFAULT_TENANT_ID && !$isPlatformSuperAdmin) {
            // Non-platform users without explicit membership cannot access non-default tenants
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? null,
                'HACOS_TENANT_ISOLATION_VIOLATION_BLOCK',
                'tenant_isolation',
                $targetTenantId,
                ['requested_tenant' => $targetTenantId, 'path' => $request->getPath()],
                'denied',
                $request
            );
            Response::error(
                "Access denied: platform permission required to access tenant '{$targetTenantId}'.",
                403,
                ['requested_tenant' => $targetTenantId],
                'HACOS_TENANT_SCOPE_DENIED'
            );
        } elseif ($isPlatformSuperAdmin && $targetTenantId !== self::DEFAULT_TENANT_ID && !$hasDirectMembership) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? null,
                'HACOS_PLATFORM_TENANT_ACCESS',
                'tenant_isolation',
                $targetTenantId,
                ['target_tenant_id' => $targetTenantId, 'path' => $request->getPath()],
                'success',
                $request
            );
        }

        $tenantRow = $db->fetchOne('SELECT * FROM hacos_tenants WHERE id = :tid LIMIT 1', ['tid' => $targetTenantId]);
        if (!$tenantRow && $targetTenantId !== self::DEFAULT_TENANT_ID) {
            Response::notFound("Tenant '{$targetTenantId}' was not found.");
        }

        return [
            'tenant_id' => $targetTenantId,
            'tenant' => $tenantRow ? self::hydrateTenant($tenantRow) : null,
            'is_platform_superadmin' => $isPlatformSuperAdmin,
            'assigned_tenants' => $hasExplicitMemberships ? $allowedTenantIds : [self::DEFAULT_TENANT_ID],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function hydrateTenant(array $row): array
    {
        return [
            'id' => (string)$row['id'],
            'tenant_code' => (string)$row['tenant_code'],
            'display_name' => (string)$row['display_name'],
            'legal_entity_name' => (string)$row['legal_entity_name'],
            'primary_country_code' => (string)$row['primary_country_code'],
            'default_currency' => (string)$row['default_currency'],
            'branding' => self::decodeJson($row['branding_json'] ?? null),
            'feature_overrides' => self::decodeJson($row['feature_overrides_json'] ?? null),
            'settings' => self::decodeJson($row['settings_json'] ?? null),
            'usage_limits' => self::decodeJson($row['usage_limits_json'] ?? null),
            'isolation_mode' => (string)$row['isolation_mode'],
            'status' => (string)$row['status'],
            'created_at' => (string)($row['created_at'] ?? ''),
            'updated_at' => (string)($row['updated_at'] ?? ''),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function hydrateCountry(array $row): array
    {
        return [
            'id' => (string)$row['id'],
            'country_code' => (string)$row['country_code'],
            'country_name' => (string)$row['country_name'],
            'currency_code' => (string)$row['currency_code'],
            'currency_precision' => (int)$row['currency_precision'],
            'timezone' => (string)$row['timezone'],
            'date_format' => (string)$row['date_format'],
            'time_format' => (string)$row['time_format'],
            'locale' => (string)$row['locale'],
            'tax_config' => self::decodeJson($row['tax_config_json'] ?? null),
            'available_services' => self::decodeJson($row['available_services_json'] ?? null),
            'payment_providers' => self::decodeJson($row['payment_providers_json'] ?? null),
            'legal_compliance' => self::decodeJson($row['legal_compliance_json'] ?? null),
            'regulatory_approved' => !empty($row['regulatory_approved']),
            'config_does_not_grant_regulatory_approval' => true,
            'status' => (string)$row['status'],
            'created_at' => (string)($row['created_at'] ?? ''),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function readSafetyLocks(Database $db): array
    {
        $flags = HacosFeatureFlagService::getFlags($db);
        $commercialLocks = [
            'customer_api_access_enabled' => false,
            'live_wallet_billing_enabled' => false,
            'runware_standalone_api_blocked' => true,
            'runware_written_permission_verified' => false,
        ];
        try {
            $authRow = $db->fetchOne('SELECT * FROM hacos_commercial_authorizations WHERE policy_key = "global_commercial_gate" LIMIT 1');
            if ($authRow) {
                $commercialLocks = [
                    'customer_api_access_enabled' => !empty($authRow['customer_api_access_enabled']),
                    'live_wallet_billing_enabled' => !empty($authRow['live_wallet_billing_enabled']),
                    'runware_standalone_api_blocked' => !empty($authRow['runware_standalone_api_blocked']),
                    'runware_written_permission_verified' => !empty($authRow['runware_written_permission_verified']),
                ];
            }
        } catch (Throwable) {
        }

        return [
            'task_orchestration' => !empty($flags['future_phases']['task_orchestration']),
            'cron_worker' => !empty($flags['future_phases']['cron_worker']),
            'customer_api_access_enabled' => $commercialLocks['customer_api_access_enabled'],
            'live_wallet_billing_enabled' => $commercialLocks['live_wallet_billing_enabled'],
            'runware_standalone_api_blocked' => $commercialLocks['runware_standalone_api_blocked'],
            'runware_written_permission_verified' => $commercialLocks['runware_written_permission_verified'],
        ];
    }

    /**
     * Paginated Phase Y overview scoped to the caller's authorized tenant (or audited platform view).
     *
     * @return array<string, mixed>
     */
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        $t0 = microtime(true);
        HacosPermissionService::requirePermission($ctx, 'hacos.platform.tenants.view', $db, $request);

        $tenantCtx = self::resolveTenantContext($db, $ctx, $request);
        $activeTenantId = (string)$tenantCtx['tenant_id'];
        $page = max(1, (int)$request->query('page', '1'));
        $limit = max(1, min(100, (int)$request->query('limit', '25')));
        $offset = ($page - 1) * $limit;

        $cacheKey = implode(':', [
            'overview',
            $activeTenantId,
            !empty($tenantCtx['is_platform_superadmin']) ? 'plat' : 'tnt',
            (string)$page,
            (string)$limit,
        ]);
        $cached = self::getCached($cacheKey);
        if (is_array($cached)) {
            $cached['cache_hit'] = true;
            $cached['query_time_ms'] = round((microtime(true) - $t0) * 1000, 3);
            return $cached;
        }

        if (!empty($tenantCtx['is_platform_superadmin'])) {
            $tenantsRows = $db->fetchAll(
                "SELECT * FROM hacos_tenants ORDER BY CASE WHEN id = 'tnt_hambaktech' THEN 0 ELSE 1 END, created_at DESC LIMIT {$limit} OFFSET {$offset}"
            );
            $tenantsTotal = (int)($db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_tenants')['cnt'] ?? 0);
        } else {
            $assigned = $tenantCtx['assigned_tenants'];
            $placeholders = [];
            $params = [];
            foreach (array_values($assigned) as $idx => $tid) {
                $k = 'tid_' . $idx;
                $placeholders[] = ':' . $k;
                $params[$k] = $tid;
            }
            $inClause = implode(', ', $placeholders ?: [':tid_0']);
            if (empty($params)) {
                $params['tid_0'] = $activeTenantId;
            }
            $tenantsRows = $db->fetchAll(
                "SELECT * FROM hacos_tenants WHERE id IN ({$inClause}) ORDER BY created_at DESC LIMIT {$limit} OFFSET {$offset}",
                $params
            );
            $tenantsTotal = count($tenantsRows);
        }

        $memberships = $db->fetchAll(
            'SELECT m.*, u.full_name, u.email, u.role AS platform_role
             FROM hacos_tenant_memberships m
             LEFT JOIN users u ON u.id = m.user_id
             WHERE m.tenant_id = :tid
             ORDER BY m.created_at DESC
             LIMIT 100',
            ['tid' => $activeTenantId]
        );

        $countriesRows = $db->fetchAll(
            "SELECT * FROM hacos_countries ORDER BY CASE WHEN country_code = 'NG' THEN 0 ELSE 1 END, country_code ASC LIMIT {$limit} OFFSET {$offset}"
        );

        $pricingRows = $db->fetchAll(
            "SELECT * FROM hacos_tenant_country_pricing WHERE tenant_id = :tid ORDER BY country_code ASC, service_code ASC, pricing_version DESC LIMIT {$limit} OFFSET {$offset}",
            ['tid' => $activeTenantId]
        );

        $mobileRows = $db->fetchAll(
            "SELECT * FROM hacos_mobile_devices WHERE tenant_id = :tid ORDER BY updated_at DESC LIMIT {$limit} OFFSET {$offset}",
            ['tid' => $activeTenantId]
        );

        $contractRows = $db->fetchAll(
            "SELECT * FROM hacos_integration_contracts WHERE tenant_id = :tid ORDER BY created_at DESC LIMIT {$limit} OFFSET {$offset}",
            ['tid' => $activeTenantId]
        );

        $payload = [
            'cache_hit' => false,
            'query_time_ms' => round((microtime(true) - $t0) * 1000, 3),
            'active_tenant_id' => $activeTenantId,
            'hierarchy' => [
                'Platform',
                'Tenant / Organization',
                'Country',
                'Business Unit',
                'Department',
                'Human & AI Employees',
            ],
            'pagination' => [
                'page' => $page,
                'limit' => $limit,
                'tenants_total' => $tenantsTotal,
            ],
            'summary' => [
                'tenants_count' => $tenantsTotal,
                'active_tenants_count' => count(array_filter($tenantsRows, static fn($r) => ($r['status'] ?? '') === 'active')),
                'tenant_memberships_count' => count($memberships),
                'countries_count' => count($countriesRows),
                'active_countries_count' => count(array_filter($countriesRows, static fn($c) => ($c['status'] ?? '') === 'active')),
                'pricing_rules_count' => count($pricingRows),
                'mobile_devices_count' => count($mobileRows),
                'integration_contracts_count' => count($contractRows),
            ],
            'safety_locks' => self::readSafetyLocks($db),
            'tenants' => array_map([self::class, 'hydrateTenant'], $tenantsRows),
            'memberships' => $memberships,
            'countries' => array_map([self::class, 'hydrateCountry'], $countriesRows),
            'pricing' => array_map(static fn(array $p): array => [
                ...$p,
                'upstream_provider_cost' => (float)$p['upstream_provider_cost'],
                'customer_price' => (float)$p['customer_price'],
                'exchange_rate_value' => $p['exchange_rate_value'] !== null ? (float)$p['exchange_rate_value'] : null,
                'pricing_version' => (int)$p['pricing_version'],
                'upstream_cost_preserved_separately' => true,
            ], $pricingRows),
            'mobile_devices' => $mobileRows,
            'integration_contracts' => array_map(static fn(array $c): array => [
                ...$c,
                'config' => self::decodeJson($c['config_json'] ?? null),
                'pricing_config' => self::decodeJson($c['pricing_config_json'] ?? null),
                'rate_limit_rpm' => (int)$c['rate_limit_rpm'],
                'approval_required' => !empty($c['approval_required']),
            ], $contractRows),
        ];

        self::setCached($cacheKey, $payload);
        return $payload;
    }

    /**
     * Create or update a Tenant / Organization (requires explicit hacos.platform.tenants.manage).
     *
     * @return array<string, mixed>
     */
    public static function saveTenant(Database $db, array $ctx, array $payload, ?string $tenantId, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.platform.tenants.manage', $db, $request);

        $existing = null;
        if ($tenantId !== null && trim($tenantId) !== '') {
            $cleanId = self::cleanTenantId($tenantId, '');
            $existing = $db->fetchOne('SELECT * FROM hacos_tenants WHERE id = :id LIMIT 1', ['id' => $cleanId]);
            if (!$existing) {
                Response::notFound('Tenant record not found.');
            }
            self::resolveTenantContext($db, $ctx, $request, $cleanId);
        }

        $code = strtoupper(preg_replace('/[^A-Z0-9_-]/i', '', trim((string)($payload['tenant_code'] ?? $existing['tenant_code'] ?? ''))) ?? '');
        $displayName = trim((string)($payload['display_name'] ?? $existing['display_name'] ?? ''));
        $legalName = trim((string)($payload['legal_entity_name'] ?? $existing['legal_entity_name'] ?? $displayName));
        $primaryCountry = strtoupper(substr(trim((string)($payload['primary_country_code'] ?? $existing['primary_country_code'] ?? 'NG')), 0, 10)) ?: 'NG';
        $defaultCurrency = strtoupper(substr(trim((string)($payload['default_currency'] ?? $existing['default_currency'] ?? 'NGN')), 0, 8)) ?: 'NGN';
        $isolationMode = strtolower(trim((string)($payload['isolation_mode'] ?? $existing['isolation_mode'] ?? 'strict_row_scoped')));
        $status = strtolower(trim((string)($payload['status'] ?? $existing['status'] ?? 'onboarding')));

        if ($code === '' || $displayName === '') {
            Response::error('tenant_code and display_name are required.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($isolationMode, ['strict_row_scoped', 'dedicated_schema_ready'], true)) {
            Response::error('Invalid isolation_mode.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($status, ['onboarding', 'active', 'suspended', 'archived'], true)) {
            Response::error('Invalid tenant status.', 422, [], 'VALIDATION_ERROR');
        }
        if ($existing && (string)$existing['id'] === self::DEFAULT_TENANT_ID && $status !== 'active') {
            Response::error('Primary tenant HambakTech Nigeria must remain active.', 422, [], 'DEFAULT_TENANT_LOCKED');
        }

        $targetId = $existing ? (string)$existing['id'] : self::newId('tnt');
        $dup = $db->fetchOne('SELECT id FROM hacos_tenants WHERE tenant_code = :c AND id != :id LIMIT 1', ['c' => $code, 'id' => $targetId]);
        if ($dup) {
            Response::error("Tenant code '{$code}' already exists.", 409, [], 'DUPLICATE_TENANT_CODE');
        }

        $branding = is_array($payload['branding'] ?? null)
            ? $payload['branding']
            : self::decodeJson($existing['branding_json'] ?? null, ['brand_name' => $displayName, 'primary_color' => '#4f46e5']);
        $featureOverrides = is_array($payload['feature_overrides'] ?? null)
            ? $payload['feature_overrides']
            : self::decodeJson($existing['feature_overrides_json'] ?? null, ['commercial_api_enabled' => false, 'live_wallet_billing_enabled' => false]);
        // Never allow tenant feature override to unlock closed commercial/cron safety locks
        $featureOverrides['task_orchestration'] = false;
        $featureOverrides['cron_worker'] = false;
        $featureOverrides['customer_api_access_enabled'] = false;
        $featureOverrides['live_wallet_billing_enabled'] = false;

        $settings = is_array($payload['settings'] ?? null)
            ? $payload['settings']
            : self::decodeJson($existing['settings_json'] ?? null, ['strict_isolation' => true]);
        $usageLimits = is_array($payload['usage_limits'] ?? null)
            ? $payload['usage_limits']
            : self::decodeJson($existing['usage_limits_json'] ?? null, ['daily_ai_requests_cap' => 1000, 'monthly_ai_budget_usd' => 500]);

        $brandingJson = json_encode($branding, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        $featuresJson = json_encode($featureOverrides, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        $settingsJson = json_encode($settings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        $limitsJson = json_encode($usageLimits, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';

        if ($existing) {
            $db->execute(
                'UPDATE hacos_tenants
                 SET tenant_code = :c, display_name = :dn, legal_entity_name = :ln,
                     primary_country_code = :cc, default_currency = :cur,
                     branding_json = :bj, feature_overrides_json = :fj,
                     settings_json = :sj, usage_limits_json = :uj,
                     isolation_mode = :im, status = :st
                 WHERE id = :id',
                [
                    'c' => $code,
                    'dn' => substr($displayName, 0, 160),
                    'ln' => substr($legalName, 0, 180),
                    'cc' => $primaryCountry,
                    'cur' => $defaultCurrency,
                    'bj' => $brandingJson,
                    'fj' => $featuresJson,
                    'sj' => $settingsJson,
                    'uj' => $limitsJson,
                    'im' => $isolationMode,
                    'st' => $status,
                    'id' => $targetId,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_tenants
                 (id, tenant_code, display_name, legal_entity_name, primary_country_code, default_currency, branding_json, feature_overrides_json, settings_json, usage_limits_json, isolation_mode, status, created_by_user_id)
                 VALUES
                 (:id, :c, :dn, :ln, :cc, :cur, :bj, :fj, :sj, :uj, :im, :st, :uid)',
                [
                    'id' => $targetId,
                    'c' => $code,
                    'dn' => substr($displayName, 0, 160),
                    'ln' => substr($legalName, 0, 180),
                    'cc' => $primaryCountry,
                    'cur' => $defaultCurrency,
                    'bj' => $brandingJson,
                    'fj' => $featuresJson,
                    'sj' => $settingsJson,
                    'uj' => $limitsJson,
                    'im' => $isolationMode,
                    'st' => $status,
                    'uid' => $ctx['user_id'] ?? null,
                ]
            );
        }

        self::invalidateCache();
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'] ?? null,
            $existing ? 'HACOS_TENANT_UPDATED' : 'HACOS_TENANT_CREATED',
            'tenant',
            $targetId,
            ['tenant_code' => $code, 'status' => $status, 'primary_country_code' => $primaryCountry],
            'success',
            $request
        );

        $saved = $db->fetchOne('SELECT * FROM hacos_tenants WHERE id = :id LIMIT 1', ['id' => $targetId]);
        return self::hydrateTenant($saved ?: []);
    }

    /**
     * Bind a human console user to a specific tenant boundary.
     *
     * @return array<string, mixed>
     */
    public static function assignTenantMembership(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.platform.tenants.manage', $db, $request);

        $tenantId = self::cleanTenantId($payload['tenant_id'] ?? '', '');
        $targetUserId = trim((string)($payload['user_id'] ?? ''));
        $role = strtolower(trim((string)($payload['membership_role'] ?? 'operator')));
        $countryCode = strtoupper(substr(trim((string)($payload['country_code'] ?? 'NG')), 0, 10)) ?: 'NG';
        $deptCode = strtoupper(substr(trim((string)($payload['department_code'] ?? '*')), 0, 32)) ?: '*';
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));

        if ($tenantId === '' || $targetUserId === '') {
            Response::error('tenant_id and user_id are required.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($role, ['tenant_owner', 'tenant_admin', 'dept_head', 'operator', 'auditor', 'viewer'], true)) {
            Response::error('Invalid membership_role.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($status, ['active', 'suspended', 'revoked'], true)) {
            Response::error('Invalid membership status.', 422, [], 'VALIDATION_ERROR');
        }
        $tenantRow = $db->fetchOne('SELECT id FROM hacos_tenants WHERE id = :tid LIMIT 1', ['tid' => $tenantId]);
        if (!$tenantRow) {
            Response::notFound('Target tenant not found.');
        }
        $userRow = $db->fetchOne('SELECT id, email FROM users WHERE id = :uid LIMIT 1', ['uid' => $targetUserId]);
        if (!$userRow) {
            Response::notFound('Target user not found.');
        }

        // Prevent non-CEO platform operator from granting cross-tenant platform overrides
        $isOverride = !empty($ctx['is_ceo']) && !empty($payload['is_platform_override']) ? 1 : 0;
        $existing = $db->fetchOne(
            'SELECT id FROM hacos_tenant_memberships WHERE tenant_id = :tid AND user_id = :uid LIMIT 1',
            ['tid' => $tenantId, 'uid' => $targetUserId]
        );
        $mid = $existing ? (string)$existing['id'] : self::newId('htm');

        if ($existing) {
            $db->execute(
                'UPDATE hacos_tenant_memberships
                 SET membership_role = :mr, is_platform_override = :po, country_code = :cc, department_code = :dc, status = :st, granted_by_user_id = :gby
                 WHERE id = :id',
                ['mr' => $role, 'po' => $isOverride, 'cc' => $countryCode, 'dc' => $deptCode, 'st' => $status, 'gby' => $ctx['user_id'] ?? null, 'id' => $mid]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_tenant_memberships
                 (id, tenant_id, user_id, membership_role, is_platform_override, country_code, department_code, status, granted_by_user_id)
                 VALUES (:id, :tid, :uid, :mr, :po, :cc, :dc, :st, :gby)',
                ['id' => $mid, 'tid' => $tenantId, 'uid' => $targetUserId, 'mr' => $role, 'po' => $isOverride, 'cc' => $countryCode, 'dc' => $deptCode, 'st' => $status, 'gby' => $ctx['user_id'] ?? null]
            );
        }

        self::invalidateCache();
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'] ?? null,
            'HACOS_TENANT_MEMBERSHIP_SAVED',
            'tenant_membership',
            $mid,
            ['tenant_id' => $tenantId, 'target_user_id' => $targetUserId, 'role' => $role, 'status' => $status],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_tenant_memberships WHERE id = :id LIMIT 1', ['id' => $mid]) ?: [];
    }

    /**
     * Save DB-driven country configuration (Y3). Config readiness never implies regulatory approval.
     *
     * @return array<string, mixed>
     */
    public static function saveCountry(Database $db, array $ctx, array $payload, ?string $countryCodeParam, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.countries.manage', $db, $request);

        $cc = strtoupper(preg_replace('/[^A-Z]/i', '', trim((string)($countryCodeParam ?? $payload['country_code'] ?? ''))) ?? '');
        $name = trim((string)($payload['country_name'] ?? ''));
        $currency = strtoupper(preg_replace('/[^A-Z]/i', '', trim((string)($payload['currency_code'] ?? ''))) ?? '');
        $precision = (int)($payload['currency_precision'] ?? 2);
        $timezone = trim((string)($payload['timezone'] ?? 'Africa/Lagos'));
        $dateFormat = trim((string)($payload['date_format'] ?? 'd/m/Y'));
        $timeFormat = trim((string)($payload['time_format'] ?? 'H:i'));
        $locale = trim((string)($payload['locale'] ?? 'en_' . $cc));
        $status = strtolower(trim((string)($payload['status'] ?? 'draft')));

        if (strlen($cc) < 2 || strlen($cc) > 3 || $name === '' || strlen($currency) !== 3) {
            Response::error('Valid ISO country_code (2-3 chars), country_name, and 3-letter currency_code are required.', 422, [], 'VALIDATION_ERROR');
        }
        if ($precision < 0 || $precision > 4) {
            Response::error('currency_precision must be between 0 and 4.', 422, [], 'VALIDATION_ERROR');
        }
        try {
            new DateTimeZone($timezone);
        } catch (Throwable) {
            Response::error("Invalid IANA timezone '{$timezone}'.", 422, [], 'INVALID_TIMEZONE');
        }
        if (!in_array($status, ['draft', 'active', 'disabled'], true)) {
            Response::error('Invalid country status.', 422, [], 'VALIDATION_ERROR');
        }

        // Only CEO may mark regulatory_approved = true
        $regulatoryApproved = (!empty($ctx['is_ceo']) && !empty($payload['regulatory_approved'])) ? 1 : 0;
        $existing = $db->fetchOne('SELECT * FROM hacos_countries WHERE country_code = :cc LIMIT 1', ['cc' => $cc]);
        $cid = $existing ? (string)$existing['id'] : self::newId('ctr');

        $taxJson = json_encode(is_array($payload['tax_config'] ?? null) ? $payload['tax_config'] : self::decodeJson($existing['tax_config_json'] ?? null), JSON_UNESCAPED_SLASHES) ?: '{}';
        $srvJson = json_encode(is_array($payload['available_services'] ?? null) ? $payload['available_services'] : self::decodeJson($existing['available_services_json'] ?? null), JSON_UNESCAPED_SLASHES) ?: '[]';
        $payJson = json_encode(is_array($payload['payment_providers'] ?? null) ? $payload['payment_providers'] : self::decodeJson($existing['payment_providers_json'] ?? null), JSON_UNESCAPED_SLASHES) ?: '[]';
        $legalArr = is_array($payload['legal_compliance'] ?? null) ? $payload['legal_compliance'] : self::decodeJson($existing['legal_compliance_json'] ?? null);
        $legalArr['config_disclaimer'] = 'DB configuration readiness does not grant legal or regulatory approval.';
        $legalJson = json_encode($legalArr, JSON_UNESCAPED_SLASHES) ?: '{}';

        if ($existing) {
            $db->execute(
                'UPDATE hacos_countries
                 SET country_name = :nm, currency_code = :cur, currency_precision = :prec,
                     timezone = :tz, date_format = :df, time_format = :tf, locale = :loc,
                     tax_config_json = :tx, available_services_json = :sv, payment_providers_json = :pp,
                     legal_compliance_json = :lc, regulatory_approved = :ra, status = :st
                 WHERE id = :id',
                [
                    'nm' => substr($name, 0, 120),
                    'cur' => $currency,
                    'prec' => $precision,
                    'tz' => substr($timezone, 0, 64),
                    'df' => substr($dateFormat, 0, 32),
                    'tf' => substr($timeFormat, 0, 32),
                    'loc' => substr($locale, 0, 24),
                    'tx' => $taxJson,
                    'sv' => $srvJson,
                    'pp' => $payJson,
                    'lc' => $legalJson,
                    'ra' => $regulatoryApproved,
                    'st' => $status,
                    'id' => $cid,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_countries
                 (id, country_code, country_name, currency_code, currency_precision, timezone, date_format, time_format, locale, tax_config_json, available_services_json, payment_providers_json, legal_compliance_json, regulatory_approved, status)
                 VALUES (:id, :cc, :nm, :cur, :prec, :tz, :df, :tf, :loc, :tx, :sv, :pp, :lc, :ra, :st)',
                [
                    'id' => $cid,
                    'cc' => $cc,
                    'nm' => substr($name, 0, 120),
                    'cur' => $currency,
                    'prec' => $precision,
                    'tz' => substr($timezone, 0, 64),
                    'df' => substr($dateFormat, 0, 32),
                    'tf' => substr($timeFormat, 0, 32),
                    'loc' => substr($locale, 0, 24),
                    'tx' => $taxJson,
                    'sv' => $srvJson,
                    'pp' => $payJson,
                    'lc' => $legalJson,
                    'ra' => $regulatoryApproved,
                    'st' => $status,
                ]
            );
        }

        self::invalidateCache();
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'] ?? null,
            $existing ? 'HACOS_COUNTRY_CONFIG_UPDATED' : 'HACOS_COUNTRY_CONFIG_CREATED',
            'country_config',
            $cc,
            ['currency_code' => $currency, 'status' => $status, 'regulatory_approved' => (bool)$regulatoryApproved],
            'success',
            $request
        );

        $saved = $db->fetchOne('SELECT * FROM hacos_countries WHERE id = :id LIMIT 1', ['id' => $cid]);
        return self::hydrateCountry($saved ?: []);
    }

    /**
     * Save versioned multi-currency pricing record keeping upstream provider cost separate and blocking silent conversions (Y4).
     *
     * @return array<string, mixed>
     */
    public static function saveTenantCountryPricing(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.manage', $db, $request);
        $tenantCtx = self::resolveTenantContext($db, $ctx, $request, $payload['tenant_id'] ?? null);
        $tenantId = (string)$tenantCtx['tenant_id'];

        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG')));
        $serviceCode = strtolower(preg_replace('/[^a-z0-9_-]/i', '', trim((string)($payload['service_code'] ?? ''))) ?? '');
        $serviceName = trim((string)($payload['service_name'] ?? ''));
        $currencyCode = strtoupper(trim((string)($payload['currency_code'] ?? '')));
        $upstreamCost = (float)($payload['upstream_provider_cost'] ?? -1);
        $upstreamCurrency = strtoupper(trim((string)($payload['upstream_cost_currency'] ?? $currencyCode)));
        $customerPrice = (float)($payload['customer_price'] ?? -1);
        $exchangeRateRef = trim((string)($payload['exchange_rate_ref'] ?? ''));
        $exchangeRateVal = isset($payload['exchange_rate_value']) && $payload['exchange_rate_value'] !== ''
            ? (float)$payload['exchange_rate_value']
            : null;

        if ($serviceCode === '' || $serviceName === '' || strlen($currencyCode) !== 3) {
            Response::error('service_code, service_name, and 3-letter currency_code are required.', 422, [], 'VALIDATION_ERROR');
        }
        if ($upstreamCost < 0 || $customerPrice < 0) {
            Response::error('upstream_provider_cost and customer_price must be non-negative numbers.', 422, [], 'VALIDATION_ERROR');
        }

        // Enforce explicit currency transparency: if upstream cost currency differs from tariff currency, require explicit exchange_rate_ref + rate
        if ($upstreamCurrency !== $currencyCode && ($exchangeRateRef === '' || $exchangeRateVal === null || $exchangeRateVal <= 0)) {
            Response::error(
                "Silent currency conversion is forbidden: '{$upstreamCurrency}' vs '{$currencyCode}' requires explicit exchange_rate_ref and positive exchange_rate_value.",
                422,
                ['upstream_cost_currency' => $upstreamCurrency, 'currency_code' => $currencyCode],
                'SILENT_CURRENCY_CONVERSION_FORBIDDEN'
            );
        }

        $rawPricingCode = trim((string)($payload['pricing_code'] ?? ('PRC-' . $countryCode . '-' . strtoupper($serviceCode))));
        $pricingCode = strtoupper(preg_replace('/[^A-Z0-9_-]/i', '', $rawPricingCode) ?? '');
        $latest = $db->fetchOne(
            'SELECT MAX(pricing_version) AS max_ver FROM hacos_tenant_country_pricing WHERE pricing_code = :pc',
            ['pc' => $pricingCode]
        );
        $nextVer = ((int)($latest['max_ver'] ?? 0)) + 1;
        $pid = self::newId('htcp');

        $db->execute(
            'INSERT INTO hacos_tenant_country_pricing
             (id, pricing_code, tenant_id, country_code, service_code, service_name, currency_code, upstream_provider_cost, upstream_cost_currency, customer_price, exchange_rate_ref, exchange_rate_value, pricing_version, approval_status, status, created_by_user_id)
             VALUES
             (:id, :pc, :tid, :cc, :sc, :sn, :cur, :uc, :ucc, :cp, :exref, :exval, :pv, "approved", "active", :uid)',
            [
                'id' => $pid,
                'pc' => $pricingCode,
                'tid' => $tenantId,
                'cc' => $countryCode,
                'sc' => $serviceCode,
                'sn' => substr($serviceName, 0, 160),
                'cur' => $currencyCode,
                'uc' => $upstreamCost,
                'ucc' => $upstreamCurrency,
                'cp' => $customerPrice,
                'exref' => $exchangeRateRef !== '' ? $exchangeRateRef : null,
                'exval' => $exchangeRateVal,
                'pv' => $nextVer,
                'uid' => $ctx['user_id'] ?? null,
            ]
        );

        self::invalidateCache();
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'] ?? null,
            'HACOS_TENANT_PRICING_VERSIONED',
            'tenant_pricing',
            $pid,
            [
                'tenant_id' => $tenantId,
                'country_code' => $countryCode,
                'service_code' => $serviceCode,
                'currency_code' => $currencyCode,
                'upstream_cost_currency' => $upstreamCurrency,
                'pricing_version' => $nextVer,
            ],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_tenant_country_pricing WHERE id = :id LIMIT 1', ['id' => $pid]) ?: [];
    }

    /**
     * Save reusable provider/service integration contract (Y7).
     *
     * @return array<string, mixed>
     */
    public static function saveIntegrationContract(Database $db, array $ctx, array $payload, ?string $contractId, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.integrations.manage', $db, $request);

        $existing = null;
        if ($contractId !== null && trim($contractId) !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_integration_contracts WHERE id = :id LIMIT 1', ['id' => trim($contractId)]);
            if (!$existing) {
                Response::notFound('Integration contract not found.');
            }
            self::resolveTenantContext($db, $ctx, $request, (string)$existing['tenant_id']);
        }

        $tenantCtx = self::resolveTenantContext($db, $ctx, $request, $payload['tenant_id'] ?? ($existing['tenant_id'] ?? null));
        $tenantId = (string)$tenantCtx['tenant_id'];
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? $existing['country_code'] ?? 'NG')));
        $businessUnit = strtolower(trim((string)($payload['business_unit'] ?? $existing['business_unit'] ?? 'digital_services')));
        $category = strtolower(trim((string)($payload['service_category'] ?? $existing['service_category'] ?? 'telecom')));
        $adapterClass = trim((string)($payload['adapter_class'] ?? $existing['adapter_class'] ?? ''));
        $providerKey = strtolower(trim((string)($payload['provider_key'] ?? $existing['provider_key'] ?? '')));
        $rateLimitRpm = max(1, min(10000, (int)($payload['rate_limit_rpm'] ?? $existing['rate_limit_rpm'] ?? 60)));
        $healthStatus = strtolower(trim((string)($payload['health_status'] ?? $existing['health_status'] ?? 'unknown')));
        $status = strtolower(trim((string)($payload['status'] ?? $existing['status'] ?? 'active')));

        if ($adapterClass === '' || $providerKey === '') {
            Response::error('adapter_class and provider_key are required.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($healthStatus, ['unknown', 'healthy', 'degraded', 'unhealthy'], true)) {
            Response::error('Invalid health_status.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($status, ['draft', 'active', 'paused', 'disabled'], true)) {
            Response::error('Invalid contract status.', 422, [], 'VALIDATION_ERROR');
        }

        $cid = $existing ? (string)$existing['id'] : self::newId('hic');
        $rawContractCode = trim((string)($payload['contract_code'] ?? $existing['contract_code'] ?? ('CTR-' . $countryCode . '-' . strtoupper($providerKey) . '-' . substr($cid, -4))));
        $contractCode = strtoupper(preg_replace('/[^A-Z0-9_-]/i', '', $rawContractCode) ?? '');
        $cfgJson = json_encode(is_array($payload['config'] ?? null) ? $payload['config'] : self::decodeJson($existing['config_json'] ?? null), JSON_UNESCAPED_SLASHES) ?: '{}';
        $prcJson = json_encode(is_array($payload['pricing_config'] ?? null) ? $payload['pricing_config'] : self::decodeJson($existing['pricing_config_json'] ?? null), JSON_UNESCAPED_SLASHES) ?: '{}';

        if ($existing) {
            $db->execute(
                'UPDATE hacos_integration_contracts
                 SET contract_code = :ccode, country_code = :cc, business_unit = :bu, service_category = :sc,
                     adapter_class = :ac, provider_key = :pk, config_json = :cj, rate_limit_rpm = :rpm,
                     pricing_config_json = :pj, health_status = :hs, status = :st
                 WHERE id = :id',
                [
                    'ccode' => $contractCode,
                    'cc' => $countryCode,
                    'bu' => substr($businessUnit, 0, 64),
                    'sc' => substr($category, 0, 64),
                    'ac' => substr($adapterClass, 0, 120),
                    'pk' => substr($providerKey, 0, 64),
                    'cj' => $cfgJson,
                    'rpm' => $rateLimitRpm,
                    'pj' => $prcJson,
                    'hs' => $healthStatus,
                    'st' => $status,
                    'id' => $cid,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_integration_contracts
                 (id, contract_code, tenant_id, country_code, business_unit, service_category, adapter_class, provider_key, config_json, rate_limit_rpm, pricing_config_json, health_status, approval_required, status, created_by_user_id)
                 VALUES
                 (:id, :ccode, :tid, :cc, :bu, :sc, :ac, :pk, :cj, :rpm, :pj, :hs, 1, :st, :uid)',
                [
                    'id' => $cid,
                    'ccode' => $contractCode,
                    'tid' => $tenantId,
                    'cc' => $countryCode,
                    'bu' => substr($businessUnit, 0, 64),
                    'sc' => substr($category, 0, 64),
                    'ac' => substr($adapterClass, 0, 120),
                    'pk' => substr($providerKey, 0, 64),
                    'cj' => $cfgJson,
                    'rpm' => $rateLimitRpm,
                    'pj' => $prcJson,
                    'hs' => $healthStatus,
                    'st' => $status,
                    'uid' => $ctx['user_id'] ?? null,
                ]
            );
        }

        self::invalidateCache();
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'] ?? null,
            $existing ? 'HACOS_INTEGRATION_CONTRACT_UPDATED' : 'HACOS_INTEGRATION_CONTRACT_CREATED',
            'integration_contract',
            $cid,
            ['tenant_id' => $tenantId, 'contract_code' => $contractCode, 'country_code' => $countryCode],
            'success',
            $request
        );

        $row = $db->fetchOne('SELECT * FROM hacos_integration_contracts WHERE id = :id LIMIT 1', ['id' => $cid]) ?: [];
        return [
            ...$row,
            'config' => self::decodeJson($row['config_json'] ?? null),
            'pricing_config' => self::decodeJson($row['pricing_config_json'] ?? null),
        ];
    }

    /**
     * Mobile API v1 bootstrap with API versioning, app min-version enforcement, and tenant/country metadata (Y6).
     *
     * @return array<string, mixed>
     */
    public static function getMobileBootstrap(Database $db, array $user, Request $request): array
    {
        $appVersion = trim((string)($request->getHeader('x-app-version', '') ?? $request->query('app_version', '1.0.1')));
        if ($appVersion !== '' && version_compare($appVersion, self::MOBILE_MIN_SUPPORTED_VERSION, '<')) {
            Response::error(
                'Mobile client version is below minimum supported baseline. Upgrade required.',
                426,
                ['min_supported_version' => self::MOBILE_MIN_SUPPORTED_VERSION, 'client_version' => $appVersion],
                'MOBILE_APP_UPGRADE_REQUIRED'
            );
        }

        $tenantId = self::cleanTenantId((string)($request->getHeader('x-tenant-id', '') ?? $request->query('tenant_id', '')), self::DEFAULT_TENANT_ID);
        $userId = (string)($user['id'] ?? '');
        $memberships = $db->fetchAll(
            'SELECT tenant_id FROM hacos_tenant_memberships WHERE user_id = :uid AND status = "active"',
            ['uid' => $userId]
        );
        $allowed = array_map(static fn($m) => (string)$m['tenant_id'], $memberships);
        if (!empty($allowed) && !in_array($tenantId, $allowed, true) && strtolower((string)($user['role'] ?? '')) !== 'superadmin') {
            Response::error('Access denied for requested mobile tenant.', 403, ['tenant_id' => $tenantId], 'HACOS_TENANT_SCOPE_DENIED');
        }

        $tenantRow = $db->fetchOne('SELECT * FROM hacos_tenants WHERE id = :tid LIMIT 1', ['tid' => $tenantId]);
        $countryCode = $tenantRow ? (string)$tenantRow['primary_country_code'] : 'NG';
        $countryRow = $db->fetchOne('SELECT * FROM hacos_countries WHERE country_code = :cc LIMIT 1', ['cc' => $countryCode]);

        header('X-API-Version: mobile/' . self::MOBILE_API_VERSION);
        header('X-RateLimit-Limit: 120');
        header('X-RateLimit-Policy: mobile-v1-standard');

        return [
            'api_version' => self::MOBILE_API_VERSION,
            'min_supported_version' => self::MOBILE_MIN_SUPPORTED_VERSION,
            'client_version' => $appVersion ?: '1.0.1',
            'tenant' => $tenantRow ? self::hydrateTenant($tenantRow) : null,
            'country' => $countryRow ? self::hydrateCountry($countryRow) : null,
            'mobile_boundaries' => [
                'token_lifecycle' => 'jwt_bearer_with_token_version_and_jti_revocation',
                'push_boundary' => 'masked_channel_token_only_no_plaintext_secrets',
                'media_upload_boundary' => [
                    'max_file_mb' => 5,
                    'allowed_mimes' => ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
                    'tenant_scoped_path' => true,
                ],
                'safety_locks' => self::readSafetyLocks($db),
            ],
        ];
    }

    /**
     * Register or refresh a mobile device registration bound to tenant, user, and session token_version (Y6).
     *
     * @return array<string, mixed>
     */
    public static function registerMobileDevice(Database $db, array $user, array $payload, Request $request): array
    {
        $userId = (string)($user['id'] ?? '');
        $tenantId = self::cleanTenantId($payload['tenant_id'] ?? ($request->getHeader('x-tenant-id', '') ?? ''), self::DEFAULT_TENANT_ID);

        $memberships = $db->fetchAll(
            'SELECT tenant_id FROM hacos_tenant_memberships WHERE user_id = :uid AND status = "active"',
            ['uid' => $userId]
        );
        $allowed = array_map(static fn($m) => (string)$m['tenant_id'], $memberships);
        if (!empty($allowed) && !in_array($tenantId, $allowed, true) && strtolower((string)($user['role'] ?? '')) !== 'superadmin') {
            Response::error('Cross-tenant mobile device registration forbidden.', 403, ['tenant_id' => $tenantId], 'HACOS_TENANT_SCOPE_DENIED');
        }

        $deviceUuid = preg_replace('/[^a-zA-Z0-9._-]/', '', trim((string)($payload['device_uuid'] ?? '')));
        $platform = strtolower(trim((string)($payload['platform'] ?? 'android')));
        $label = trim((string)($payload['device_label'] ?? 'Mobile Client'));
        $appVersion = trim((string)($payload['app_version'] ?? '1.0.1'));
        $pushChannel = strtolower(trim((string)($payload['push_channel'] ?? 'none')));
        $rawPush = trim((string)($payload['push_token'] ?? ''));

        if ($deviceUuid === '' || strlen($deviceUuid) < 6) {
            Response::error('Valid device_uuid (min 6 chars) is required.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($platform, ['android', 'ios', 'web'], true)) {
            Response::error('platform must be android, ios, or web.', 422, [], 'VALIDATION_ERROR');
        }
        if (!in_array($pushChannel, ['fcm', 'apns', 'webpush', 'none'], true)) {
            Response::error('Invalid push_channel.', 422, [], 'VALIDATION_ERROR');
        }
        if (version_compare($appVersion, self::MOBILE_MIN_SUPPORTED_VERSION, '<')) {
            Response::error('App version unsupported; upgrade required.', 426, ['min_supported_version' => self::MOBILE_MIN_SUPPORTED_VERSION], 'MOBILE_APP_UPGRADE_REQUIRED');
        }

        $maskedPush = $rawPush !== ''
            ? (substr($rawPush, 0, 6) . '****' . substr($rawPush, -4))
            : null;
        $tokenVer = max(1, (int)($user['token_version'] ?? 1));
        $sessionJti = !empty($user['_session_jti']) ? substr((string)$user['_session_jti'], 0, 128) : null;

        $existing = $db->fetchOne(
            'SELECT id FROM hacos_mobile_devices WHERE tenant_id = :tid AND user_id = :uid AND device_uuid = :du LIMIT 1',
            ['tid' => $tenantId, 'uid' => $userId, 'du' => $deviceUuid]
        );
        $did = $existing ? (string)$existing['id'] : self::newId('hmd');

        if ($existing) {
            $db->execute(
                'UPDATE hacos_mobile_devices
                 SET platform = :pf, device_label = :dl, app_version = :av, push_channel = :pc,
                     push_token_masked = COALESCE(:pt, push_token_masked),
                     token_version = :tv, session_jti = :jti, status = "active", last_seen_at = NOW()
                 WHERE id = :id',
                [
                    'pf' => $platform,
                    'dl' => substr($label, 0, 120),
                    'av' => substr($appVersion, 0, 32),
                    'pc' => $pushChannel,
                    'pt' => $maskedPush,
                    'tv' => $tokenVer,
                    'jti' => $sessionJti,
                    'id' => $did,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_mobile_devices
                 (id, tenant_id, user_id, device_uuid, platform, device_label, app_version, min_supported_version, push_channel, push_token_masked, token_version, session_jti, api_version, status, last_seen_at)
                 VALUES (:id, :tid, :uid, :du, :pf, :dl, :av, :msv, :pc, :pt, :tv, :jti, "v1", "active", NOW())',
                [
                    'id' => $did,
                    'tid' => $tenantId,
                    'uid' => $userId,
                    'du' => substr($deviceUuid, 0, 128),
                    'pf' => $platform,
                    'dl' => substr($label, 0, 120),
                    'av' => substr($appVersion, 0, 32),
                    'msv' => self::MOBILE_MIN_SUPPORTED_VERSION,
                    'pc' => $pushChannel,
                    'pt' => $maskedPush,
                    'tv' => $tokenVer,
                    'jti' => $sessionJti,
                ]
            );
        }

        self::invalidateCache();
        HacosFoundationService::appendAuditEvent(
            $db,
            $user,
            'HACOS_MOBILE_DEVICE_REGISTERED',
            'mobile_device',
            $did,
            ['tenant_id' => $tenantId, 'platform' => $platform, 'app_version' => $appVersion],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_mobile_devices WHERE id = :id LIMIT 1', ['id' => $did]) ?: [];
    }

    /**
     * Revoke a registered mobile device with strict tenant + ownership verification (prevents IDOR).
     *
     * @return array<string, mixed>
     */
    public static function revokeMobileDevice(Database $db, array $user, string $deviceId, Request $request): array
    {
        $row = $db->fetchOne('SELECT * FROM hacos_mobile_devices WHERE id = :id LIMIT 1', ['id' => $deviceId]);
        if (!$row) {
            Response::notFound('Mobile device not found.');
        }

        $userId = (string)($user['id'] ?? '');
        $role = strtolower((string)($user['role'] ?? ''));
        $isConsoleAdmin = in_array($role, ['superadmin', 'admin', 'manager', 'staff'], true);
        if ((string)$row['user_id'] !== $userId && !$isConsoleAdmin) {
            Response::error('You cannot revoke another user’s mobile device.', 403, [], 'HACOS_TENANT_SCOPE_DENIED');
        }

        if ($isConsoleAdmin && $role !== 'superadmin') {
            $ctx = HacosPermissionService::resolveActorContext($db, $user, $request);
            HacosPermissionService::requirePermission($ctx, 'hacos.mobile_api.manage', $db, $request);
            self::resolveTenantContext($db, $ctx, $request, (string)$row['tenant_id']);
        }

        $db->execute('UPDATE hacos_mobile_devices SET status = "revoked" WHERE id = :id', ['id' => $deviceId]);
        self::invalidateCache();
        HacosFoundationService::appendAuditEvent(
            $db,
            $user,
            'HACOS_MOBILE_DEVICE_REVOKED',
            'mobile_device',
            $deviceId,
            ['tenant_id' => $row['tenant_id']],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_mobile_devices WHERE id = :id LIMIT 1', ['id' => $deviceId]) ?: [];
    }
}
