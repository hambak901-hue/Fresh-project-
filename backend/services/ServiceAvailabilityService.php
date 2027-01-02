<?php
/**
 * @file ServiceAvailabilityService.php
 * Centralized Service Availability, Provider Health & Customer Visibility Engine
 *
 * Enforces the 5-gate customer visibility rule:
 *   1. Administrative status is ACTIVE (separate from provider availability).
 *   2. Provider route is AVAILABLE (not PROVIDER_ERROR, UNSUPPORTED, INSUFFICIENT_BALANCE, DISCONTINUED, MAINTENANCE).
 *   3. Service configuration is valid (DB is_active, provider_plan_id, stock, non-placeholder config).
 *   4. Customer selling price is valid (> 0).
 *   5. Passes PricingSafeguardService (no unapproved negative margin / loss_blocked).
 *
 * Guarantees:
 *   - Never deletes service records or historical transactions.
 *   - Never auto-reactivates a failed service without explicit authorized admin approval
 *     (recovery transitions to PENDING_ACTIVATION for admin review).
 *   - Never lets an admin activate a service that still fails provider, config, or pricing checks.
 *   - Never exposes internal provider names, costs, credentials, or raw upstream errors to customers.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use Throwable;

class ServiceAvailabilityService
{
    public const SAFE_UNAVAILABLE_MESSAGE = 'This service is temporarily unavailable. Please choose another available option or try again later.';

    public const ADMIN_STATUSES = [
        'ACTIVE',
        'UNAVAILABLE',
        'SUSPENDED',
        'MAINTENANCE',
        'DISCONTINUED',
        'PENDING_ACTIVATION',
    ];

    public const PROVIDER_STATUSES = [
        'AVAILABLE',
        'DEGRADED',
        'PROVIDER_ERROR',
        'UNSUPPORTED',
        'INSUFFICIENT_BALANCE',
        'DISCONTINUED',
        'MAINTENANCE',
        'UNKNOWN',
    ];

    private const BLOCKING_PROVIDER_STATUSES = [
        'PROVIDER_ERROR',
        'UNSUPPORTED',
        'INSUFFICIENT_BALANCE',
        'DISCONTINUED',
        'MAINTENANCE',
    ];

    private const PLACEHOLDER_SWAP_PHONES = [
        '+2348030001122',
        '+2348020001122',
        '+2348050001122',
        '+2348090001122',
        '08030001122',
        '08020001122',
        '08050001122',
        '08090001122',
    ];

    private Database $db;
    private ?PricingSafeguardService $safeguard = null;
    private static bool $bootstrapped = false;

    /** @var array<string, array<string, mixed>>|null */
    private ?array $stateCache = null;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        SchemaSync::syncServiceAvailabilitySchema($this->db);
        if (!self::$bootstrapped && !SchemaSync::isStampFresh('svc_avail_bootstrapped', 86400)) {
            self::$bootstrapped = true;
            $this->bootstrapKnownLiveStates();
            SchemaSync::markStampFresh('svc_avail_bootstrapped');
        } else {
            self::$bootstrapped = true;
        }
    }

    private function safeguard(): PricingSafeguardService
    {
        if ($this->safeguard === null) {
            $this->safeguard = new PricingSafeguardService($this->db);
        }
        return $this->safeguard;
    }

    private static function uuid(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
    }

    /**
     * Emits strict no-cache headers for customer-facing catalogue responses so
     * admin activation/deactivation propagates immediately (incl. mobile/PWA).
     */
    public static function sendNoCacheHeaders(): void
    {
        if (!headers_sent()) {
            header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
            header('Pragma: no-cache');
            header('Expires: 0');
        }
    }

    /**
     * Returns monotonic catalogue cache version stored in system_settings.
     */
    public function getCatalogVersion(): string
    {
        try {
            $row = $this->db->fetchOne(
                "SELECT setting_value FROM system_settings WHERE setting_key = 'catalog_cache_version' LIMIT 1"
            );
            if ($row && !empty($row['setting_value'])) {
                return (string)$row['setting_value'];
            }
        } catch (Throwable) {
        }
        return '1';
    }

    /**
     * Bumps catalogue version so frontend / PWA clients immediately drop stale state.
     */
    public function bumpCatalogVersion(): string
    {
        $ver = (string)time();
        $this->stateCache = null;
        try {
            $exists = $this->db->fetchOne(
                "SELECT setting_key FROM system_settings WHERE setting_key = 'catalog_cache_version' LIMIT 1"
            );
            if ($exists) {
                $this->db->execute(
                    "UPDATE system_settings SET setting_value = ?, updated_at = NOW() WHERE setting_key = 'catalog_cache_version'",
                    [$ver]
                );
            } else {
                $this->db->execute(
                    "INSERT INTO system_settings (id, setting_key, setting_value, description, updated_at) VALUES (?, 'catalog_cache_version', ?, 'Monotonic service catalogue visibility cache version', NOW())",
                    ['set_' . substr(str_replace('-', '', self::uuid()), 0, 12), $ver]
                );
            }
        } catch (Throwable) {
        }
        return $ver;
    }

    /**
     * Seeds idempotent baseline state rows for confirmed live states (never overrides
     * an existing admin decision).
     */
    private function bootstrapKnownLiveStates(): void
    {
        try {
            $already = $this->db->fetchOne(
                "SELECT COUNT(*) AS c FROM service_availability_states"
            );
            if ((int)($already['c'] ?? 0) > 0) {
                return;
            }

            // Seed top-level telecom categories
            $cats = [
                ['category:airtime', 'Airtime Top-Up (VTU)', 'ulamadata', 'ACTIVE', 'AVAILABLE', null],
                ['category:data', 'Data Bundles', 'ulamadata', 'ACTIVE', 'AVAILABLE', null],
                ['category:cable', 'Cable TV Subscriptions', 'ulamadata', 'ACTIVE', 'AVAILABLE', null],
                ['category:electricity', 'Electricity Bill Payment', 'ulamadata', 'ACTIVE', 'AVAILABLE', null],
                ['category:exam', 'Examination PINs', 'ulamadata', 'ACTIVE', 'AVAILABLE', null],
                ['category:bulksms', 'Bulk SMS', 'ulamadata', 'ACTIVE', 'AVAILABLE', null],
                ['category:airtime_pin', 'Airtime PINs (Recharge Cards)', 'ulamadata', 'ACTIVE', 'AVAILABLE', 'All denominations currently out of stock or admin-disabled'],
                ['category:data_pin', 'Data PINs (Printable Cards)', 'ulamadata', 'UNAVAILABLE', 'UNSUPPORTED', 'Provider does not expose a public GET Data PIN catalogue endpoint'],
                ['category:airtime_swap', 'Airtime Swap (Airtime to Cash)', 'hambak_manual', 'UNAVAILABLE', 'UNKNOWN', 'Pending verified merchant swap phone numbers'],
            ];
            foreach ($cats as [$key, $name, $prov, $aStat, $pStat, $reason]) {
                $eff = $this->computeEffectiveStatus($aStat, $pStat, true);
                $this->db->execute(
                    "INSERT IGNORE INTO service_availability_states
                        (id, service_domain, service_key, service_name, provider_id, admin_status, provider_status, effective_status, failure_threshold, admin_reason, updated_by_name)
                     VALUES (?, 'telecom_category', ?, ?, ?, ?, ?, ?, 3, ?, 'System Audit')",
                    [self::uuid(), $key, $name, $prov, $aStat, $pStat, $eff, $reason]
                );
            }

            // Seed airtime networks
            foreach (['MTN', 'AIRTEL', 'GLO', '9MOBILE'] as $net) {
                $this->db->execute(
                    "INSERT IGNORE INTO service_availability_states
                        (id, service_domain, service_key, service_name, provider_id, admin_status, provider_status, effective_status, failure_threshold, updated_by_name)
                     VALUES (?, 'airtime', ?, ?, 'ulamadata', 'ACTIVE', 'AVAILABLE', 'ACTIVE', 3, 'System Audit')",
                    [self::uuid(), 'airtime:' . $net, "{$net} VTU Airtime"]
                );
            }

            // Detect plan_ud_247 repeated consecutive failures in telecom_orders if present
            $recent247 = $this->db->fetchAll(
                "SELECT status, created_at FROM telecom_orders
                 WHERE service_type = 'data' AND UPPER(network) = 'AIRTEL'
                   AND (plan LIKE '%2.5GB%' AND plan LIKE '%DAILY%')
                 ORDER BY created_at DESC LIMIT 3"
            );
            $failStreak = 0;
            $lastFailAt = null;
            foreach ($recent247 as $ro) {
                if (strtolower((string)$ro['status']) === 'failed') {
                    $failStreak++;
                    if ($lastFailAt === null) {
                        $lastFailAt = $ro['created_at'];
                    }
                } else {
                    break;
                }
            }
            if ($failStreak >= 2) {
                $this->db->execute(
                    "INSERT IGNORE INTO service_availability_states
                        (id, service_domain, service_key, service_name, provider_id, admin_status, provider_status, effective_status,
                         consecutive_failures, failure_threshold, total_failures, last_failure_at, last_failure_code, last_failure_reason, admin_reason, updated_by_name)
                     VALUES (?, 'telecom_plan', 'plan_ud_247', 'AIRTEL 2.5GB (1-2 DAYS (DAILY))', 'ulamadata', 'ACTIVE', 'PROVIDER_ERROR', 'PROVIDER_ERROR',
                             ?, 2, ?, ?, 'UPSTREAM_ROUTE_FAILED', 'Confirmed repeated upstream API Route Failed responses from Ulamadata.', 'Auto-hidden due to repeated confirmed upstream route failures.', 'System Monitor')",
                    [self::uuid(), $failStreak, $failStreak, $lastFailAt]
                );
                $this->logEvent(
                    'telecom_plan',
                    'plan_ud_247',
                    'AUTO_SUSPENDED',
                    'ACTIVE',
                    'PROVIDER_ERROR',
                    'ulamadata',
                    'UPSTREAM_ROUTE_FAILED',
                    "Auto-suspended on bootstrap after {$failStreak} consecutive failed upstream attempts.",
                    null,
                    'System Monitor'
                );
            }
        } catch (Throwable) {
            // Non-blocking bootstrap
        }
    }

    /**
     * Loads all rows from service_availability_states into per-request memory map.
     *
     * @return array<string, array<string, mixed>>
     */
    public function getAllStatesMap(bool $fresh = false): array
    {
        if ($this->stateCache !== null && !$fresh) {
            return $this->stateCache;
        }
        $map = [];
        try {
            $rows = $this->db->fetchAll("SELECT * FROM service_availability_states");
            foreach ($rows as $r) {
                $k = strtolower((string)$r['service_domain']) . '::' . (string)$r['service_key'];
                $map[$k] = $r;
            }
        } catch (Throwable) {
        }
        $this->stateCache = $map;
        return $map;
    }

    public function getState(string $domain, string $key): ?array
    {
        $map = $this->getAllStatesMap();
        return $map[strtolower(trim($domain)) . '::' . trim($key)] ?? null;
    }

    /**
     * Computes effective status from independent admin_status, provider_status, and pricing/config flags.
     */
    public function computeEffectiveStatus(
        string $adminStatus,
        string $providerStatus,
        bool $configValid = true,
        bool $pricingAllowed = true,
        bool $dbActive = true,
        ?string $disabledReason = null
    ): string {
        $a = strtoupper(trim($adminStatus ?: 'ACTIVE'));
        $p = strtoupper(trim($providerStatus ?: 'AVAILABLE'));

        if ($a === 'DISCONTINUED' || $p === 'DISCONTINUED' || $disabledReason === 'legacy_placeholder' || $disabledReason === 'missing_upstream') {
            return 'DISCONTINUED';
        }
        if ($a === 'SUSPENDED') {
            return 'SUSPENDED';
        }
        if ($a === 'MAINTENANCE' || $p === 'MAINTENANCE') {
            return 'MAINTENANCE';
        }
        if ($a === 'PENDING_ACTIVATION') {
            return 'PENDING_ACTIVATION';
        }
        if ($p === 'PROVIDER_ERROR' || $p === 'INSUFFICIENT_BALANCE') {
            return 'PROVIDER_ERROR';
        }
        if ($a === 'UNAVAILABLE' || $p === 'UNSUPPORTED') {
            return 'UNAVAILABLE';
        }
        if (!$dbActive || !$configValid || !$pricingAllowed) {
            return 'UNAVAILABLE';
        }
        return 'ACTIVE';
    }

    /**
     * Evaluates the 5-gate customer visibility & purchasability check for a service/plan.
     */
    public function evaluate(array $params): array
    {
        $domain = strtolower(trim((string)($params['service_domain'] ?? '')));
        $key = trim((string)($params['service_key'] ?? ''));
        $categoryKey = isset($params['category_key']) ? trim((string)$params['category_key']) : '';
        $dbActive = array_key_exists('is_active', $params) ? (bool)$params['is_active'] : true;
        $configValid = array_key_exists('config_valid', $params) ? (bool)$params['config_valid'] : true;
        $configReason = trim((string)($params['config_reason'] ?? ''));
        $price = array_key_exists('customer_price', $params) && $params['customer_price'] !== null
            ? (float)$params['customer_price']
            : null;
        $pricingAllowed = array_key_exists('pricing_allowed', $params) ? (bool)$params['pricing_allowed'] : true;
        $pricingReason = trim((string)($params['pricing_reason'] ?? ''));
        $disabledReason = isset($params['disabled_reason']) ? (string)$params['disabled_reason'] : null;

        $blockReasons = [];

        // Check parent category gate if supplied
        if ($categoryKey !== '') {
            $catState = $this->getState('telecom_category', $categoryKey);
            if ($catState !== null) {
                $catAdmin = strtoupper((string)($catState['admin_status'] ?? 'ACTIVE'));
                $catProv = strtoupper((string)($catState['provider_status'] ?? 'AVAILABLE'));
                if ($catAdmin !== 'ACTIVE') {
                    $blockReasons[] = "Category {$categoryKey} admin status is {$catAdmin}.";
                }
                if (in_array($catProv, self::BLOCKING_PROVIDER_STATUSES, true)) {
                    $blockReasons[] = "Category {$categoryKey} provider status is {$catProv}.";
                }
            }
        }

        $state = $this->getState($domain, $key);
        $adminStatus = strtoupper((string)($state['admin_status'] ?? 'ACTIVE'));
        $providerStatus = strtoupper((string)($state['provider_status'] ?? 'AVAILABLE'));

        if ($adminStatus !== 'ACTIVE') {
            $blockReasons[] = "Admin status is {$adminStatus}" . (!empty($state['admin_reason']) ? " ({$state['admin_reason']})" : '') . '.';
        }
        if (in_array($providerStatus, self::BLOCKING_PROVIDER_STATUSES, true)) {
            $blockReasons[] = "Provider status is {$providerStatus}" . (!empty($state['last_failure_reason']) ? " ({$state['last_failure_reason']})" : '') . '.';
        }
        if (!$dbActive) {
            $blockReasons[] = 'Service is disabled in catalogue' . ($disabledReason ? " ({$disabledReason})" : '') . '.';
        }
        if (!$configValid) {
            $blockReasons[] = $configReason !== '' ? $configReason : 'Service configuration is incomplete or invalid.';
        }
        if ($price !== null && $price <= 0.0) {
            $blockReasons[] = 'Customer selling price must be greater than ₦0.00.';
            $configValid = false;
        }
        if (!$pricingAllowed) {
            $blockReasons[] = $pricingReason !== '' ? $pricingReason : 'Blocked by pricing & margin safeguard.';
        }

        $effective = $this->computeEffectiveStatus(
            $adminStatus,
            $providerStatus,
            $configValid,
            $pricingAllowed,
            $dbActive,
            $disabledReason
        );
        $allowed = empty($blockReasons) && $effective === 'ACTIVE';

        return [
            'allowed' => $allowed,
            'customer_visible' => $allowed,
            'effective_status' => $allowed ? 'ACTIVE' : ($effective === 'ACTIVE' ? 'UNAVAILABLE' : $effective),
            'admin_status' => $adminStatus,
            'provider_status' => $providerStatus,
            'block_reasons' => $blockReasons,
            'customer_message' => $allowed ? '' : self::SAFE_UNAVAILABLE_MESSAGE,
            'state' => $state,
        ];
    }

    /**
     * Central pre-debit backend guard. Stops unavailable purchases BEFORE wallet debit
     * or provider dispatch, records diagnostic event, and returns a customer-safe HTTP error.
     */
    public function enforceOrRespond(array $params, ?string $userId = null): array
    {
        $eval = $this->evaluate($params);
        if ($eval['allowed']) {
            return $eval;
        }

        $domain = strtolower(trim((string)($params['service_domain'] ?? 'unknown')));
        $key = trim((string)($params['service_key'] ?? 'unknown'));
        $reason = implode(' ', $eval['block_reasons']);

        $this->logEvent(
            $domain,
            $key,
            'PURCHASE_REJECTED',
            $eval['effective_status'],
            $eval['effective_status'],
            isset($params['provider_id']) ? (string)$params['provider_id'] : null,
            'SERVICE_UNAVAILABLE',
            substr($reason, 0, 480),
            $userId,
            null,
            ['customer_price' => $params['customer_price'] ?? null]
        );

        error_log(sprintf(
            '[ServiceAvailability BLOCKED] domain=%s key=%s status=%s user=%s reason=%s',
            $domain,
            $key,
            $eval['effective_status'],
            $userId ?? 'anon',
            $reason
        ));

        Response::error(self::SAFE_UNAVAILABLE_MESSAGE, 503, [
            'code' => 'SERVICE_UNAVAILABLE',
            'status' => $eval['effective_status'],
        ]);
        exit;
    }

    /**
     * Classifies an upstream provider error message into a structured error code & threshold.
     *
     * @return array{code:string, provider_status:string, threshold:int, permanent:bool}
     */
    public function classifyProviderFailure(string $errorMessage, int $httpStatus = 0): array
    {
        $m = strtolower($errorMessage);

        if ($httpStatus === 401 || str_contains($m, 'unauthenticated') || str_contains($m, 'invalid token') || str_contains($m, 'invalid api key')) {
            return ['code' => 'PROVIDER_AUTH_ERROR', 'provider_status' => 'PROVIDER_ERROR', 'threshold' => 2, 'permanent' => false];
        }
        if (str_contains($m, 'insufficient') && (str_contains($m, 'balance') || str_contains($m, 'fund') || str_contains($m, 'wallet'))) {
            return ['code' => 'INSUFFICIENT_PROVIDER_BALANCE', 'provider_status' => 'INSUFFICIENT_BALANCE', 'threshold' => 1, 'permanent' => false];
        }
        if (str_contains($m, 'discontinued') || str_contains($m, 'no longer available') || str_contains($m, 'plan not found') || str_contains($m, 'invalid plan')) {
            return ['code' => 'DISCONTINUED_PLAN', 'provider_status' => 'DISCONTINUED', 'threshold' => 1, 'permanent' => true];
        }
        if (str_contains($m, 'unsupported') || str_contains($m, 'not supported')) {
            return ['code' => 'UNSUPPORTED_SERVICE', 'provider_status' => 'UNSUPPORTED', 'threshold' => 1, 'permanent' => true];
        }
        if (str_contains($m, 'maintenance') || str_contains($m, 'suspended') || str_contains($m, 'not available at the moment') || str_contains($m, 'data service not available') || str_contains($m, 'service is not available') || str_contains($m, 'currently unavailable') || str_contains($m, 'temporarily unavailable')) {
            return ['code' => 'PROVIDER_MAINTENANCE', 'provider_status' => 'MAINTENANCE', 'threshold' => 1, 'permanent' => false];
        }
        if (str_contains($m, 'timed out') || str_contains($m, 'timeout') || str_contains($m, 'could not resolve') || str_contains($m, 'connection reset')) {
            // Do not permanently suspend on a single temporary network blip
            return ['code' => 'TEMPORARY_TIMEOUT', 'provider_status' => 'PROVIDER_ERROR', 'threshold' => 4, 'permanent' => false];
        }
        if (str_contains($m, 'api route failed') || str_contains($m, 'route failed') || str_contains($m, 'service unavailable') || $httpStatus >= 500) {
            return ['code' => 'UPSTREAM_ROUTE_FAILED', 'provider_status' => 'PROVIDER_ERROR', 'threshold' => 2, 'permanent' => false];
        }
        return ['code' => 'PROVIDER_FAILURE', 'provider_status' => 'PROVIDER_ERROR', 'threshold' => 3, 'permanent' => false];
    }

    /**
     * Records a provider fulfilment failure. Only suspends customer visibility once the
     * classified consecutive failure threshold is reached.
     */
    public function recordProviderFailure(
        string $domain,
        string $key,
        string $serviceName,
        string $providerId,
        string $errorMessage,
        int $httpStatus = 0
    ): void {
        try {
            $domain = strtolower(trim($domain));
            $key = trim($key);
            $cls = $this->classifyProviderFailure($errorMessage, $httpStatus);
            $existing = $this->db->fetchOne(
                "SELECT * FROM service_availability_states WHERE service_domain = ? AND service_key = ? LIMIT 1",
                [$domain, $key]
            );
            $safeReason = substr(trim($errorMessage), 0, 480);

            if (!$existing) {
                $consec = 1;
                $threshold = $cls['threshold'];
                $provStatus = $consec >= $threshold ? $cls['provider_status'] : 'DEGRADED';
                $eff = $this->computeEffectiveStatus('ACTIVE', $provStatus);
                $this->db->execute(
                    "INSERT INTO service_availability_states
                        (id, service_domain, service_key, service_name, provider_id, admin_status, provider_status, effective_status,
                         consecutive_failures, failure_threshold, total_failures, last_failure_at, last_failure_code, last_failure_reason, last_health_check_at)
                     VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, 1, NOW(), ?, ?, NOW())",
                    [self::uuid(), $domain, $key, substr($serviceName, 0, 190), $providerId, $provStatus, $eff, $consec, $threshold, $cls['code'], $safeReason]
                );
                $this->logEvent(
                    $domain,
                    $key,
                    $consec >= $threshold ? 'AUTO_SUSPENDED' : 'FAILURE_RECORDED',
                    'ACTIVE',
                    $eff,
                    $providerId,
                    $cls['code'],
                    $safeReason
                );
                if ($consec >= $threshold) {
                    $this->bumpCatalogVersion();
                } else {
                    $this->stateCache = null;
                }
                try {
                    (new AvailabilityNotificationService($this->db))->handleProviderFailure([
                        'service_domain' => $domain,
                        'service_key' => $key,
                        'service_name' => $serviceName,
                        'provider_id' => $providerId,
                        'failure_code' => $cls['code'],
                        'previous_status' => 'ACTIVE',
                        'new_status' => $eff,
                        'provider_status' => $provStatus,
                        'consecutive_failures' => $consec,
                        'failure_threshold' => $threshold,
                        'auto_suspended' => ($consec >= $threshold),
                        'reason' => $safeReason,
                    ]);
                } catch (Throwable) {
                }
                return;
            }

            $prevEff = (string)($existing['effective_status'] ?? 'ACTIVE');
            $consec = (int)($existing['consecutive_failures'] ?? 0) + 1;
            $threshold = max(1, min((int)($existing['failure_threshold'] ?? 3), $cls['threshold']));
            $newProvStatus = $consec >= $threshold ? $cls['provider_status'] : 'DEGRADED';
            $adminStat = (string)($existing['admin_status'] ?? 'ACTIVE');
            $newEff = $this->computeEffectiveStatus($adminStat, $newProvStatus);

            $this->db->execute(
                "UPDATE service_availability_states
                 SET service_name = ?, provider_id = ?, provider_status = ?, effective_status = ?,
                     consecutive_failures = ?, failure_threshold = ?, total_failures = total_failures + 1,
                     last_failure_at = NOW(), last_failure_code = ?, last_failure_reason = ?, last_health_check_at = NOW(),
                     updated_at = NOW()
                 WHERE id = ?",
                [substr($serviceName, 0, 190), $providerId, $newProvStatus, $newEff, $consec, $threshold, $cls['code'], $safeReason, $existing['id']]
            );

            $autoSuspended = ($prevEff === 'ACTIVE' && $newEff !== 'ACTIVE');
            $this->logEvent(
                $domain,
                $key,
                $autoSuspended ? 'AUTO_SUSPENDED' : 'FAILURE_RECORDED',
                $prevEff,
                $newEff,
                $providerId,
                $cls['code'],
                "Failure #{$consec}/{$threshold}: {$safeReason}"
            );

            if ($autoSuspended) {
                $this->bumpCatalogVersion();
            } else {
                $this->stateCache = null;
            }
            try {
                (new AvailabilityNotificationService($this->db))->handleProviderFailure([
                    'service_domain' => $domain,
                    'service_key' => $key,
                    'service_name' => $serviceName,
                    'provider_id' => $providerId,
                    'failure_code' => $cls['code'],
                    'previous_status' => $prevEff,
                    'new_status' => $newEff,
                    'provider_status' => $newProvStatus,
                    'consecutive_failures' => $consec,
                    'failure_threshold' => $threshold,
                    'auto_suspended' => $autoSuspended,
                    'reason' => $safeReason,
                ]);
            } catch (Throwable) {
            }
        } catch (Throwable) {
            // Never break transaction flow due to availability telemetry
        }
    }

    /**
     * Records a successful live provider fulfilment (resets consecutive failure counter).
     */
    public function recordProviderSuccess(string $domain, string $key, string $serviceName, string $providerId): void
    {
        try {
            $domain = strtolower(trim($domain));
            $key = trim($key);
            $existing = $this->db->fetchOne(
                "SELECT id, admin_status FROM service_availability_states WHERE service_domain = ? AND service_key = ? LIMIT 1",
                [$domain, $key]
            );
            if (!$existing) {
                $this->db->execute(
                    "INSERT INTO service_availability_states
                        (id, service_domain, service_key, service_name, provider_id, admin_status, provider_status, effective_status,
                         consecutive_failures, total_successes, last_success_at, last_health_check_at)
                     VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'AVAILABLE', 'ACTIVE', 0, 1, NOW(), NOW())",
                    [self::uuid(), $domain, $key, substr($serviceName, 0, 190), $providerId]
                );
            } else {
                $adminStat = (string)($existing['admin_status'] ?? 'ACTIVE');
                $eff = $this->computeEffectiveStatus($adminStat, 'AVAILABLE');
                $this->db->execute(
                    "UPDATE service_availability_states
                     SET provider_status = 'AVAILABLE', effective_status = ?, consecutive_failures = 0,
                         total_successes = total_successes + 1, last_success_at = NOW(), last_health_check_at = NOW(),
                         updated_at = NOW()
                     WHERE id = ?",
                    [$eff, $existing['id']]
                );
            }
            $this->stateCache = null;
        } catch (Throwable) {
        }
    }

    /**
     * Marks a previously failed/error service as recovered on the provider side.
     * NEVER auto-activates customer visibility — transitions to PENDING_ACTIVATION
     * so an authorized administrator must review and explicitly activate it.
     */
    public function markProviderRecovered(
        string $domain,
        string $key,
        ?array $admin = null,
        string $note = 'Provider recovery confirmed; awaiting admin activation.'
    ): array {
        $domain = strtolower(trim($domain));
        $key = trim($key);
        $existing = $this->db->fetchOne(
            "SELECT * FROM service_availability_states WHERE service_domain = ? AND service_key = ? LIMIT 1",
            [$domain, $key]
        );
        $prev = $existing ? (string)$existing['effective_status'] : 'PROVIDER_ERROR';
        $actorId = $admin ? (string)($admin['id'] ?? '') : null;
        $actorName = $admin ? (string)($admin['full_name'] ?? ($admin['email'] ?? 'Admin')) : 'Health Check';

        if (!$existing) {
            $id = self::uuid();
            $this->db->execute(
                "INSERT INTO service_availability_states
                    (id, service_domain, service_key, service_name, admin_status, provider_status, effective_status,
                     consecutive_failures, last_health_check_at, recovery_detected_at, admin_reason, updated_by, updated_by_name)
                 VALUES (?, ?, ?, ?, 'PENDING_ACTIVATION', 'AVAILABLE', 'PENDING_ACTIVATION', 0, NOW(), NOW(), ?, ?, ?)",
                [$id, $domain, $key, $key, substr($note, 0, 480), $actorId, $actorName]
            );
        } else {
            $this->db->execute(
                "UPDATE service_availability_states
                 SET admin_status = 'PENDING_ACTIVATION',
                     provider_status = 'AVAILABLE',
                     effective_status = 'PENDING_ACTIVATION',
                     consecutive_failures = 0,
                     last_health_check_at = NOW(),
                     recovery_detected_at = NOW(),
                     admin_reason = ?,
                     updated_by = ?,
                     updated_by_name = ?,
                     updated_at = NOW()
                 WHERE id = ?",
                [substr($note, 0, 480), $actorId, $actorName, $existing['id']]
            );
        }

        $this->logEvent($domain, $key, 'RECOVERY_DETECTED', $prev, 'PENDING_ACTIVATION', $existing['provider_id'] ?? null, null, $note, $actorId, $actorName);
        $this->stateCache = null;

        $stateRow = $this->db->fetchOne(
            "SELECT * FROM service_availability_states WHERE service_domain = ? AND service_key = ? LIMIT 1",
            [$domain, $key]
        ) ?: [];

        try {
            (new AvailabilityNotificationService($this->db))->handleProviderRecovered([
                'service_domain' => $domain,
                'service_key' => $key,
                'service_name' => (string)($stateRow['service_name'] ?? $key),
                'provider_id' => (string)($stateRow['provider_id'] ?? 'unknown'),
                'note' => $note,
            ]);
        } catch (Throwable) {
        }

        return $stateRow;
    }

    /**
     * Checks whether a service record passes underlying DB config, provider, and pricing
     * eligibility gates before an admin is allowed to set admin_status = ACTIVE.
     *
     * @return array{eligible:bool, service_name:string, provider_id:?string, reasons:string[]}
     */
    public function checkActivationEligibility(string $domain, string $key): array
    {
        $domain = strtolower(trim($domain));
        $key = trim($key);
        $reasons = [];
        $name = $key;
        $providerId = 'ulamadata';

        $state = $this->db->fetchOne(
            "SELECT * FROM service_availability_states WHERE service_domain = ? AND service_key = ? LIMIT 1",
            [$domain, $key]
        );
        if ($state) {
            $name = (string)$state['service_name'];
            $providerId = $state['provider_id'] ? (string)$state['provider_id'] : $providerId;
            $ps = strtoupper((string)$state['provider_status']);
            if (in_array($ps, self::BLOCKING_PROVIDER_STATUSES, true)) {
                $reasons[] = "Provider status is currently {$ps}. Confirm provider recovery first (Mark Provider Recovered) before activating.";
            }
        }

        if ($domain === 'telecom_category') {
            if ($key === 'category:data_pin') {
                $cnt = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM data_pin_denominations WHERE is_active = 1 AND available_stock > 0")['c'] ?? 0);
                if ($cnt === 0) {
                    $reasons[] = 'No active, in-stock Data PIN denominations exist (provider Data PIN GET catalogue is unsupported).';
                }
            } elseif ($key === 'category:airtime_pin') {
                $cnt = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM airtime_pin_denominations WHERE is_active = 1 AND available_stock > 0")['c'] ?? 0);
                if ($cnt === 0) {
                    $reasons[] = 'All Airtime PIN denominations are currently inactive or out of stock.';
                }
            } elseif ($key === 'category:airtime_swap') {
                $rows = $this->db->fetchAll("SELECT merchant_phone FROM airtime_swap_configs WHERE is_active = 1");
                $valid = 0;
                foreach ($rows as $r) {
                    $ph = preg_replace('/\s+/', '', (string)($r['merchant_phone'] ?? ''));
                    if ($ph !== '' && !in_array($ph, self::PLACEHOLDER_SWAP_PHONES, true)) {
                        $valid++;
                    }
                }
                if ($valid === 0) {
                    $reasons[] = 'Airtime Swap still uses placeholder merchant phone numbers (+23480X0001122). Update real merchant phones before activating.';
                }
            } elseif ($key === 'category:airtime') {
                $acfg = $this->safeguard()->readAirtimeConfig();
                if (($acfg['pricing_status'] ?? '') === 'loss_blocked') {
                    $reasons[] = 'Airtime is blocked by Pricing Safeguard due to negative net margin.';
                }
            }
        } elseif ($domain === 'airtime') {
            $acfg = $this->safeguard()->readAirtimeConfig();
            if (($acfg['pricing_status'] ?? '') === 'loss_blocked') {
                $reasons[] = 'Airtime is blocked by Pricing Safeguard due to negative net margin (' . ($acfg['net_margin_percent'] ?? 0) . '%).';
            }
        } elseif ($domain === 'telecom_plan') {
            $plan = $this->db->fetchOne("SELECT * FROM telecom_plans WHERE id = ? LIMIT 1", [$key]);
            if (!$plan) {
                $reasons[] = "Plan {$key} was not found in telecom_plans.";
            } else {
                $name = (string)$plan['name'];
                $providerId = (string)($plan['provider_id'] ?? 'ulamadata');
                if (empty($plan['provider_plan_id'])) {
                    $reasons[] = 'Missing provider_plan_id mapping.';
                }
                $dis = (string)($plan['disabled_reason'] ?? '');
                if (in_array($dis, ['legacy_placeholder', 'missing_upstream', 'price_anomaly'], true)) {
                    $reasons[] = "Plan is marked '{$dis}' by provider sync.";
                }
                $price = (float)($plan['price'] ?? 0);
                $cost = (float)($plan['wholesale_cost'] ?? 0);
                if ($price <= 0) {
                    $reasons[] = 'Customer selling price must be greater than ₦0.00.';
                }
                $ev = $this->safeguard()->evaluate([
                    'service_domain' => 'telecom_plan',
                    'service_key' => $key,
                    'service_name' => $name,
                    'provider_id' => $providerId,
                    'fulfilment_mode' => 'external',
                    'is_active' => true,
                    'customer_price' => $price,
                    'provider_cost' => $cost,
                ]);
                if (empty($ev['allowed'])) {
                    $reasons[] = $ev['admin_reason'] ?: 'Blocked by Pricing Safeguard (selling price below provider cost).';
                }
            }
        } elseif ($domain === 'cable') {
            $row = $this->db->fetchOne("SELECT * FROM cable_packages WHERE id = ? LIMIT 1", [$key]);
            if (!$row) {
                $reasons[] = 'Cable package not found.';
            } else {
                $name = (string)$row['name'];
                if ((float)$row['price'] <= 0 || (float)$row['price'] < (float)($row['wholesale_cost'] ?? 0)) {
                    $reasons[] = 'Cable package price is invalid or below wholesale cost.';
                }
            }
        } elseif ($domain === 'exam') {
            $row = $this->db->fetchOne("SELECT * FROM exam_packages WHERE id = ? LIMIT 1", [$key]);
            if (!$row) {
                $reasons[] = 'Exam package not found.';
            } else {
                $name = (string)($row['exam_name'] ?? $row['id']);
                if (empty($row['provider_plan_id'])) {
                    $reasons[] = 'Missing provider_plan_id for exam package.';
                }
                if ((float)$row['price'] <= 0 || (float)$row['price'] < (float)($row['wholesale_cost'] ?? 0)) {
                    $reasons[] = 'Exam package price is invalid or below wholesale cost.';
                }
            }
        } elseif ($domain === 'verification') {
            $row = $this->db->fetchOne("SELECT * FROM service_catalogue WHERE service_key = ? LIMIT 1", [$key]);
            if (!$row) {
                $reasons[] = 'Service not found in service_catalogue.';
            } else {
                $name = (string)$row['name'];
                $providerId = (string)($row['provider_id'] ?? '');
                if ((float)($row['selling_price'] ?? 0) <= 0) {
                    $reasons[] = 'Selling price must be greater than ₦0.00.';
                }
                $ev = $this->safeguard()->evaluate([
                    'service_domain' => 'service_catalogue',
                    'service_key' => $key,
                    'service_name' => $name,
                    'provider_id' => $providerId,
                    'fulfilment_mode' => (string)($row['fulfilment_mode'] ?? 'external'),
                    'is_active' => true,
                    'customer_price' => (float)$row['selling_price'],
                    'provider_cost' => isset($row['wholesale_cost']) ? (float)$row['wholesale_cost'] : null,
                    'internal_fulfilment_cost' => isset($row['internal_fulfilment_cost']) ? (float)$row['internal_fulfilment_cost'] : null,
                ]);
                if (empty($ev['allowed'])) {
                    $reasons[] = $ev['admin_reason'] ?: 'Blocked by Pricing Safeguard.';
                }
            }
        }

        return [
            'eligible' => empty($reasons),
            'service_name' => $name,
            'provider_id' => $providerId,
            'reasons' => $reasons,
        ];
    }

    /**
     * Updates administrative availability status for any service/plan/category.
     * Enforces full 5-gate eligibility check before allowing ACTIVE.
     */
    public function adminUpdateStatus(
        string $domain,
        string $key,
        string $newAdminStatus,
        array $admin,
        string $reason = ''
    ): array {
        $domain = strtolower(trim($domain));
        $key = trim($key);
        $newAdminStatus = strtoupper(trim($newAdminStatus));
        $reason = trim($reason);

        if ($domain === '' || $key === '') {
            throw new \InvalidArgumentException('service_domain and service_key are required.');
        }
        if (!in_array($newAdminStatus, self::ADMIN_STATUSES, true)) {
            throw new \InvalidArgumentException('Invalid admin_status. Allowed: ' . implode(', ', self::ADMIN_STATUSES));
        }

        $elig = $this->checkActivationEligibility($domain, $key);
        if ($newAdminStatus === 'ACTIVE' && !$elig['eligible']) {
            throw new \DomainException('Cannot activate service: ' . implode(' ', $elig['reasons']));
        }

        $existing = $this->db->fetchOne(
            "SELECT * FROM service_availability_states WHERE service_domain = ? AND service_key = ? LIMIT 1",
            [$domain, $key]
        );
        $prevEff = $existing ? (string)$existing['effective_status'] : 'ACTIVE';
        $provStat = $existing ? (string)$existing['provider_status'] : 'AVAILABLE';
        $newEff = $this->computeEffectiveStatus($newAdminStatus, $provStat, true, true, true);
        $actorId = (string)($admin['id'] ?? '');
        $actorName = (string)($admin['full_name'] ?? ($admin['email'] ?? 'Admin'));

        if (!$existing) {
            $this->db->execute(
                "INSERT INTO service_availability_states
                    (id, service_domain, service_key, service_name, provider_id, admin_status, provider_status, effective_status,
                     admin_reason, updated_by, updated_by_name)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [self::uuid(), $domain, $key, substr($elig['service_name'], 0, 190), $elig['provider_id'], $newAdminStatus, $provStat, $newEff, $reason !== '' ? substr($reason, 0, 480) : null, $actorId, $actorName]
            );
        } else {
            $this->db->execute(
                "UPDATE service_availability_states
                 SET admin_status = ?, effective_status = ?, admin_reason = ?,
                     updated_by = ?, updated_by_name = ?, updated_at = NOW()
                 WHERE id = ?",
                [$newAdminStatus, $newEff, $reason !== '' ? substr($reason, 0, 480) : $existing['admin_reason'], $actorId, $actorName, $existing['id']]
            );
        }

        $eventType = match ($newAdminStatus) {
            'ACTIVE' => 'ADMIN_ACTIVATED',
            'UNAVAILABLE' => 'ADMIN_DEACTIVATED',
            'SUSPENDED' => 'ADMIN_SUSPENDED',
            default => 'ADMIN_STATUS_CHANGED',
        };
        $this->logEvent($domain, $key, $eventType, $prevEff, $newEff, $elig['provider_id'], null, $reason !== '' ? $reason : "Status changed to {$newAdminStatus}", $actorId, $actorName);

        $catalogVersion = $this->bumpCatalogVersion();

        $updated = $this->db->fetchOne(
            "SELECT * FROM service_availability_states WHERE service_domain = ? AND service_key = ? LIMIT 1",
            [$domain, $key]
        );

        try {
            (new AvailabilityNotificationService($this->db))->handleAdminStatusChange([
                'service_domain' => $domain,
                'service_key' => $key,
                'service_name' => (string)($elig['service_name'] ?? ($updated['service_name'] ?? $key)),
                'provider_id' => (string)($elig['provider_id'] ?? ($updated['provider_id'] ?? 'system')),
                'previous_status' => $prevEff,
                'new_status' => $newEff,
                'new_admin_status' => $newAdminStatus,
                'reason' => $reason !== '' ? $reason : "Status changed to {$newAdminStatus}",
                'actor_id' => $actorId,
                'actor_name' => $actorName,
            ]);
        } catch (Throwable) {
        }

        return [
            'state' => $updated,
            'catalog_version' => $catalogVersion,
        ];
    }

    /**
     * Runs a read-only provider health probe (no purchases/debits).
     * If a provider-error item passes live catalogue checks, marks it PENDING_ACTIVATION
     * (never auto-activates without explicit admin approval).
     */
    public function runProviderHealthCheck(?array $admin = null): array
    {
        $checkedAt = gmdate('c');
        $providers = [];

        try {
            // 1. Telecom: UlamaData
            $prov = $this->db->fetchOne("SELECT id, base_url, api_key, is_active FROM providers WHERE id = 'ulamadata' LIMIT 1");
            $key = trim((string)($prov['api_key'] ?? ''));
            $base = preg_replace('#/api/?$#i', '', rtrim((string)($prov['base_url'] ?? 'https://www.ulamadata.ng'), '/')) ?: 'https://www.ulamadata.ng';
            if ($key === '') {
                $providers['ulamadata'] = ['online' => false, 'configured' => false, 'reason' => 'API key not configured'];
            } else {
                $t0 = microtime(true);
                $ch = curl_init($base . '/api/user');
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_TIMEOUT => 12,
                    CURLOPT_CONNECTTIMEOUT => 6,
                    CURLOPT_HTTPHEADER => ['Authorization: Token ' . $key, 'Accept: application/json'],
                    CURLOPT_SSL_VERIFYPEER => true,
                    CURLOPT_SSL_VERIFYHOST => 2,
                ]);
                $raw = curl_exec($ch);
                $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $err = curl_error($ch);
                curl_close($ch);
                $ms = (int)round((microtime(true) - $t0) * 1000);
                $json = is_string($raw) ? json_decode($raw, true) : null;
                $bal = is_array($json) ? (float)($json['wallet'] ?? ($json['balance'] ?? ($json['user']['wallet'] ?? 0))) : null;
                $online = ($code === 200 && is_array($json) && (($json['status'] ?? '') === 'success' || $bal !== null));

                $providers['ulamadata'] = [
                    'online' => $online,
                    'configured' => true,
                    'http_status' => $code,
                    'latency_ms' => $ms,
                    'wallet_balance' => $bal,
                    'low_balance_warning' => ($bal !== null && $bal < 10000.0),
                    'error' => $online ? null : ($err ?: "HTTP {$code}"),
                ];

                $this->db->execute(
                    "UPDATE service_availability_states SET last_health_check_at = NOW() WHERE provider_id = 'ulamadata'"
                );

                try {
                    (new AvailabilityNotificationService($this->db))->handleHealthCheckResult('ulamadata', $providers['ulamadata']);
                } catch (Throwable) {
                }
            }

            // 2. Telecom / Digital Utilities: VTpass
            $vtp = $this->db->fetchOne("SELECT id, is_active, (CASE WHEN api_key IS NOT NULL AND TRIM(api_key) != '' THEN 1 ELSE 0 END) AS has_key FROM providers WHERE id = 'vtpass' LIMIT 1");
            if (empty($vtp['has_key'])) {
                $providers['vtpass'] = [
                    'online' => false,
                    'configured' => false,
                    'reason' => 'API key not configured',
                ];
            } else {
                try {
                    $vtAdapter = new \HambakTech\Adapters\Telecom\VtpassAdapter($this->db);
                    $vtPing = $vtAdapter->ping();
                    $vtOnline = ($vtPing['status'] ?? '') === 'operational';
                    $providers['vtpass'] = [
                        'online' => $vtOnline,
                        'configured' => true,
                        'is_active' => !empty($vtp['is_active']),
                        'latency_ms' => $vtPing['latency_ms'] ?? null,
                        'wallet_balance' => $vtPing['balance'] ?? null,
                        'reason' => $vtPing['message'] ?? null,
                        'error' => $vtOnline ? null : ($vtPing['message'] ?? 'VTpass probe failed'),
                    ];
                    $this->db->execute("UPDATE service_availability_states SET last_health_check_at = NOW() WHERE provider_id = 'vtpass'");
                } catch (Throwable $e) {
                    $providers['vtpass'] = ['online' => false, 'configured' => true, 'error' => $e->getMessage()];
                }
            }

            // 3. Identity Providers: 2SureVerify, Veripine, TheGreenDome
            $idProbes = [
                '2sureverify' => \HambakTech\Adapters\Verification\TwoSureVerifyAdapter::class,
                'veripine' => \HambakTech\Adapters\Verification\VeripineAdapter::class,
                'thegreendome' => \HambakTech\Adapters\Verification\TheGreenDomeAdapter::class,
            ];
            foreach ($idProbes as $pid => $cls) {
                try {
                    $row = $this->db->fetchOne('SELECT id, is_active, api_key FROM providers WHERE id = :id LIMIT 1', ['id' => $pid]);
                    $hasKey = trim((string)($row['api_key'] ?? '')) !== '';
                    if (!class_exists($cls)) {
                        $providers[$pid] = ['online' => false, 'configured' => $hasKey, 'reason' => 'Adapter not loaded'];
                        continue;
                    }
                    $ad = new $cls($this->db);
                    $ping = $ad->ping();
                    $status = (string)($ping['status'] ?? 'error');
                    $isOnline = in_array($status, ['operational', 'online', 'healthy'], true);
                    $providers[$pid] = [
                        'online' => $isOnline,
                        'configured' => $status !== 'unconfigured',
                        'is_active' => !empty($row['is_active']),
                        'http_status' => $ping['http_code'] ?? ($ping['code'] ?? null),
                        'latency_ms' => $ping['latency_ms'] ?? null,
                        'wallet_balance' => $ping['balance'] ?? null,
                        'upstream_unavailable' => !empty($ping['upstream_unavailable']),
                        'failover_recommended' => !empty($ping['failover_recommended']),
                        'reason' => $ping['message'] ?? null,
                        'error' => $isOnline ? null : ($ping['message'] ?? 'Probe failed'),
                    ];
                    $this->db->execute('UPDATE service_availability_states SET last_health_check_at = NOW() WHERE provider_id = :pid', ['pid' => $pid]);
                    try {
                        (new AvailabilityNotificationService($this->db))->handleHealthCheckResult($pid, $providers[$pid]);
                    } catch (Throwable) {
                    }
                } catch (Throwable $e) {
                    $providers[$pid] = ['online' => false, 'configured' => false, 'error' => $e->getMessage()];
                }
            }

            // 4. Payment & SMS: Paystack, Termii
            $payRow = $this->db->fetchOne("SELECT id, is_active, api_key, base_url FROM providers WHERE id = 'paystack' LIMIT 1");
            $payKey = trim((string)($payRow['api_key'] ?? ''));
            if ($payKey === '') {
                $providers['paystack'] = ['online' => false, 'configured' => false, 'reason' => 'Secret key not configured'];
            } else {
                $t0 = microtime(true);
                $ch = curl_init('https://api.paystack.co/balance');
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_TIMEOUT => 10,
                    CURLOPT_CONNECTTIMEOUT => 5,
                    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $payKey, 'Accept: application/json'],
                    CURLOPT_SSL_VERIFYPEER => true,
                ]);
                $raw = curl_exec($ch);
                $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $err = curl_error($ch);
                curl_close($ch);
                $ms = (int)round((microtime(true) - $t0) * 1000);
                $json = is_string($raw) ? json_decode($raw, true) : null;
                $online = ($code === 200 && is_array($json) && !empty($json['status']));
                $providers['paystack'] = [
                    'online' => $online,
                    'configured' => true,
                    'http_status' => $code,
                    'latency_ms' => $ms,
                    'error' => $online ? null : ($err ?: "HTTP {$code}"),
                ];
            }

            $termRow = $this->db->fetchOne("SELECT id, is_active, api_key FROM providers WHERE id = 'termii' LIMIT 1");
            $termKey = trim((string)($termRow['api_key'] ?? ''));
            $providers['termii'] = [
                'online' => $termKey !== '' && !empty($termRow['is_active']),
                'configured' => $termKey !== '',
                'is_active' => !empty($termRow['is_active']),
                'reason' => $termKey !== '' ? 'Configured SMS gateway' : 'API key not configured',
            ];

            // 5. Internal Manual Fulfilment Desk
            $pendingManualCount = 0;
            foreach (['printing_orders', 'modification_requests', 'enrolment_orders', 'additional_service_orders'] as $tbl) {
                try {
                    $c = $this->db->fetchOne("SELECT COUNT(*) AS c FROM {$tbl} WHERE fulfilment_mode = 'internal_manual' AND status IN ('pending','processing','in_review')");
                    $pendingManualCount += (int)($c['c'] ?? 0);
                } catch (Throwable) {
                }
            }
            $providers['hambak_manual'] = [
                'online' => true,
                'configured' => true,
                'is_active' => true,
                'latency_ms' => 1,
                'active_queue_count' => $pendingManualCount,
                'reason' => 'HAMBAK MANUAL internal desk is operational.',
            ];
        } catch (Throwable $e) {
            $providers['error'] = $e->getMessage();
        }

        $this->logEvent(
            'system',
            'provider_health_check',
            'HEALTH_CHECK',
            null,
            null,
            'all_providers',
            null,
            'Manual/scheduled read-only provider health check executed across all providers and manual desk.',
            $admin ? (string)($admin['id'] ?? '') : null,
            $admin ? (string)($admin['full_name'] ?? 'Admin') : 'System',
            $providers
        );

        return [
            'checked_at' => $checkedAt,
            'providers' => $providers,
            'note' => 'Health checks never auto-reactivate failed services. Recovered routes require explicit administrator activation.',
        ];
    }

    /**
     * Returns customer-safe availability summary for dashboard/PWA filtering.
     * Exposes ZERO provider names, costs, error details, or internal reasons.
     */
    public function getPublicSummary(): array
    {
        $catalogVer = $this->getCatalogVersion();
        $cacheDir = rtrim(sys_get_temp_dir(), '/\\') . '/hambak_schema_stamps';
        $cacheFile = $cacheDir . '/public_summary_' . md5($catalogVer) . '.json';
        $cacheMtime = @filemtime($cacheFile);
        if ($cacheMtime !== false && (time() - $cacheMtime) < 60) {
            $raw = @file_get_contents($cacheFile);
            if ($raw !== false) {
                $decoded = json_decode($raw, true);
                if (is_array($decoded) && ($decoded['catalog_version'] ?? null) === $catalogVer) {
                    return $decoded;
                }
            }
        }

        $acfg = $this->safeguard()->readAirtimeConfig();
        $airtimePriceOk = ($acfg['pricing_status'] ?? '') !== 'loss_blocked';

        $activeAirtimeNets = [];
        foreach (['MTN', 'AIRTEL', 'GLO', '9MOBILE'] as $net) {
            $ev = $this->evaluate([
                'service_domain' => 'airtime',
                'service_key' => 'airtime:' . $net,
                'category_key' => 'category:airtime',
                'pricing_allowed' => $airtimePriceOk,
            ]);
            if ($ev['allowed']) {
                $activeAirtimeNets[] = $net;
            }
        }

        // Count live available items per telecom category
        $blockedPlanIds = $this->safeguard()->getBlockedTelecomPlanIds();
        $plans = $this->db->fetchAll("SELECT id, network, price, is_active, disabled_reason FROM telecom_plans WHERE is_active = 1");
        $dataNets = [];
        $activeDataCount = 0;
        foreach ($plans as $p) {
            $pid = (string)$p['id'];
            if (isset($blockedPlanIds[$pid])) {
                continue;
            }
            $ev = $this->evaluate([
                'service_domain' => 'telecom_plan',
                'service_key' => $pid,
                'category_key' => 'category:data',
                'is_active' => true,
                'customer_price' => (float)$p['price'],
                'disabled_reason' => $p['disabled_reason'] ?? null,
            ]);
            if ($ev['allowed']) {
                $activeDataCount++;
                $n = strtoupper((string)$p['network']);
                $dataNets[$n] = true;
            }
        }

        $apinCount = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM airtime_pin_denominations WHERE is_active = 1 AND available_stock > 0")['c'] ?? 0);
        $dpinCount = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM data_pin_denominations WHERE is_active = 1 AND available_stock > 0")['c'] ?? 0);
        $cableCount = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM cable_packages WHERE is_active = 1 AND price > 0 AND price >= wholesale_cost")['c'] ?? 0);
        $elecCount = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM electricity_discos WHERE is_active = 1")['c'] ?? 0);
        $examCount = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM exam_packages WHERE is_active = 1 AND provider_plan_id IS NOT NULL AND price > 0 AND price >= wholesale_cost")['c'] ?? 0);

        $swapRows = $this->db->fetchAll("SELECT merchant_phone FROM airtime_swap_configs WHERE is_active = 1");
        $validSwap = 0;
        foreach ($swapRows as $sr) {
            $ph = preg_replace('/\s+/', '', (string)($sr['merchant_phone'] ?? ''));
            if ($ph !== '' && !in_array($ph, self::PLACEHOLDER_SWAP_PHONES, true)) {
                $validSwap++;
            }
        }

        $catChecks = [
            'airtime' => count($activeAirtimeNets) > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:airtime', 'pricing_allowed' => $airtimePriceOk])['allowed'],
            'data' => $activeDataCount > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:data'])['allowed'],
            'airtime_pin' => $apinCount > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:airtime_pin', 'config_valid' => $apinCount > 0])['allowed'],
            'data_pin' => $dpinCount > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:data_pin', 'config_valid' => $dpinCount > 0])['allowed'],
            'airtime_swap' => $validSwap > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:airtime_swap', 'config_valid' => $validSwap > 0])['allowed'],
            'cable' => $cableCount > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:cable'])['allowed'],
            'electricity' => $elecCount > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:electricity'])['allowed'],
            'exam' => $examCount > 0 && $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:exam'])['allowed'],
            'bulksms' => $this->evaluate(['service_domain' => 'telecom_category', 'service_key' => 'category:bulksms'])['allowed'],
        ];

        $availableCategories = array_keys(array_filter($catChecks));

        $summary = [
            'catalog_version' => $catalogVer,
            'telecom_categories' => $catChecks,
            'available_telecom_categories' => $availableCategories,
            'available_airtime_networks' => $activeAirtimeNets,
            'available_data_networks' => array_values(array_keys($dataNets)),
            'active_counts' => [
                'data_plans' => $activeDataCount,
                'cable_packages' => $cableCount,
                'electricity_discos' => $elecCount,
                'exam_packages' => $examCount,
                'airtime_pins' => $apinCount,
                'data_pins' => $dpinCount,
            ],
        ];
        if (!is_dir($cacheDir)) {
            @mkdir($cacheDir, 0700, true);
        }
        @file_put_contents($cacheFile, json_encode($summary, JSON_UNESCAPED_UNICODE), LOCK_EX);
        return $summary;
    }

    /**
     * Full admin inventory across all service domains with counts for the 6 admin buckets:
     *   available (ACTIVE), unavailable (UNAVAILABLE), suspended (SUSPENDED + MAINTENANCE),
     *   provider_error (PROVIDER_ERROR), pending_activation (PENDING_ACTIVATION), discontinued (DISCONTINUED).
     */
    public function getAdminOverview(array $filters = []): array
    {
        $bucketFilter = strtolower(trim((string)($filters['bucket'] ?? 'all')));
        $domainFilter = strtolower(trim((string)($filters['domain'] ?? 'all')));
        $search = strtolower(trim((string)($filters['search'] ?? '')));

        $items = [];
        $acfg = $this->safeguard()->readAirtimeConfig();
        $airtimePriceOk = ($acfg['pricing_status'] ?? '') !== 'loss_blocked';
        $blockedPlanIds = $this->safeguard()->getBlockedTelecomPlanIds();

        // 1. Telecom Categories
        $catMeta = [
            'category:airtime' => ['Airtime Top-Up (VTU)', 'ulamadata'],
            'category:data' => ['Data Bundles', 'ulamadata'],
            'category:cable' => ['Cable TV Subscriptions', 'ulamadata'],
            'category:electricity' => ['Electricity Bill Payment', 'ulamadata'],
            'category:exam' => ['Examination PINs', 'ulamadata'],
            'category:bulksms' => ['Bulk SMS', 'ulamadata'],
            'category:airtime_pin' => ['Airtime PINs (Recharge Cards)', 'ulamadata'],
            'category:data_pin' => ['Data PINs (Printable Cards)', 'ulamadata'],
            'category:airtime_swap' => ['Airtime Swap (Airtime to Cash)', 'hambak_manual'],
        ];
        $apinInStock = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM airtime_pin_denominations WHERE is_active = 1 AND available_stock > 0")['c'] ?? 0);
        $dpinInStock = (int)($this->db->fetchOne("SELECT COUNT(*) AS c FROM data_pin_denominations WHERE is_active = 1 AND available_stock > 0")['c'] ?? 0);
        $swapRows = $this->db->fetchAll("SELECT merchant_phone FROM airtime_swap_configs WHERE is_active = 1");
        $validSwap = 0;
        foreach ($swapRows as $sr) {
            $ph = preg_replace('/\s+/', '', (string)($sr['merchant_phone'] ?? ''));
            if ($ph !== '' && !in_array($ph, self::PLACEHOLDER_SWAP_PHONES, true)) $validSwap++;
        }

        foreach ($catMeta as $ck => [$cname, $cprov]) {
            $cfgOk = true; $cfgWhy = '';
            if ($ck === 'category:airtime_pin' && $apinInStock === 0) { $cfgOk = false; $cfgWhy = '0 in-stock active denominations'; }
            if ($ck === 'category:data_pin' && $dpinInStock === 0) { $cfgOk = false; $cfgWhy = 'Provider Data PIN GET catalogue unsupported (HTTP 401)'; }
            if ($ck === 'category:airtime_swap' && $validSwap === 0) { $cfgOk = false; $cfgWhy = 'Placeholder merchant phone numbers detected'; }
            $pOk = ($ck === 'category:airtime') ? $airtimePriceOk : true;
            $items[] = $this->buildAdminItem('telecom_category', $ck, $cname, $cprov, null, null, true, $cfgOk, $cfgWhy, $pOk, $pOk ? '' : 'Negative airtime margin', null, null);
        }

        // 2. Airtime Networks
        foreach (['MTN', 'AIRTEL', 'GLO', '9MOBILE'] as $net) {
            $items[] = $this->buildAdminItem(
                'airtime',
                'airtime:' . $net,
                "{$net} VTU Airtime",
                'ulamadata',
                (float)$acfg['sample_100_charge'],
                (float)$acfg['sample_100_cost'],
                true,
                true,
                '',
                $airtimePriceOk,
                $airtimePriceOk ? '' : "Negative margin ({$acfg['net_margin_percent']}%)",
                null,
                'category:airtime'
            );
        }

        // 3. Data Plans (all preserved rows in telecom_plans, incl. 181, 221, 222, 245, 247)
        $plans = $this->db->fetchAll("SELECT id, provider_plan_id, network, plan_type, name, size, validity, price, wholesale_cost, is_active, disabled_reason, provider_id FROM telecom_plans ORDER BY network ASC, price ASC");
        foreach ($plans as $p) {
            $pid = (string)$p['id'];
            $price = (float)$p['price'];
            $cost = (float)$p['wholesale_cost'];
            $lossBlocked = isset($blockedPlanIds[$pid]) || ($cost > 0 && $price < $cost);
            $dis = $p['disabled_reason'] ? (string)$p['disabled_reason'] : null;
            $cfgOk = !empty($p['provider_plan_id']) && $price > 0 && !in_array($dis, ['legacy_placeholder', 'missing_upstream', 'price_anomaly'], true);
            $cfgWhy = '';
            if (empty($p['provider_plan_id'])) $cfgWhy = 'Missing provider_plan_id';
            elseif ($dis) $cfgWhy = "Sync reason: {$dis}";
            $items[] = $this->buildAdminItem(
                'telecom_plan',
                $pid,
                (string)$p['name'],
                (string)($p['provider_id'] ?: 'ulamadata'),
                $price,
                $cost,
                (bool)$p['is_active'],
                $cfgOk,
                $cfgWhy,
                !$lossBlocked,
                $lossBlocked ? sprintf('Negative margin (₦%.2f < cost ₦%.2f)', $price, $cost) : '',
                $dis,
                'category:data',
                ['network' => $p['network'], 'plan_type' => $p['plan_type'], 'provider_plan_id' => $p['provider_plan_id']]
            );
        }

        // 4. Exam Packages
        try {
            $exams = $this->db->fetchAll("SELECT id, exam_name, provider_plan_id, price, wholesale_cost, is_active FROM exam_packages ORDER BY exam_name ASC");
            foreach ($exams as $ex) {
                $price = (float)$ex['price'];
                $cost = (float)($ex['wholesale_cost'] ?? 0);
                $hasPid = !empty($ex['provider_plan_id']);
                $items[] = $this->buildAdminItem(
                    'exam',
                    (string)$ex['id'],
                    (string)$ex['exam_name'] . ' Exam PIN',
                    'ulamadata',
                    $price,
                    $cost,
                    (bool)$ex['is_active'],
                    $hasPid,
                    $hasPid ? '' : 'Missing provider_plan_id (legacy row)',
                    $price >= $cost,
                    $price < $cost ? 'Below wholesale cost' : '',
                    $hasPid ? null : 'legacy_placeholder',
                    'category:exam',
                    ['provider_plan_id' => $ex['provider_plan_id']]
                );
            }
        } catch (Throwable) {
        }

        // 5. Electricity Discos
        try {
            $discos = $this->db->fetchAll("SELECT id, name, code, is_active FROM electricity_discos ORDER BY name ASC");
            foreach ($discos as $dc) {
                $items[] = $this->buildAdminItem(
                    'electricity',
                    (string)$dc['id'],
                    (string)$dc['name'],
                    'ulamadata',
                    null,
                    null,
                    (bool)$dc['is_active'],
                    true,
                    '',
                    true,
                    '',
                    null,
                    'category:electricity'
                );
            }
        } catch (Throwable) {
        }

        // 6. Cable TV Packages (summary rows for unavailable + active)
        try {
            $cables = $this->db->fetchAll("SELECT id, provider, provider_plan_id, name, price, wholesale_cost, is_active FROM cable_packages ORDER BY provider ASC, price ASC");
            foreach ($cables as $cb) {
                $price = (float)$cb['price'];
                $cost = (float)($cb['wholesale_cost'] ?? 0);
                $items[] = $this->buildAdminItem(
                    'cable',
                    (string)$cb['id'],
                    strtoupper((string)$cb['provider']) . ' — ' . (string)$cb['name'],
                    'ulamadata',
                    $price,
                    $cost,
                    (bool)$cb['is_active'],
                    !empty($cb['provider_plan_id']) || (bool)$cb['is_active'],
                    empty($cb['provider_plan_id']) ? 'Missing provider_plan_id' : '',
                    $price >= $cost,
                    $price < $cost ? 'Below wholesale cost' : '',
                    null,
                    'category:cable'
                );
            }
        } catch (Throwable) {
        }

        // 7. NIN / BVN / Identity & Other Services (service_catalogue)
        try {
            $svcs = $this->db->fetchAll("SELECT service_key, name, provider_id, selling_price, wholesale_cost, internal_fulfilment_cost, fulfilment_mode, is_active FROM service_catalogue ORDER BY name ASC");
            foreach ($svcs as $sv) {
                $price = (float)($sv['selling_price'] ?? 0);
                $isManual = in_array(strtolower((string)($sv['fulfilment_mode'] ?? '')), ['internal_manual', 'hambak_manual', 'manual'], true);
                $cost = $isManual ? (float)($sv['internal_fulfilment_cost'] ?? 0) : (float)($sv['wholesale_cost'] ?? 0);
                $pOk = ($cost <= 0 || $price >= $cost);
                $items[] = $this->buildAdminItem(
                    'verification',
                    (string)$sv['service_key'],
                    (string)$sv['name'],
                    (string)($sv['provider_id'] ?: ($isManual ? 'hambak_manual' : '2sureverify')),
                    $price,
                    $cost,
                    (bool)$sv['is_active'],
                    $price > 0,
                    $price <= 0 ? 'Invalid selling price' : '',
                    $pOk,
                    $pOk ? '' : 'Below cost',
                    null,
                    null,
                    ['fulfilment_mode' => $sv['fulfilment_mode'] ?? 'provider_instant']
                );
            }
        } catch (Throwable) {
        }

        // Compute bucket counts across full unfiltered inventory
        $counts = [
            'total' => count($items),
            'available' => 0,
            'unavailable' => 0,
            'suspended' => 0,
            'provider_error' => 0,
            'pending_activation' => 0,
            'discontinued' => 0,
        ];
        foreach ($items as $it) {
            $b = $it['bucket'];
            if (isset($counts[$b])) {
                $counts[$b]++;
            }
        }

        // Apply filters
        $filtered = array_values(array_filter($items, function (array $it) use ($bucketFilter, $domainFilter, $search): bool {
            if ($bucketFilter !== '' && $bucketFilter !== 'all' && $it['bucket'] !== $bucketFilter) {
                return false;
            }
            if ($domainFilter !== '' && $domainFilter !== 'all' && $it['service_domain'] !== $domainFilter) {
                return false;
            }
            if ($search !== '') {
                $hay = strtolower($it['service_name'] . ' ' . $it['service_key'] . ' ' . $it['service_domain'] . ' ' . ($it['provider_id'] ?? '') . ' ' . implode(' ', $it['block_reasons']));
                if (!str_contains($hay, $search)) {
                    return false;
                }
            }
            return true;
        }));

        // Prioritize non-active / actionable rows first when viewing "all"
        if ($bucketFilter === 'all' || $bucketFilter === '') {
            $prio = ['provider_error' => 0, 'pending_activation' => 1, 'suspended' => 2, 'unavailable' => 3, 'discontinued' => 4, 'available' => 5];
            usort($filtered, fn($a, $b) => ($prio[$a['bucket']] ?? 9) <=> ($prio[$b['bucket']] ?? 9));
        }

        $recentEvents = [];
        try {
            $recentEvents = $this->db->fetchAll(
                "SELECT * FROM service_availability_events ORDER BY created_at DESC LIMIT 30"
            );
        } catch (Throwable) {
        }

        return [
            'catalog_version' => $this->getCatalogVersion(),
            'counts' => $counts,
            'total_filtered' => count($filtered),
            'items' => array_slice($filtered, 0, 250),
            'recent_events' => $recentEvents,
            'monitor_status' => $this->getUlamadataMonitorStatus(),
            'priority_watch' => [
                'locked_loss_plans' => ['plan_ud_181', 'plan_ud_245', 'plan_ud_221', 'plan_ud_222'],
                'monitored_route_errors' => ['plan_ud_247'],
            ],
        ];
    }

    private function buildAdminItem(
        string $domain,
        string $key,
        string $name,
        ?string $providerId,
        ?float $price,
        ?float $cost,
        bool $dbActive,
        bool $configValid,
        string $configReason,
        bool $pricingAllowed,
        string $pricingReason,
        ?string $disabledReason,
        ?string $categoryKey,
        array $extra = []
    ): array {
        $ev = $this->evaluate([
            'service_domain' => $domain,
            'service_key' => $key,
            'category_key' => $categoryKey ?? '',
            'is_active' => $dbActive,
            'config_valid' => $configValid,
            'config_reason' => $configReason,
            'customer_price' => $price,
            'pricing_allowed' => $pricingAllowed,
            'pricing_reason' => $pricingReason,
            'disabled_reason' => $disabledReason,
        ]);
        $st = $ev['state'];
        $eff = $ev['effective_status'];

        $bucket = match ($eff) {
            'ACTIVE' => 'available',
            'PROVIDER_ERROR' => 'provider_error',
            'PENDING_ACTIVATION' => 'pending_activation',
            'SUSPENDED', 'MAINTENANCE' => 'suspended',
            'DISCONTINUED' => 'discontinued',
            default => 'unavailable',
        };

        $canActivate = $configValid && $pricingAllowed && $dbActive
            && !in_array($ev['provider_status'], self::BLOCKING_PROVIDER_STATUSES, true);

        return array_merge([
            'service_domain' => $domain,
            'service_key' => $key,
            'service_name' => $name,
            'provider_id' => $providerId,
            'customer_price' => $price !== null ? round($price, 2) : null,
            'provider_cost' => $cost !== null ? round($cost, 2) : null,
            'margin' => ($price !== null && $cost !== null) ? round($price - $cost, 2) : null,
            'db_active' => $dbActive,
            'admin_status' => $ev['admin_status'],
            'provider_status' => $ev['provider_status'],
            'effective_status' => $eff,
            'bucket' => $bucket,
            'customer_visible' => $ev['customer_visible'],
            'can_activate' => $canActivate,
            'pricing_allowed' => $pricingAllowed,
            'config_valid' => $configValid,
            'block_reasons' => $ev['block_reasons'],
            'consecutive_failures' => (int)($st['consecutive_failures'] ?? 0),
            'failure_threshold' => (int)($st['failure_threshold'] ?? 3),
            'total_failures' => (int)($st['total_failures'] ?? 0),
            'total_successes' => (int)($st['total_successes'] ?? 0),
            'last_failure_at' => $st['last_failure_at'] ?? null,
            'last_failure_code' => $st['last_failure_code'] ?? null,
            'last_failure_reason' => $st['last_failure_reason'] ?? null,
            'last_success_at' => $st['last_success_at'] ?? null,
            'last_health_check_at' => $st['last_health_check_at'] ?? null,
            'recovery_detected_at' => $st['recovery_detected_at'] ?? null,
            'admin_reason' => $st['admin_reason'] ?? null,
            'updated_by_name' => $st['updated_by_name'] ?? null,
            'updated_at' => $st['updated_at'] ?? null,
        ], $extra);
    }

    public function getServiceEvents(string $domain, string $key, int $limit = 40): array
    {
        $limit = max(1, min(100, $limit));
        return $this->db->fetchAll(
            "SELECT * FROM service_availability_events
             WHERE service_domain = ? AND service_key = ?
             ORDER BY created_at DESC LIMIT {$limit}",
            [strtolower(trim($domain)), trim($key)]
        );
    }

    public function logEvent(
        string $domain,
        string $key,
        string $eventType,
        ?string $prevStatus,
        ?string $newStatus,
        ?string $providerId = null,
        ?string $errorCode = null,
        ?string $reason = null,
        ?string $actorId = null,
        ?string $actorName = null,
        ?array $metadata = null
    ): void {
        try {
            $this->db->execute(
                "INSERT INTO service_availability_events
                    (id, service_domain, service_key, event_type, previous_status, new_status,
                     provider_id, error_code, reason, actor_id, actor_name, metadata)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    self::uuid(),
                    strtolower(trim($domain)),
                    trim($key),
                    $eventType,
                    $prevStatus,
                    $newStatus,
                    $providerId,
                    $errorCode,
                    $reason !== null ? substr($reason, 0, 495) : null,
                    $actorId,
                    $actorName,
                    $metadata !== null ? json_encode($metadata) : null,
                ]
            );
        } catch (Throwable) {
        }
    }

    /**
     * Reads persisted automated Ulamadata monitoring telemetry plus pending reconciliation count.
     */
    public function getUlamadataMonitorStatus(): array
    {
        $status = [
            'provider_id' => 'ulamadata',
            'provider_health' => 'UNKNOWN',
            'last_synced_at' => null,
            'last_attempt_at' => null,
            'next_scheduled_at' => null,
            'cron_stale' => true,
            'newly_discovered' => 0,
            'updated_prices' => 0,
            'auto_disabled' => 0,
            'auto_reactivated' => 0,
            'below_cost_paused' => 0,
            'missing_upstream' => 0,
            'pending_reconciliation' => 0,
            'wallet_balance' => null,
            'last_error' => null,
            'categories' => [],
        ];
        try {
            $row = $this->db->fetchOne("SELECT setting_value FROM system_settings WHERE setting_key = 'ulamadata_monitor_status' LIMIT 1");
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    $status = array_merge($status, $decoded);
                }
            }
        } catch (Throwable) {
        }
        try {
            $pend = $this->db->fetchOne("SELECT COUNT(*) AS c FROM telecom_orders WHERE status = 'pending'");
            $status['pending_reconciliation'] = (int)($pend['c'] ?? 0);
        } catch (Throwable) {
        }
        $lastSyncTs = !empty($status['last_synced_at']) ? (int)strtotime((string)$status['last_synced_at']) : 0;
        $status['cron_stale'] = ($lastSyncTs <= 0) || ((time() - $lastSyncTs) > 1800);
        return $status;
    }

    /**
     * Automated Ulamadata catalogue monitor & availability reconciler.
     * - Checks provider reachability FIRST so outages/timeouts NEVER wipe the catalogue.
     * - Runs idempotent catalogue syncs preserving admin prices & admin_disabled restrictions.
     * - Auto-disables confirmed missing/below-cost/anomalous packages and logs events.
     * - Auto-reactivates eligible sync_disabled packages once confirmed back & profitable.
     */
    public function syncUlamadataAvailability(?array $actor = null): array
    {
        $startedAt = gmdate('c');
        $nextAt = gmdate('c', time() + 600);
        $actorId = $actor ? (string)($actor['id'] ?? '') : null;
        $actorName = $actor ? (string)($actor['full_name'] ?? ($actor['email'] ?? 'Admin')) : 'AutoMonitor';

        $adapter = new \HambakTech\Adapters\Telecom\UlamaDataAdapter();
        if (!$adapter->hasCredentials()) {
            return $this->persistMonitorStatus([
                'provider_health' => 'UNCONFIGURED',
                'last_attempt_at' => $startedAt,
                'next_scheduled_at' => $nextAt,
                'last_error' => 'Ulamadata API credentials are not configured.',
            ]);
        }

        // 1. Pre-flight provider reachability check (guards against wiping catalogue during outage)
        $ping = $adapter->ping();
        $walletBalance = null;
        try {
            $bal = $adapter->checkBalance();
            $walletBalance = isset($bal['balance']) ? (float)$bal['balance'] : null;
        } catch (Throwable $e) {
            $errMsg = $e->getMessage();
            $isAuthErr = str_contains(strtolower($errMsg), '401') || str_contains(strtolower($errMsg), 'unauthenticated') || str_contains(strtolower($errMsg), 'auth');
            $health = $isAuthErr ? 'PROVIDER_OUTAGE' : 'TEMPORARILY_UNVERIFIED';
            $this->logEvent('system', 'ulamadata_monitor', 'MONITOR_OUTAGE_GUARD', null, $health, 'ulamadata', $health, "Catalogue sync skipped to prevent false deactivation: {$errMsg}", $actorId, $actorName);
            return $this->persistMonitorStatus([
                'provider_health' => $health,
                'last_attempt_at' => $startedAt,
                'next_scheduled_at' => $nextAt,
                'last_error' => substr($errMsg, 0, 300),
                'skipped_due_to_outage' => true,
            ]);
        }

        if (($ping['status'] ?? '') !== 'operational' && $walletBalance === null) {
            return $this->persistMonitorStatus([
                'provider_health' => 'PROVIDER_OUTAGE',
                'last_attempt_at' => $startedAt,
                'next_scheduled_at' => $nextAt,
                'last_error' => 'Ulamadata reachability check did not confirm operational status.',
                'skipped_due_to_outage' => true,
            ]);
        }

        // 2. Snapshot current data plan states to detect transitions & protect admin overrides
        $beforePlans = [];
        try {
            foreach ($this->db->fetchAll("SELECT id, is_active, wholesale_cost, price, disabled_reason FROM telecom_plans WHERE id LIKE 'plan_ud_%' OR provider_id = 'ulamadata'") as $r) {
                $beforePlans[(string)$r['id']] = $r;
            }
        } catch (Throwable) {
        }

        $categories = [];
        $newlyDiscovered = 0;
        $updatedPrices = 0;
        $autoDisabled = 0;
        $autoReactivated = 0;
        $belowCostPaused = 0;
        $missingUpstream = 0;
        $errors = [];

        // 3. Idempotent sync across all officially supported read endpoints
        try {
            $dataRes = $adapter->syncLivePlans(false);
            $categories['data'] = $dataRes;
            $newlyDiscovered += (int)($dataRes['inserted_count'] ?? 0);
            $belowCostPaused += (int)($dataRes['below_cost_locked_disabled'] ?? 0);
            $missingUpstream += (int)($dataRes['missing_upstream_count'] ?? 0);
        } catch (Throwable $e) {
            $errors['data'] = substr($e->getMessage(), 0, 240);
        }

        try {
            $cabRes = $adapter->syncCablePackages(false);
            $categories['cable'] = $cabRes;
            $newlyDiscovered += (int)($cabRes['inserted_count'] ?? 0);
        } catch (Throwable $e) {
            $errors['cable'] = substr($e->getMessage(), 0, 240);
        }

        try {
            $eleRes = $adapter->syncElectricityDiscos();
            $categories['electricity'] = $eleRes;
            $newlyDiscovered += (int)($eleRes['inserted_count'] ?? 0);
        } catch (Throwable $e) {
            $errors['electricity'] = substr($e->getMessage(), 0, 240);
        }

        try {
            $examRes = $adapter->syncExamPackages(false);
            $categories['exam'] = $examRes;
            $newlyDiscovered += (int)($examRes['inserted_count'] ?? 0);
        } catch (Throwable $e) {
            $errors['exam'] = substr($e->getMessage(), 0, 240);
        }

        try {
            $pinRes = $adapter->syncAirtimePinCatalogue(false);
            $categories['airtime_pin'] = $pinRes;
        } catch (Throwable $e) {
            $errors['airtime_pin'] = substr($e->getMessage(), 0, 240);
        }

        // 4. Detect exact per-plan transitions (price drift, auto-disable, auto-reactivate)
        try {
            $afterPlans = $this->db->fetchAll("SELECT id, name, is_active, wholesale_cost, price, disabled_reason FROM telecom_plans WHERE id LIKE 'plan_ud_%' OR provider_id = 'ulamadata'");
            foreach ($afterPlans as $ap) {
                $id = (string)$ap['id'];
                $prev = $beforePlans[$id] ?? null;
                $wasActive = $prev ? ((int)$prev['is_active'] === 1) : false;
                $isActive = ((int)$ap['is_active'] === 1);
                $prevCost = $prev ? round((float)$prev['wholesale_cost'], 2) : null;
                $newCost = round((float)$ap['wholesale_cost'], 2);
                $sell = round((float)$ap['price'], 2);
                $disReason = (string)($ap['disabled_reason'] ?? '');

                if ($prev !== null && $prevCost !== null && abs($newCost - $prevCost) >= 0.01) {
                    $updatedPrices++;
                    $this->logEvent('telecom_plan', $id, 'PRICE_UPDATED', $wasActive ? 'ACTIVE' : 'UNAVAILABLE', $isActive ? 'ACTIVE' : 'PRICE_REVIEW', 'ulamadata', null, sprintf('Provider cost changed ₦%.2f → ₦%.2f (sell ₦%.2f)', $prevCost, $newCost, $sell), $actorId, $actorName);
                }
                if ($prev !== null && $wasActive && !$isActive && $disReason !== 'admin_disabled') {
                    $autoDisabled++;
                    $this->logEvent('telecom_plan', $id, 'AUTO_DISABLED', 'ACTIVE', 'UNAVAILABLE', 'ulamadata', $disReason ?: 'MISSING_UPSTREAM', "Automatically disabled: {$disReason}", $actorId, $actorName);
                } elseif ($prev !== null && !$wasActive && $isActive && $prev['disabled_reason'] !== 'admin_disabled' && $sell >= $newCost && $sell > 0) {
                    $autoReactivated++;
                    $this->logEvent('telecom_plan', $id, 'AUTO_REACTIVATED', 'UNAVAILABLE', 'ACTIVE', 'ulamadata', null, 'Verified back upstream with valid mapping and positive margin; automatically reactivated.', $actorId, $actorName);
                }
            }
        } catch (Throwable) {
        }

        if ($autoDisabled > 0 || $autoReactivated > 0 || $newlyDiscovered > 0) {
            $this->bumpCatalogVersion();
        }

        // Update cached provider wallet balance
        if ($walletBalance !== null) {
            try {
                $this->db->execute("UPDATE providers SET balance = ?, updated_at = NOW() WHERE id = 'ulamadata'", [$walletBalance]);
            } catch (Throwable) {
            }
        }

        $summary = [
            'provider_health' => empty($errors) ? 'AVAILABLE' : 'DEGRADED',
            'last_synced_at' => gmdate('c'),
            'last_attempt_at' => $startedAt,
            'next_scheduled_at' => $nextAt,
            'newly_discovered' => $newlyDiscovered,
            'updated_prices' => $updatedPrices,
            'auto_disabled' => $autoDisabled,
            'auto_reactivated' => $autoReactivated,
            'below_cost_paused' => $belowCostPaused,
            'missing_upstream' => $missingUpstream,
            'wallet_balance' => $walletBalance,
            'last_error' => empty($errors) ? null : json_encode($errors),
            'categories' => array_map(static fn($v) => is_array($v) ? [
                'synced_count' => $v['synced_count'] ?? null,
                'inserted_count' => $v['inserted_count'] ?? null,
                'updated_count' => $v['updated_count'] ?? null,
                'missing_upstream_count' => $v['missing_upstream_count'] ?? null,
                'below_cost_locked_disabled' => $v['below_cost_locked_disabled'] ?? null,
            ] : $v, $categories),
        ];

        $this->logEvent('system', 'ulamadata_monitor', 'AUTO_MONITOR_SYNC', null, $summary['provider_health'], 'ulamadata', null, "Automated sync completed: +{$newlyDiscovered} new, {$updatedPrices} price changes, {$autoDisabled} disabled, {$autoReactivated} reactivated.", $actorId, $actorName, $summary);

        return $this->persistMonitorStatus($summary);
    }

    private function persistMonitorStatus(array $data): array
    {
        $merged = array_merge($this->getUlamadataMonitorStatus(), $data);
        $json = json_encode($merged, JSON_UNESCAPED_SLASHES);
        try {
            $this->db->execute(
                "INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES ('set_ulamadata_monitor_status', 'ulamadata_monitor_status', ?, 'telecom', 'Automated Ulamadata availability monitor telemetry', NOW())
                 ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()",
                [$json]
            );
        } catch (Throwable) {
        }
        return $merged;
    }
}
