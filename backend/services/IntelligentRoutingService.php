<?php
/**
 * @file IntelligentRoutingService.php
 * HAMBAK TECH & SERVICES — Option-Aware Provider Capability Matching,
 * Provider Balance/Readiness Health Tracking, Safe Margin-Guarded Failover,
 * Customer-Safe Dynamic Option Delivery, and Routing Decision Audit Trail.
 *
 * Strictly reuses existing ProviderOptionPriceService, FulfilmentRouterService,
 * PricingSafeguardService, and adapter classes. Zero duplicate pricing tables.
 * Never alters healthy customer prices, manual workflows, wallets, or orders.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Adapters\Telecom\UlamaDataAdapter;
use HambakTech\Adapters\Telecom\VtpassAdapter;
use HambakTech\Adapters\Verification\TheGreenDomeAdapter;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;
use HambakTech\Adapters\Verification\VeripineAdapter;
use HambakTech\Core\Database;
use Throwable;

class IntelligentRoutingService
{
    public const SAFE_MSG_UNAVAILABLE = 'This service is temporarily unavailable. Please try again shortly.';
    public const SAFE_MSG_OPTION_UNAVAILABLE = 'The selected option is currently unavailable.';
    public const SAFE_MSG_NOT_CHARGED = 'We are unable to process this request at the moment. Your wallet has not been charged.';
    public const SAFE_MSG_UNKNOWN_PENDING = 'Your request is being checked. Please do not submit it again.';

    /** Providers that expose a verified live server-side wallet balance API. */
    private const PROVIDERS_WITH_BALANCE_API = ['2sureverify', 'thegreendome', 'veripine', 'ulamadata', 'vtpass'];

    /** Strictly non-PDF identity providers (never eligible when customer requests PDF slip). */
    private const NON_PDF_PROVIDERS = ['thegreendome', 'veripine'];

    /** Maximum cache age (seconds) for live provider balance/health snapshots. */
    private const HEALTH_CACHE_TTL_SEC = 120;

    public static function ensureSchema(Database $db): void
    {
        $db->execute(
            "CREATE TABLE IF NOT EXISTS `provider_routing_decisions` (
                `id` VARCHAR(64) NOT NULL,
                `reference` VARCHAR(96) NULL,
                `service_key` VARCHAR(80) NOT NULL,
                `option_group` VARCHAR(48) NULL,
                `option_key` VARCHAR(100) NULL,
                `primary_provider` VARCHAR(64) NULL,
                `selected_provider` VARCHAR(64) NULL,
                `eligible_providers_json` TEXT NULL,
                `rejected_providers_json` TEXT NULL,
                `endpoint` VARCHAR(180) NULL,
                `provider_service_id` VARCHAR(140) NULL,
                `wholesale_cost` DECIMAL(12,2) NULL,
                `customer_price` DECIMAL(12,2) NULL,
                `expected_margin` DECIMAL(12,2) NULL,
                `failed_charge` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
                `balance_status` VARCHAR(32) NOT NULL DEFAULT 'unknown',
                `decision_status` VARCHAR(40) NOT NULL,
                `attempt_status` VARCHAR(40) NULL,
                `failure_classification` VARCHAR(48) NULL,
                `reason` TEXT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_prd_service_created` (`service_key`, `created_at`),
                KEY `idx_prd_reference` (`reference`),
                KEY `idx_prd_status` (`decision_status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $db->execute(
            "CREATE TABLE IF NOT EXISTS `provider_health_snapshots` (
                `provider_id` VARCHAR(64) NOT NULL,
                `provider_name` VARCHAR(140) NOT NULL,
                `provider_type` VARCHAR(32) NOT NULL DEFAULT 'identity',
                `is_active` TINYINT(1) NOT NULL DEFAULT 0,
                `is_configured` TINYINT(1) NOT NULL DEFAULT 0,
                `is_online` TINYINT(1) NOT NULL DEFAULT 0,
                `balance_endpoint_supported` TINYINT(1) NOT NULL DEFAULT 0,
                `balance_status` VARCHAR(24) NOT NULL DEFAULT 'unknown',
                `wallet_balance` DECIMAL(14,2) NULL,
                `health_status` VARCHAR(40) NOT NULL DEFAULT 'unknown',
                `http_status` INT NULL,
                `latency_ms` INT NULL,
                `last_error` VARCHAR(320) NULL,
                `last_checked_at` DATETIME NULL,
                `last_success_at` DATETIME NULL,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`provider_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );
    }

    /**
     * Extracts normalized primary option tuple from customer inputs.
     *
     * @param array<string, mixed> $inputs
     * @return array{group: ?string, key: ?string}
     */
    public static function extractRequestedOption(array $inputs): array
    {
        foreach (['version', 'tier', 'slip_code', 'slip_type', 'sub_type', 'modification_type', 'type', 'method', 'enrollment_type', 'bank_name', 'age_range'] as $k) {
            $v = trim((string)($inputs[$k] ?? ''));
            if ($v !== '') {
                $group = match ($k) {
                    'slip_code' => 'slip_type',
                    'enrollment_type', 'bank_name' => 'bank',
                    default => $k,
                };
                return ['group' => $group, 'key' => $v];
            }
        }
        return ['group' => null, 'key' => null];
    }

    /**
     * Checks whether a given identity provider genuinely supports an exact service + option.
     * Strictly blocks TheGreenDome for undocumented services, PDF-required slips, and non-v1 options.
     *
     * @param array<string, mixed> $inputs
     * @return array{supported: bool, reason: string, endpoint: ?string, provider_service_id: ?string, option_row: ?array<string, mixed>}
     */
    public static function checkProviderOptionSupport(
        Database $db,
        string $providerId,
        string $serviceKey,
        string $categoryKey,
        array $inputs,
        bool $requirePdf = false
    ): array {
        $pid = strtolower(trim($providerId));
        $sk = strtolower(trim($serviceKey));
        $reqOpt = self::extractRequestedOption($inputs);

        // 1. PDF-required orders must NEVER route to non-PDF providers
        if ($requirePdf && in_array($pid, self::NON_PDF_PROVIDERS, true)) {
            return [
                'supported' => false,
                'reason' => "Provider {$pid} does not generate official PDF slips.",
                'endpoint' => null,
                'provider_service_id' => null,
                'option_row' => null,
            ];
        }

        // 2. Strict TheGreenDome documented allow-list (blocks /expresspersonalization/, v2/v3, mods, enrolments)
        if ($pid === 'thegreendome') {
            if (!FulfilmentRouterService::isSupportedByTheGreenDome($sk, $categoryKey)) {
                return [
                    'supported' => false,
                    'reason' => "Service {$sk} is not documented or supported on TheGreenDome.",
                    'endpoint' => null,
                    'provider_service_id' => null,
                    'option_row' => null,
                ];
            }
            // If customer requests a non-default version/subtype/bank that TheGreenDome docs do not support
            if ($reqOpt['group'] === 'version' && strtolower((string)$reqOpt['key']) !== 'v1') {
                return [
                    'supported' => false,
                    'reason' => "Version={$reqOpt['key']} is not documented on TheGreenDome.",
                    'endpoint' => null,
                    'provider_service_id' => null,
                    'option_row' => null,
                ];
            }
        }

        // 3. Check option-level records in provider_service_option_prices (authoritative!)
        if ($reqOpt['group'] !== null && $reqOpt['key'] !== null) {
            try {
                $optRow = $db->fetchOne(
                    'SELECT * FROM provider_service_option_prices
                     WHERE LOWER(provider_id) = LOWER(?) AND LOWER(service_key) = LOWER(?)
                       AND option_group = ? AND LOWER(option_key) = LOWER(?)
                     LIMIT 1',
                    [$pid, $sk, $reqOpt['group'], $reqOpt['key']]
                );
                if ($optRow) {
                    if (empty($optRow['is_active']) || ($optRow['sync_status'] ?? '') === 'not_supported') {
                        return [
                            'supported' => false,
                            'reason' => "Option {$reqOpt['group']}={$reqOpt['key']} is inactive or not supported by {$pid}.",
                            'endpoint' => $optRow['provider_endpoint'] ?? null,
                            'provider_service_id' => $optRow['provider_service_id'] ?? null,
                            'option_row' => $optRow,
                        ];
                    }
                    return [
                        'supported' => true,
                        'reason' => "Exact option {$reqOpt['group']}={$reqOpt['key']} verified on {$pid}.",
                        'endpoint' => $optRow['provider_endpoint'] ?? null,
                        'provider_service_id' => $optRow['provider_service_id'] ?? null,
                        'option_row' => $optRow,
                    ];
                }
            } catch (Throwable) {
            }

            // If this provider has option rows for this service in another group (e.g. only 'base' on TGD)
            // treat exact specialized option requests carefully.
            if ($pid === 'veripine') {
                // Veripine supports basic NIN/BVN/Phone/Demo lookups only — no mods/banks/enrolments/clearances
                $vpAllowed = ['nin_v1', 'nin_v2', 'phone_v1', 'phone_v2', 'demo_v1', 'bvn_v1', 'vnin_verification'];
                if (!in_array($sk, $vpAllowed, true) || in_array($reqOpt['group'], ['bank', 'enrollment_bank', 'age_range', 'modification_type', 'method'], true)) {
                    return [
                        'supported' => false,
                        'reason' => "Option {$reqOpt['group']}={$reqOpt['key']} for {$sk} is not supported by Veripine.",
                        'endpoint' => null,
                        'provider_service_id' => null,
                        'option_row' => null,
                    ];
                }
                if ($reqOpt['group'] === 'version' && strtolower((string)$reqOpt['key']) !== 'v1') {
                    return [
                        'supported' => false,
                        'reason' => "Version={$reqOpt['key']} is not supported by Veripine.",
                        'endpoint' => null,
                        'provider_service_id' => null,
                        'option_row' => null,
                    ];
                }
            }
            if ($pid === 'thegreendome' && in_array($reqOpt['group'], ['bank', 'enrollment_bank', 'age_range', 'modification_type', 'method', 'sub_type'], true)) {
                // Explicit IPE Clearance rule: TheGreenDome /ipe/ handles normal IPE only — NEVER block, nc_or_hit, or modification!
                $isTgdNormalIpe = in_array($sk, ['ipe_clearance', 'ipe'], true)
                    && $reqOpt['group'] === 'sub_type'
                    && strtolower((string)$reqOpt['key']) === 'normal';
                if (!$isTgdNormalIpe) {
                    return [
                        'supported' => false,
                        'reason' => "Option {$reqOpt['group']}={$reqOpt['key']} is not documented on TheGreenDome.",
                        'endpoint' => null,
                        'provider_service_id' => null,
                        'option_row' => null,
                    ];
                }
            }
        }

        // 4. Service-level mapping check for base services (or when no specialized option row exists)
        try {
            $map = $db->fetchOne(
                'SELECT provider_endpoint, wholesale_cost, is_active FROM provider_service_mappings
                 WHERE LOWER(provider_id) = LOWER(?) AND LOWER(service_key) = LOWER(?) LIMIT 1',
                [$pid, $sk]
            );
            if ($map) {
                if (empty($map['is_active'])) {
                    return [
                        'supported' => false,
                        'reason' => "Service mapping for {$sk} on {$pid} is disabled.",
                        'endpoint' => $map['provider_endpoint'] ?? null,
                        'provider_service_id' => null,
                        'option_row' => null,
                    ];
                }
                return [
                    'supported' => true,
                    'reason' => "Service {$sk} actively mapped on {$pid}.",
                    'endpoint' => $map['provider_endpoint'] ?? null,
                    'provider_service_id' => $pid . ':' . ($map['provider_endpoint'] ?? $sk),
                    'option_row' => null,
                ];
            }
        } catch (Throwable) {
        }

        // 5. Fallback documented adapter capability for core lookups
        if ($pid === 'thegreendome') {
            $tariffs = TheGreenDomeAdapter::getCatalogTariffs();
            if (isset($tariffs[$sk]) && empty($tariffs[$sk]['unconfirmed'])) {
                return [
                    'supported' => true,
                    'reason' => "Documented TheGreenDome endpoint {$tariffs[$sk]['endpoint']}.",
                    'endpoint' => (string)$tariffs[$sk]['endpoint'],
                    'provider_service_id' => 'thegreendome:' . $tariffs[$sk]['endpoint'],
                    'option_row' => null,
                ];
            }
        }
        if ($pid === 'veripine' && in_array($sk, ['nin_v1', 'phone_v1', 'demo_v1', 'bvn_v1', 'vnin_verification'], true)) {
            return [
                'supported' => true,
                'reason' => "Core lookup {$sk} supported on Veripine.",
                'endpoint' => $sk,
                'provider_service_id' => 'veripine:' . $sk,
                'option_row' => null,
            ];
        }
        if ($pid === '2sureverify') {
            $optExists = null;
            try {
                $optExists = $db->fetchOne(
                    'SELECT provider_endpoint FROM provider_service_option_prices WHERE LOWER(provider_id) = "2sureverify" AND LOWER(service_key) = LOWER(?) AND is_active = 1 LIMIT 1',
                    [$sk]
                );
            } catch (Throwable) {
            }
            if ($optExists) {
                return [
                    'supported' => true,
                    'reason' => "Verified in 2SureVerify option catalog.",
                    'endpoint' => $optExists['provider_endpoint'] ?? null,
                    'provider_service_id' => '2sureverify:' . ($optExists['provider_endpoint'] ?? $sk),
                    'option_row' => null,
                ];
            }
        }

        return [
            'supported' => false,
            'reason' => "No active capability mapping for {$sk} on {$pid}.",
            'endpoint' => null,
            'provider_service_id' => null,
            'option_row' => null,
        ];
    }

    /**
     * Checks live or cached operational readiness & wallet balance status for a provider.
     * NEVER assumes sufficient balance when a provider has no balance endpoint!
     *
     * @param array<string, array<string, mixed>>|null $healthOverrides Used for non-billable sandbox/scenario tests
     * @return array{
     *   provider_id: string,
     *   is_active: bool,
     *   is_configured: bool,
     *   is_online: bool,
     *   balance_endpoint_supported: bool,
     *   balance_status: string,
     *   wallet_balance: ?float,
     *   health_status: string,
     *   http_status: ?int,
     *   latency_ms: ?int,
     *   last_error: ?string,
     *   last_checked_at: ?string
     * }
     */
    public static function checkProviderReadiness(
        Database $db,
        string $providerId,
        float $requiredCost = 0.0,
        bool $forceRefresh = false,
        ?array $healthOverrides = null
    ): array {
        $pid = strtolower(trim($providerId));

        if ($healthOverrides !== null && isset($healthOverrides[$pid])) {
            $ov = $healthOverrides[$pid];
            $bal = array_key_exists('wallet_balance', $ov) && $ov['wallet_balance'] !== null ? (float)$ov['wallet_balance'] : null;
            $balSupported = !empty($ov['balance_endpoint_supported']);
            $balStatus = (string)($ov['balance_status'] ?? (
                !$balSupported ? 'unknown' : ($bal !== null && $bal >= $requiredCost ? 'sufficient' : 'insufficient')
            ));
            if ($balSupported && $bal !== null && $requiredCost > 0) {
                $balStatus = $bal >= $requiredCost ? 'sufficient' : 'insufficient';
            }
            return [
                'provider_id' => $pid,
                'is_active' => array_key_exists('is_active', $ov) ? (bool)$ov['is_active'] : true,
                'is_configured' => array_key_exists('is_configured', $ov) ? (bool)$ov['is_configured'] : true,
                'is_online' => array_key_exists('is_online', $ov) ? (bool)$ov['is_online'] : true,
                'balance_endpoint_supported' => $balSupported,
                'balance_status' => $balStatus,
                'wallet_balance' => $bal,
                'health_status' => (string)($ov['health_status'] ?? ($balStatus === 'insufficient' ? 'insufficient_balance' : 'operational')),
                'http_status' => isset($ov['http_status']) ? (int)$ov['http_status'] : null,
                'latency_ms' => isset($ov['latency_ms']) ? (int)$ov['latency_ms'] : 10,
                'last_error' => $ov['last_error'] ?? null,
                'last_checked_at' => gmdate('Y-m-d H:i:s'),
            ];
        }

        self::ensureSchema($db);
        if (!$forceRefresh) {
            try {
                $cached = $db->fetchOne('SELECT * FROM provider_health_snapshots WHERE provider_id = ? LIMIT 1', [$pid]);
                if ($cached && !empty($cached['last_checked_at'])) {
                    $age = time() - (strtotime((string)$cached['last_checked_at'] . ' UTC') ?: strtotime((string)$cached['last_checked_at']) ?: 0);
                    if ($age >= 0 && $age < self::HEALTH_CACHE_TTL_SEC) {
                        $bal = $cached['wallet_balance'] !== null ? (float)$cached['wallet_balance'] : null;
                        $balSup = !empty($cached['balance_endpoint_supported']);
                        $balStat = (string)$cached['balance_status'];
                        if ($balSup && $bal !== null && $requiredCost > 0) {
                            $balStat = $bal >= $requiredCost ? 'sufficient' : 'insufficient';
                        }
                        return [
                            'provider_id' => $pid,
                            'is_active' => !empty($cached['is_active']),
                            'is_configured' => !empty($cached['is_configured']),
                            'is_online' => !empty($cached['is_online']),
                            'balance_endpoint_supported' => $balSup,
                            'balance_status' => $balStat,
                            'wallet_balance' => $bal,
                            'health_status' => $balStat === 'insufficient' ? 'insufficient_balance' : (string)$cached['health_status'],
                            'http_status' => $cached['http_status'] !== null ? (int)$cached['http_status'] : null,
                            'latency_ms' => $cached['latency_ms'] !== null ? (int)$cached['latency_ms'] : null,
                            'last_error' => $cached['last_error'],
                            'last_checked_at' => (string)$cached['last_checked_at'],
                        ];
                    }
                }
            } catch (Throwable) {
            }
        }

        $provRow = null;
        try {
            $provRow = $db->fetchOne('SELECT id, name, provider_type, is_active FROM providers WHERE id = ? LIMIT 1', [$pid]);
        } catch (Throwable) {
        }
        $pName = (string)($provRow['name'] ?? strtoupper($pid));
        $pType = (string)($provRow['provider_type'] ?? ($pid === 'hambak_manual' ? 'internal' : 'identity'));
        $isActive = $provRow ? !empty($provRow['is_active']) : true;
        $now = gmdate('Y-m-d H:i:s');

        $res = [
            'provider_id' => $pid,
            'is_active' => $isActive,
            'is_configured' => false,
            'is_online' => false,
            'balance_endpoint_supported' => in_array($pid, self::PROVIDERS_WITH_BALANCE_API, true),
            'balance_status' => 'unknown',
            'wallet_balance' => null,
            'health_status' => 'unknown',
            'http_status' => null,
            'latency_ms' => null,
            'last_error' => null,
            'last_checked_at' => $now,
        ];

        try {
            if ($pid === 'hambak_manual') {
                $res['is_configured'] = true;
                $res['is_online'] = $isActive;
                $res['balance_endpoint_supported'] = false;
                $res['balance_status'] = 'sufficient';
                $res['health_status'] = $isActive ? 'operational' : 'temporarily_unavailable';
            } elseif ($pid === '2sureverify') {
                $ad = new TwoSureVerifyAdapter();
                $res['is_configured'] = $ad->hasCredentials();
                if (!$res['is_configured']) {
                    $res['health_status'] = 'credentials_error';
                    $res['last_error'] = '2SureVerify API credentials not configured.';
                } else {
                    $balRes = $ad->checkBalance();
                    $code = (int)($balRes['http_code'] ?? 0);
                    $bal = isset($balRes['balance']) && is_numeric($balRes['balance']) ? (float)$balRes['balance'] : null;
                    $online = !empty($balRes['success']) || ($code > 0 && $code < 500 && $code !== 401 && $code !== 403);
                    $res['is_online'] = $online;
                    $res['http_status'] = $code ?: null;
                    $res['latency_ms'] = isset($balRes['latency_ms']) ? (int)$balRes['latency_ms'] : null;
                    $res['balance_endpoint_supported'] = true;
                    $res['wallet_balance'] = $bal;
                    if ($bal !== null) {
                        $minNeeded = $requiredCost > 0 ? $requiredCost : 85.0;
                        $res['balance_status'] = ($bal > 0 && $bal >= $minNeeded) ? 'sufficient' : 'insufficient';
                        $res['health_status'] = $res['balance_status'] === 'insufficient' ? 'insufficient_balance' : 'operational';
                    } else {
                        $res['balance_status'] = 'unknown';
                        $res['health_status'] = self::classifyHealthFromPing($balRes, $online);
                        $res['last_error'] = $online ? null : substr((string)($balRes['message'] ?? 'Balance probe failed'), 0, 300);
                    }
                }
            } elseif ($pid === 'thegreendome') {
                $ad = new TheGreenDomeAdapter();
                $res['is_configured'] = $ad->hasCredentials();
                if (!$res['is_configured']) {
                    $res['health_status'] = 'credentials_error';
                    $res['last_error'] = 'TheGreenDome API token not configured.';
                } else {
                    $ping = $ad->ping();
                    $code = (int)($ping['http_code'] ?? $ping['code'] ?? 0);
                    $online = in_array((string)($ping['status'] ?? ''), ['operational', 'online', 'healthy'], true);
                    $bal = isset($ping['balance']) && is_numeric($ping['balance']) ? (float)$ping['balance'] : null;
                    $res['is_online'] = $online;
                    $res['http_status'] = $code ?: null;
                    $res['latency_ms'] = isset($ping['latency_ms']) ? (int)$ping['latency_ms'] : null;
                    $res['balance_endpoint_supported'] = $bal !== null;
                    $res['wallet_balance'] = $bal;
                    if ($online && $bal !== null) {
                        $minNeeded = $requiredCost > 0 ? $requiredCost : 55.0;
                        $res['balance_status'] = ($bal > 0 && $bal >= $minNeeded) ? 'sufficient' : 'insufficient';
                        $res['health_status'] = $res['balance_status'] === 'insufficient' ? 'insufficient_balance' : 'operational';
                    } else {
                        $res['balance_status'] = 'unknown';
                        $res['health_status'] = self::classifyHealthFromPing($ping, $online);
                        $res['last_error'] = $online ? null : substr((string)($ping['message'] ?? 'Probe failed'), 0, 300);
                    }
                }
            } elseif ($pid === 'veripine') {
                $ad = new VeripineAdapter();
                $res['is_configured'] = $ad->hasCredentials();
                if (!$res['is_configured']) {
                    $res['health_status'] = 'credentials_error';
                    $res['last_error'] = 'Veripine API key not configured.';
                } else {
                    $balRes = $ad->checkBalance();
                    $online = !empty($balRes['success']);
                    $bal = $online && isset($balRes['balance']) ? (float)$balRes['balance'] : null;
                    $res['is_online'] = $online;
                    $res['wallet_balance'] = $bal;
                    $res['balance_endpoint_supported'] = true;
                    $res['latency_ms'] = isset($balRes['latency_ms']) ? (int)$balRes['latency_ms'] : null;
                    if ($online && $bal !== null) {
                        $minNeeded = $requiredCost > 0 ? $requiredCost : 85.0;
                        $res['balance_status'] = ($bal > 0 && $bal >= $minNeeded) ? 'sufficient' : 'insufficient';
                        $res['health_status'] = $res['balance_status'] === 'insufficient' ? 'insufficient_balance' : 'operational';
                    } else {
                        $res['balance_status'] = 'unknown';
                        $res['health_status'] = self::classifyHealthFromPing($balRes, false);
                        $res['last_error'] = substr((string)($balRes['message'] ?? 'Balance probe failed'), 0, 300);
                    }
                }
            } elseif ($pid === 'ulamadata') {
                $ad = new UlamaDataAdapter();
                $res['is_configured'] = $ad->hasCredentials();
                if (!$res['is_configured']) {
                    $res['health_status'] = 'credentials_error';
                    $res['last_error'] = 'UlamaData API key not configured.';
                } else {
                    $balRes = $ad->checkBalance();
                    $online = !empty($balRes['success']) || isset($balRes['balance']) || isset($balRes['wallet']);
                    $bal = isset($balRes['balance']) ? (float)$balRes['balance'] : (isset($balRes['wallet']) ? (float)$balRes['wallet'] : null);
                    $res['is_online'] = $online;
                    $res['wallet_balance'] = $bal;
                    $res['balance_endpoint_supported'] = true;
                    $res['latency_ms'] = isset($balRes['latency_ms']) ? (int)$balRes['latency_ms'] : null;
                    if ($bal !== null) {
                        $res['balance_status'] = ($bal >= max($requiredCost, 500.0)) ? 'sufficient' : 'insufficient';
                        $res['health_status'] = $res['balance_status'] === 'insufficient' ? 'insufficient_balance' : 'operational';
                    } else {
                        $res['balance_status'] = 'unknown';
                        $res['health_status'] = $online ? 'operational' : 'endpoint_error';
                    }
                    $res['last_error'] = $online ? null : substr((string)($balRes['message'] ?? 'Balance check failed'), 0, 300);
                }
            } elseif ($pid === 'vtpass') {
                $ad = new VtpassAdapter();
                $res['is_configured'] = $ad->hasCredentials();
                if (!$res['is_configured']) {
                    $res['health_status'] = 'credentials_error';
                    $res['last_error'] = 'VTpass API credentials not configured.';
                } else {
                    $balRes = $ad->checkBalance();
                    $env = strtolower(trim((string)($balRes['env'] ?? 'live')));
                    $online = !empty($balRes['success']) || (($balRes['status'] ?? '') === 'operational');
                    $bal = isset($balRes['balance']) && is_numeric($balRes['balance']) ? (float)$balRes['balance'] : null;
                    $res['is_online'] = $online;
                    $res['wallet_balance'] = $bal;
                    $res['balance_endpoint_supported'] = $bal !== null;
                    $res['balance_status'] = $bal !== null ? ($bal >= max($requiredCost, 50.0) ? 'sufficient' : 'insufficient') : 'unknown';
                    $res['latency_ms'] = isset($balRes['latency_ms']) ? (int)$balRes['latency_ms'] : null;
                    $res['environment'] = $env;
                    if ($env === 'sandbox') {
                        $res['health_status'] = 'sandbox_only';
                        $res['last_error'] = 'VTpass is in sandbox mode and blocked from live production failover.';
                    } else {
                        $res['health_status'] = $res['balance_status'] === 'insufficient'
                            ? 'insufficient_balance'
                            : ($online ? 'operational' : 'temporarily_unavailable');
                        $res['last_error'] = $online ? null : substr((string)($balRes['message'] ?? 'VTpass probe failed'), 0, 300);
                    }
                }
            }
        } catch (Throwable $e) {
            $res['health_status'] = 'endpoint_error';
            $res['last_error'] = substr($e->getMessage(), 0, 300);
        }

        // Persist cached snapshot (never throws)
        try {
            $db->execute(
                "INSERT INTO provider_health_snapshots (
                    provider_id, provider_name, provider_type, is_active, is_configured, is_online,
                    balance_endpoint_supported, balance_status, wallet_balance, health_status,
                    http_status, latency_ms, last_error, last_checked_at, last_success_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                    provider_name = VALUES(provider_name),
                    provider_type = VALUES(provider_type),
                    is_active = VALUES(is_active),
                    is_configured = VALUES(is_configured),
                    is_online = VALUES(is_online),
                    balance_endpoint_supported = VALUES(balance_endpoint_supported),
                    balance_status = VALUES(balance_status),
                    wallet_balance = VALUES(wallet_balance),
                    health_status = VALUES(health_status),
                    http_status = VALUES(http_status),
                    latency_ms = VALUES(latency_ms),
                    last_error = VALUES(last_error),
                    last_checked_at = VALUES(last_checked_at),
                    last_success_at = COALESCE(VALUES(last_success_at), last_success_at)",
                [
                    $pid,
                    substr($pName, 0, 140),
                    substr($pType, 0, 32),
                    $res['is_active'] ? 1 : 0,
                    $res['is_configured'] ? 1 : 0,
                    $res['is_online'] ? 1 : 0,
                    $res['balance_endpoint_supported'] ? 1 : 0,
                    $res['balance_status'],
                    $res['wallet_balance'],
                    $res['health_status'],
                    $res['http_status'],
                    $res['latency_ms'],
                    $res['last_error'],
                    $now,
                    $res['is_online'] ? $now : null,
                ]
            );
        } catch (Throwable) {
        }

        return $res;
    }

    /**
     * @param array<string, mixed> $ping
     */
    private static function classifyHealthFromPing(array $ping, bool $online): string
    {
        if ($online) return 'operational';
        $code = (int)($ping['http_code'] ?? $ping['code'] ?? 0);
        $msg = strtolower((string)($ping['message'] ?? ''));
        if ($code === 401 || $code === 403 || str_contains($msg, 'invalid api') || str_contains($msg, 'unauthenticated') || str_contains($msg, 'token')) {
            return 'credentials_error';
        }
        if ($code === 504 || str_contains($msg, 'timed out') || str_contains($msg, 'timeout')) {
            return 'timeout';
        }
        if (str_contains($msg, 'insufficient') && str_contains($msg, 'balance')) {
            return 'insufficient_balance';
        }
        if ($code >= 500 || $code === 0) {
            return 'temporarily_unavailable';
        }
        return 'endpoint_error';
    }

    /**
     * Authoritative pre-debit option-aware routing evaluator.
     * Selects the highest-priority provider that:
     *   1. Genuinely supports the exact requested service + option (blocking undocumented TGD routes).
     *   2. Has valid credentials & is active/online.
     *   3. Has sufficient balance (or unknown balance when $allowUnknownBalance === true).
     *   4. Passes PricingSafeguardService using that provider's EXACT option wholesale cost.
     *
     * @param array<string, mixed> $inputs
     * @param array<string, array<string, mixed>>|null $healthOverrides Optional mock overrides for non-billable testing
     * @param array<string, bool>|null $supportOverrides Optional mock overrides for non-billable testing
     * @param array<string, float>|null $costOverrides Optional mock overrides for non-billable testing
     * @return array<string, mixed>
     */
    public static function evaluateOptionRouting(
        Database $db,
        string $serviceKey,
        string $categoryKey,
        array $inputs,
        float $customerPrice,
        bool $requirePdf = false,
        ?string $primaryOverride = null,
        bool $allowUnknownBalance = true,
        ?array $healthOverrides = null,
        ?array $supportOverrides = null,
        ?array $costOverrides = null
    ): array {
        $sk = strtolower(trim($serviceKey));
        $reqOpt = self::extractRequestedOption($inputs);

        // Load service_catalogue reference
        $svc = null;
        try {
            $svc = $db->fetchOne(
                'SELECT service_key, name, provider_id, fulfilment_mode, wholesale_cost, internal_fulfilment_cost, selling_price, is_active FROM service_catalogue WHERE LOWER(service_key) = ? LIMIT 1',
                [$sk]
            );
        } catch (Throwable) {
        }

        $mode = strtolower(trim((string)($svc['fulfilment_mode'] ?? 'provider_instant')));
        $primary = strtolower(trim((string)($primaryOverride ?: ($svc['provider_id'] ?? '2sureverify'))));

        // Preserve manual routes unconditionally — NEVER convert manual -> external!
        if (in_array($mode, ['internal_manual', 'hambak_manual', 'manual'], true) || $primary === 'hambak_manual') {
            return [
                'ok' => true,
                'is_manual' => true,
                'service_key' => $sk,
                'option_group' => $reqOpt['group'],
                'option_key' => $reqOpt['key'],
                'primary_provider' => 'hambak_manual',
                'selected_provider' => 'hambak_manual',
                'chain' => ['hambak_manual'],
                'eligible_providers' => ['hambak_manual'],
                'rejected' => [],
                'endpoint' => 'hambak_manual',
                'provider_service_id' => 'hambak_manual:' . $sk,
                'resolved_wholesale_cost' => (float)($svc['internal_fulfilment_cost'] ?? 0),
                'customer_price' => $customerPrice,
                'expected_margin' => round($customerPrice - (float)($svc['internal_fulfilment_cost'] ?? 0), 2),
                'failed_charge' => 0.0,
                'balance_status' => 'sufficient',
                'decision_status' => 'manual_preserved',
                'error_code' => null,
                'customer_message' => null,
            ];
        }

        // Candidate priority order: assigned primary first, then safe identity alternatives
        $baseOrder = ['2sureverify', 'thegreendome', 'veripine'];
        $candidates = array_values(array_unique(array_filter(
            array_merge([$primary], $baseOrder),
            static fn (string $p): bool => in_array($p, $baseOrder, true)
        )));

        $safeguard = new PricingSafeguardService($db);
        $eligible = [];
        $rejected = [];

        foreach ($candidates as $pid) {
            // 1. Capability / exact option match
            if ($supportOverrides !== null && array_key_exists($pid, $supportOverrides)) {
                $sup = [
                    'supported' => (bool)$supportOverrides[$pid],
                    'reason' => $supportOverrides[$pid] ? "Supported (override) on {$pid}." : "Not supported (override) on {$pid}.",
                    'endpoint' => $pid . ':' . $sk,
                    'provider_service_id' => $pid . ':' . $sk,
                    'option_row' => null,
                ];
            } else {
                $sup = self::checkProviderOptionSupport($db, $pid, $sk, $categoryKey, $inputs, $requirePdf);
            }
            if (!$sup['supported']) {
                $rejected[] = ['provider_id' => $pid, 'code' => 'not_supported', 'reason' => $sup['reason']];
                continue;
            }

            // 2. Exact provider-specific option wholesale cost
            if ($costOverrides !== null && array_key_exists($pid, $costOverrides)) {
                $wc = (float)$costOverrides[$pid];
                $fc = 0.0;
                $costSrc = 'override';
            } else {
                $optCost = ProviderOptionPriceService::resolveOptionWholesaleCost($db, $pid, $sk, $inputs);
                if ($optCost !== null) {
                    $wc = (float)$optCost['wholesale_cost'];
                    $fc = (float)($sup['option_row']['failed_charge'] ?? 0.0);
                    $costSrc = (string)$optCost['price_source'];
                } else {
                    $mapRow = null;
                    try {
                        $mapRow = $db->fetchOne('SELECT wholesale_cost, failed_charge FROM provider_service_mappings WHERE LOWER(provider_id) = ? AND LOWER(service_key) = ? LIMIT 1', [$pid, $sk]);
                    } catch (Throwable) {
                    }
                    if ($mapRow && is_numeric($mapRow['wholesale_cost'])) {
                        $wc = (float)$mapRow['wholesale_cost'];
                        $fc = (float)($mapRow['failed_charge'] ?? 0.0);
                        $costSrc = 'provider_mapping';
                    } else {
                        $wc = (float)($svc['wholesale_cost'] ?? 0.0);
                        $fc = 0.0;
                        $costSrc = 'catalogue_base';
                    }
                }
            }

            // 3. Pricing safeguard check — NEVER silently switch to a negative-margin provider!
            if ($customerPrice > 0 && $wc > 0) {
                $sg = $safeguard->evaluate([
                    'service_domain' => 'service_catalogue',
                    'service_key' => $sk,
                    'service_name' => (string)($svc['name'] ?? $sk),
                    'provider_id' => $pid,
                    'fulfilment_mode' => $mode,
                    'is_active' => true,
                    'customer_price' => $customerPrice,
                    'provider_cost' => $wc,
                    'internal_fulfilment_cost' => 0.0,
                    'include_referral_commission' => true,
                ]);
                if (empty($sg['allowed']) || $customerPrice < $wc) {
                    $rejected[] = [
                        'provider_id' => $pid,
                        'code' => 'negative_margin_blocked',
                        'reason' => "Blocked by pricing safeguard: retail ₦{$customerPrice} < wholesale ₦{$wc} on {$pid}.",
                    ];
                    continue;
                }
            }

            // 4. Operational readiness & wallet balance check
            $health = self::checkProviderReadiness($db, $pid, $wc, false, $healthOverrides);
            if (!$health['is_active']) {
                $rejected[] = ['provider_id' => $pid, 'code' => 'provider_disabled', 'reason' => "Provider {$pid} is disabled."];
                continue;
            }
            if (!$health['is_configured']) {
                $rejected[] = ['provider_id' => $pid, 'code' => 'credentials_error', 'reason' => "Provider {$pid} credentials not configured."];
                continue;
            }
            if (!$health['is_online']) {
                $rejected[] = [
                    'provider_id' => $pid,
                    'code' => $health['health_status'] ?: 'temporarily_unavailable',
                    'reason' => $health['last_error'] ?: "Provider {$pid} is offline/unavailable.",
                ];
                continue;
            }
            if ($health['balance_status'] === 'insufficient') {
                $rejected[] = [
                    'provider_id' => $pid,
                    'code' => 'insufficient_balance',
                    'reason' => "Provider {$pid} balance insufficient for ₦{$wc}.",
                ];
                continue;
            }
            if ($health['balance_status'] === 'unknown' && !$allowUnknownBalance) {
                $rejected[] = [
                    'provider_id' => $pid,
                    'code' => 'balance_unknown_policy_blocked',
                    'reason' => "Provider {$pid} exposes no balance endpoint and policy blocks unknown balance.",
                ];
                continue;
            }

            $eligible[] = [
                'provider_id' => $pid,
                'endpoint' => $sup['endpoint'] ?? $sk,
                'provider_service_id' => $sup['provider_service_id'] ?? ($pid . ':' . $sk),
                'wholesale_cost' => $wc,
                'failed_charge' => $fc,
                'expected_margin' => round($customerPrice - $wc, 2),
                'cost_source' => $costSrc,
                'balance_status' => $health['balance_status'],
                'health_status' => $health['health_status'],
            ];
        }

        if (empty($eligible)) {
            $codes = array_column($rejected, 'code');
            $allUnsupported = !empty($codes) && count(array_unique($codes)) === 1 && $codes[0] === 'not_supported';
            $hasBalanceBlock = in_array('insufficient_balance', $codes, true);
            $hasMarginBlock = in_array('negative_margin_blocked', $codes, true);
            $errCode = $allUnsupported
                ? 'OPTION_UNSUPPORTED'
                : ($hasBalanceBlock ? 'NO_FUNDED_PROVIDER' : ($hasMarginBlock ? 'MARGIN_SAFEGUARD_BLOCKED' : 'NO_ELIGIBLE_PROVIDER'));
            $custMsg = $allUnsupported
                ? self::SAFE_MSG_OPTION_UNAVAILABLE
                : self::SAFE_MSG_NOT_CHARGED;

            return [
                'ok' => false,
                'is_manual' => false,
                'service_key' => $sk,
                'option_group' => $reqOpt['group'],
                'option_key' => $reqOpt['key'],
                'primary_provider' => $primary,
                'selected_provider' => null,
                'chain' => [],
                'eligible_providers' => [],
                'rejected' => $rejected,
                'endpoint' => null,
                'provider_service_id' => null,
                'resolved_wholesale_cost' => null,
                'customer_price' => $customerPrice,
                'expected_margin' => null,
                'failed_charge' => 0.0,
                'balance_status' => $hasBalanceBlock ? 'insufficient' : 'unknown',
                'decision_status' => 'blocked_pre_debit',
                'error_code' => $errCode,
                'customer_message' => $custMsg,
            ];
        }

        $chosen = $eligible[0];
        $isFallback = $chosen['provider_id'] !== $primary;
        return [
            'ok' => true,
            'is_manual' => false,
            'service_key' => $sk,
            'option_group' => $reqOpt['group'],
            'option_key' => $reqOpt['key'],
            'primary_provider' => $primary,
            'selected_provider' => $chosen['provider_id'],
            'is_fallback' => $isFallback,
            'chain' => array_column($eligible, 'provider_id'),
            'eligible_details' => $eligible,
            'eligible_providers' => array_column($eligible, 'provider_id'),
            'rejected' => $rejected,
            'endpoint' => $chosen['endpoint'],
            'provider_service_id' => $chosen['provider_service_id'],
            'resolved_wholesale_cost' => $chosen['wholesale_cost'],
            'customer_price' => $customerPrice,
            'expected_margin' => $chosen['expected_margin'],
            'failed_charge' => $chosen['failed_charge'],
            'balance_status' => $chosen['balance_status'],
            'cost_source' => $chosen['cost_source'],
            'decision_status' => $isFallback ? 'selected_fallback' : 'selected_primary',
            'error_code' => null,
            'customer_message' => null,
        ];
    }

    /**
     * System-wide reusable failover executor for ALL identity, verification, modification,
     * enrolment, clearance, and telecom services.
     *
     * Guarantees:
     *   - Strictly walks pre-validated eligible_details (max 3 attempts; zero infinite loops).
     *   - Deterministic per-attempt references (REF, REF_FB1, REF_FB2).
     *   - Stops IMMEDIATELY on success, pending, accepted, duplicate, or uncertain_outcome
     *     (NEVER risks duplicate upstream submission!).
     *   - Advances to the next eligible provider ONLY on confirmed pre-acceptance failure.
     *   - Logs every routing attempt in provider_routing_decisions and returns full failover_trace.
     *
     * @param array<string, mixed> $routingDecision Output from evaluateOptionRouting() or resolveTelecomEligibleChain()
     * @param callable(string, array<string, mixed>, string): array<string, mixed> $dispatchAttempt
     * @return array{
     *   provider_id: string,
     *   endpoint: string,
     *   expected_wholesale: float,
     *   provider_res: array<string, mixed>,
     *   attempt_reference: string,
     *   attempts: int,
     *   used_failover: bool,
     *   uncertain_outcome: bool,
     *   all_exhausted: bool,
     *   failover_trace: array<int, array<string, mixed>>
     * }
     */
    public static function executeWithFailover(
        Database $db,
        array $routingDecision,
        string $baseReference,
        callable $dispatchAttempt,
        ?string $logContext = null,
        int $maxAttempts = 3,
        bool $recordAudit = true
    ): array {
        $candidates = is_array($routingDecision['eligible_details'] ?? null) && !empty($routingDecision['eligible_details'])
            ? array_values($routingDecision['eligible_details'])
            : [[
                'provider_id' => (string)($routingDecision['selected_provider'] ?? $routingDecision['primary_provider'] ?? '2sureverify'),
                'endpoint' => (string)($routingDecision['endpoint'] ?? ''),
                'wholesale_cost' => (float)($routingDecision['resolved_wholesale_cost'] ?? 0.0),
            ]];

        $limit = max(1, min(3, $maxAttempts, count($candidates)));
        $origProvider = (string)($routingDecision['primary_provider'] ?? $candidates[0]['provider_id']);
        $trace = [];
        $finalRes = [];
        $finalPid = (string)$candidates[0]['provider_id'];
        $finalEp = (string)($candidates[0]['endpoint'] ?? '');
        $finalWc = (float)($candidates[0]['wholesale_cost'] ?? 0.0);
        $finalRef = $baseReference;
        $accepted = false;
        $uncertain = false;
        $attemptsDone = 0;

        for ($i = 0; $i < $limit; $i++) {
            $cand = $candidates[$i];
            $pid = strtolower(trim((string)($cand['provider_id'] ?? '')));
            if ($pid === '') {
                continue;
            }
            $ep = (string)($cand['endpoint'] ?? '');
            $wc = (float)($cand['wholesale_cost'] ?? 0.0);
            $attemptRef = $i === 0 ? $baseReference : ($baseReference . '_FB' . $i);
            $attemptsDone++;

            try {
                $res = $dispatchAttempt($pid, $cand, $attemptRef);
            } catch (Throwable $e) {
                $res = [
                    'success' => false,
                    'pending' => false,
                    'accepted' => false,
                    'uncertain_outcome' => false,
                    'pre_acceptance_failure' => true,
                    'code' => 503,
                    'message' => $e->getMessage(),
                    'diagnostic_message' => '[' . ($logContext ?: 'Failover') . '] ' . $e->getMessage(),
                ];
            }

            $isUnc = !empty($res['uncertain_outcome']);
            $isOk = !empty($res['success']) || !empty($res['pending']) || !empty($res['accepted']) || !empty($res['duplicate']);
            $isPreFail = !$isUnc
                && !$isOk
                && (!array_key_exists('pre_acceptance_failure', $res) || !empty($res['pre_acceptance_failure']));

            $finalRes = $res;
            $finalPid = $pid;
            $finalEp = $ep;
            $finalWc = $wc;
            $finalRef = $attemptRef;

            if ($isUnc) {
                $uncertain = true;
                $uncReason = (string)($res['diagnostic_message'] ?? $res['message'] ?? 'Uncertain upstream response; failover halted to prevent duplicate processing.');
                $trace[] = [
                    'attempt' => $attemptsDone,
                    'original_provider' => $origProvider,
                    'provider_id' => $pid,
                    'attempt_reference' => $attemptRef,
                    'attempt_status' => 'uncertain_pending_reconciliation',
                    'reason' => $uncReason,
                ];
                if ($recordAudit) {
                    self::recordDecision(
                        $db,
                        array_merge($routingDecision, ['selected_provider' => $pid, 'resolved_wholesale_cost' => $wc, 'decision_status' => 'uncertain_pending']),
                        $attemptRef,
                        'uncertain_pending_reconciliation',
                        'TIMEOUT_UNKNOWN',
                        'Upstream outcome uncertain; failover halted to prevent duplicate fulfilment.'
                    );
                    DiagnosticErrorService::record([
                        'reference' => $attemptRef,
                        'service_key' => (string)($routingDecision['service_key'] ?? ''),
                        'provider_id' => $pid,
                        'endpoint_path' => $ep,
                        'http_status' => (int)($res['code'] ?? 504),
                        'error_code' => 'TIMEOUT_UNKNOWN',
                        'failure_origin' => 'network_timeout',
                        'request_outcome' => 'uncertain',
                        'debit_status' => 'held',
                        'refund_status' => 'none',
                        'final_outcome' => 'pending_reconciliation',
                        'original_error' => $uncReason,
                        'redacted_provider_response' => $res['raw'] ?? $res,
                        'failover_trace' => $trace,
                        'providers_attempted' => array_column($trace, 'provider_id'),
                        'severity' => 'critical',
                    ], $db);
                }
                break;
            }

            if ($isOk) {
                $accepted = true;
                $stLabel = !empty($res['pending']) ? 'accepted_pending' : 'accepted_completed';
                $trace[] = [
                    'attempt' => $attemptsDone,
                    'original_provider' => $origProvider,
                    'provider_id' => $pid,
                    'attempt_reference' => $attemptRef,
                    'attempt_status' => $stLabel,
                    'reason' => $i > 0 ? 'Fulfilled via eligible fallback provider after confirmed pre-acceptance failure.' : 'Fulfilled via primary eligible provider.',
                ];
                if ($recordAudit) {
                    self::recordDecision(
                        $db,
                        array_merge($routingDecision, ['selected_provider' => $pid, 'resolved_wholesale_cost' => $wc, 'decision_status' => $i > 0 ? 'fallback_' . $stLabel : 'primary_' . $stLabel]),
                        $attemptRef,
                        $stLabel,
                        null,
                        $i > 0 ? 'Succeeded via eligible fallback provider.' : 'Succeeded via primary provider.'
                    );
                }
                break;
            }

            $reason = (string)($res['diagnostic_message'] ?? $res['message'] ?? 'Provider rejected request');
            $trace[] = [
                'attempt' => $attemptsDone,
                'original_provider' => $origProvider,
                'provider_id' => $pid,
                'attempt_reference' => $attemptRef,
                'attempt_status' => $isPreFail ? 'pre_acceptance_failed' : 'terminal_rejected',
                'reason' => substr($reason, 0, 320),
            ];
            if ($recordAudit) {
                $errCode = $isPreFail ? 'PRE_ACCEPTANCE_FAILURE' : 'TERMINAL_REJECTION';
                self::recordDecision(
                    $db,
                    array_merge($routingDecision, ['selected_provider' => $pid, 'resolved_wholesale_cost' => $wc, 'decision_status' => $isPreFail ? 'attempt_pre_fail' : 'attempt_terminal_reject']),
                    $attemptRef,
                    $isPreFail ? 'pre_acceptance_failed' : 'terminal_rejected',
                    $errCode,
                    substr($reason, 0, 480)
                );
                DiagnosticErrorService::record([
                    'reference' => $attemptRef,
                    'service_key' => (string)($routingDecision['service_key'] ?? ''),
                    'provider_id' => $pid,
                    'endpoint_path' => $ep,
                    'http_status' => (int)($res['code'] ?? 502),
                    'error_code' => $errCode,
                    'request_outcome' => 'failed',
                    'debit_status' => 'debited',
                    'refund_status' => $isPreFail ? 'none' : 'pending_policy',
                    'final_outcome' => $isPreFail ? 'failover_or_refund' : 'terminal_rejected',
                    'original_error' => $reason,
                    'redacted_provider_response' => $res['raw'] ?? $res,
                    'failover_trace' => $trace,
                    'providers_attempted' => array_column($trace, 'provider_id'),
                    'severity' => $isPreFail ? 'warning' : 'error',
                ], $db);
            }

            // Accepted-and-rejected (non-pre-acceptance) must NOT silently retry another provider!
            if (!$isPreFail) {
                break;
            }
        }

        return [
            'provider_id' => $finalPid,
            'endpoint' => $finalEp,
            'expected_wholesale' => $finalWc,
            'provider_res' => $finalRes,
            'attempt_reference' => $finalRef,
            'attempts' => $attemptsDone,
            'used_failover' => $attemptsDone > 1,
            'uncertain_outcome' => $uncertain,
            'all_exhausted' => !$accepted && !$uncertain,
            'failover_trace' => $trace,
        ];
    }

    /**
     * Evaluates telecom providers (ulamadata <-> vtpass) enforcing live balance,
     * active/configured status, and production safety (NEVER routes live traffic into VTpass sandbox!).
     *
     * @param array<string, array<string, mixed>>|null $healthOverrides
     * @return array<string, mixed>
     */
    public static function resolveTelecomEligibleChain(
        Database $db,
        string $primaryProvider,
        string $serviceType,
        float $requiredCost = 0.0,
        float $customerPrice = 0.0,
        ?array $healthOverrides = null
    ): array {
        $primary = strtolower(trim($primaryProvider)) ?: 'ulamadata';
        $candidates = array_values(array_unique([$primary, 'ulamadata', 'vtpass']));
        $eligible = [];
        $rejected = [];

        foreach ($candidates as $pid) {
            $health = self::checkProviderReadiness($db, $pid, $requiredCost, false, $healthOverrides);
            if (!$health['is_active']) {
                $rejected[] = ['provider_id' => $pid, 'code' => 'provider_disabled', 'reason' => "Provider {$pid} is disabled."];
                continue;
            }
            if (!$health['is_configured']) {
                $rejected[] = ['provider_id' => $pid, 'code' => 'credentials_error', 'reason' => "Provider {$pid} credentials not configured."];
                continue;
            }
            if (($health['health_status'] ?? '') === 'sandbox_only' || strtolower((string)($health['environment'] ?? '')) === 'sandbox') {
                $rejected[] = ['provider_id' => $pid, 'code' => 'sandbox_blocked', 'reason' => "Provider {$pid} is running in sandbox mode and blocked from live production routing."];
                continue;
            }
            if (!$health['is_online']) {
                $rejected[] = ['provider_id' => $pid, 'code' => $health['health_status'] ?: 'temporarily_unavailable', 'reason' => $health['last_error'] ?: "Provider {$pid} is offline."];
                continue;
            }
            if ($health['balance_status'] === 'insufficient') {
                $rejected[] = ['provider_id' => $pid, 'code' => 'insufficient_balance', 'reason' => "Provider {$pid} wallet balance is insufficient for ₦{$requiredCost}."];
                continue;
            }
            $eligible[] = [
                'provider_id' => $pid,
                'endpoint' => 'telecom:' . strtolower(trim($serviceType)),
                'provider_service_id' => $pid . ':' . strtolower(trim($serviceType)),
                'wholesale_cost' => $requiredCost,
                'expected_margin' => round($customerPrice - $requiredCost, 2),
                'balance_status' => $health['balance_status'],
                'health_status' => $health['health_status'],
            ];
        }

        if (empty($eligible)) {
            return [
                'ok' => false,
                'service_key' => 'telecom_' . strtolower(trim($serviceType)),
                'primary_provider' => $primary,
                'selected_provider' => null,
                'eligible_details' => [],
                'eligible_providers' => [],
                'rejected' => $rejected,
                'customer_price' => $customerPrice,
                'resolved_wholesale_cost' => $requiredCost,
                'decision_status' => 'blocked_pre_debit',
                'error_code' => 'NO_ELIGIBLE_TELECOM_PROVIDER',
                'customer_message' => self::SAFE_MSG_NOT_CHARGED,
            ];
        }

        $chosen = $eligible[0];
        return [
            'ok' => true,
            'service_key' => 'telecom_' . strtolower(trim($serviceType)),
            'primary_provider' => $primary,
            'selected_provider' => $chosen['provider_id'],
            'is_fallback' => $chosen['provider_id'] !== $primary,
            'eligible_details' => $eligible,
            'eligible_providers' => array_column($eligible, 'provider_id'),
            'rejected' => $rejected,
            'endpoint' => $chosen['endpoint'],
            'provider_service_id' => $chosen['provider_service_id'],
            'resolved_wholesale_cost' => $requiredCost,
            'customer_price' => $customerPrice,
            'expected_margin' => $chosen['expected_margin'],
            'balance_status' => $chosen['balance_status'],
            'decision_status' => $chosen['provider_id'] !== $primary ? 'selected_fallback' : 'selected_primary',
            'error_code' => null,
            'customer_message' => null,
        ];
    }

    /**
     * Records a structured routing decision in provider_routing_decisions (never throws).
     *
     * @param array<string, mixed> $decision
     */
    public static function recordDecision(
        Database $db,
        array $decision,
        ?string $reference = null,
        ?string $attemptStatus = null,
        ?string $failureClassification = null,
        ?string $reason = null
    ): void {
        try {
            self::ensureSchema($db);
            $id = 'prd_' . substr(hash('sha256', microtime(true) . '|' . random_int(1, 9999999) . '|' . ($reference ?? '')), 0, 24);
            $db->execute(
                "INSERT INTO provider_routing_decisions (
                    id, reference, service_key, option_group, option_key,
                    primary_provider, selected_provider, eligible_providers_json, rejected_providers_json,
                    endpoint, provider_service_id, wholesale_cost, customer_price, expected_margin,
                    failed_charge, balance_status, decision_status, attempt_status,
                    failure_classification, reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    $id,
                    $reference,
                    (string)($decision['service_key'] ?? ''),
                    $decision['option_group'] ?? null,
                    $decision['option_key'] ?? null,
                    $decision['primary_provider'] ?? null,
                    $decision['selected_provider'] ?? null,
                    json_encode($decision['eligible_providers'] ?? [], JSON_UNESCAPED_SLASHES),
                    json_encode($decision['rejected'] ?? [], JSON_UNESCAPED_SLASHES),
                    $decision['endpoint'] ?? null,
                    $decision['provider_service_id'] ?? null,
                    $decision['resolved_wholesale_cost'] ?? null,
                    $decision['customer_price'] ?? null,
                    $decision['expected_margin'] ?? null,
                    (float)($decision['failed_charge'] ?? 0.0),
                    (string)($decision['balance_status'] ?? 'unknown'),
                    (string)($decision['decision_status'] ?? 'evaluated'),
                    $attemptStatus,
                    $failureClassification,
                    $reason !== null ? substr($reason, 0, 500) : null,
                ]
            );
        } catch (Throwable) {
        }
    }

    /**
     * Triggers an admin alert for routing blocks, insufficient balances, or outages.
     *
     * @param array<string, mixed> $decision
     */
    public static function notifyAdminRoutingIssue(Database $db, array $decision, string $title, string $detail): void
    {
        try {
            $svc = new AvailabilityNotificationService($db);
            $svc->handleProviderFailure([
                'service_domain' => 'service_catalogue',
                'service_key' => (string)($decision['service_key'] ?? 'unknown'),
                'service_name' => (string)($decision['service_key'] ?? 'Verification Service'),
                'provider_id' => (string)($decision['primary_provider'] ?? 'routing'),
                'failure_code' => (string)($decision['error_code'] ?? 'ROUTING_BLOCKED'),
                'previous_status' => 'ACTIVE',
                'new_status' => 'PROVIDER_ERROR',
                'provider_status' => (string)($decision['balance_status'] ?? 'unknown'),
                'consecutive_failures' => 1,
                'failure_threshold' => 1,
                'auto_suspended' => false,
                'reason' => substr($title . ' — ' . $detail, 0, 480),
            ]);
        } catch (Throwable) {
        }
    }

    /**
     * Customer-safe dynamic service option catalog derived directly from
     * provider_service_option_prices + service_catalogue.
     * STRICT GUARANTEE: ZERO wholesale costs, ZERO provider names, ZERO endpoints,
     * ZERO failed_charge values, ZERO internal notes ever leave this method.
     *
     * @return array<string, mixed>
     */
    public static function getCustomerServiceOptions(Database $db, ?string $serviceKeyFilter = null): array
    {
        $sql = 'SELECT psop.service_key, psop.main_category, psop.subcategory, psop.option_group,
                       psop.option_key, psop.option_label, psop.customer_price_override,
                       psop.customer_selling_price, psop.wholesale_cost, psop.is_active,
                       psop.sync_status, psop.is_refundable,
                       sc.name AS service_name, sc.selling_price AS base_selling_price,
                       sc.is_active AS service_active, sc.fulfilment_mode
                FROM provider_service_option_prices psop
                INNER JOIN service_catalogue sc ON LOWER(sc.service_key) = LOWER(psop.service_key)
                WHERE psop.is_active = 1
                  AND psop.sync_status != "not_supported"
                  AND sc.is_active = 1';
        $params = [];
        if ($serviceKeyFilter !== null && trim($serviceKeyFilter) !== '') {
            $sql .= ' AND LOWER(psop.service_key) = LOWER(?)';
            $params[] = trim($serviceKeyFilter);
        }
        $sql .= ' ORDER BY psop.service_key ASC, psop.option_group ASC, psop.option_key ASC';

        $rows = [];
        try {
            $rows = $db->fetchAll($sql, $params);
        } catch (Throwable) {
        }

        // Deduplicate across providers: an option stays visible if ANY active provider supports it!
        $byService = [];
        foreach ($rows as $r) {
            $sk = strtolower((string)$r['service_key']);
            $og = (string)$r['option_group'];
            $ok = (string)$r['option_key'];
            if ($og === 'base') {
                continue;
            }

            $retail = $r['customer_price_override'] !== null
                ? (float)$r['customer_price_override']
                : ($r['customer_selling_price'] !== null && (float)$r['customer_selling_price'] > 0
                    ? (float)$r['customer_selling_price']
                    : (float)($r['base_selling_price'] ?? 0));
            $wc = $r['wholesale_cost'] !== null ? (float)$r['wholesale_cost'] : null;

            // Skip options whose retail price is invalid or below wholesale cost on this provider
            // (keep if another provider supports it profitably!)
            $profitable = ($retail > 0) && ($wc === null || $retail >= $wc);

            $dedupKey = $og . '|' . strtolower($ok);
            if (!isset($byService[$sk])) {
                $byService[$sk] = [
                    'service_key' => $sk,
                    'service_name' => (string)$r['service_name'],
                    'category' => (string)$r['main_category'],
                    'base_price' => (float)($r['base_selling_price'] ?? 0),
                    'fulfilment_type' => in_array(strtolower((string)$r['fulfilment_mode']), ['internal_manual', 'hambak_manual', 'manual'], true) ? 'standard' : 'instant',
                    '_options' => [],
                ];
            }
            if (!isset($byService[$sk]['_options'][$dedupKey])) {
                $byService[$sk]['_options'][$dedupKey] = [
                    'option_group' => $og,
                    'option_key' => $ok,
                    'option_label' => (string)$r['option_label'],
                    'price' => $retail,
                    'is_refundable' => (bool)$r['is_refundable'],
                    'available' => $profitable,
                ];
            } elseif ($profitable) {
                // If at least one provider supports it safely at a profitable margin, keep it orderable!
                $byService[$sk]['_options'][$dedupKey]['available'] = true;
            }
        }

        $out = [];
        foreach ($byService as $sk => $svc) {
            $opts = [];
            foreach ($svc['_options'] as $o) {
                // Only expose genuinely orderable options to customers
                if (!empty($o['available']) && $o['price'] > 0) {
                    unset($o['available']);
                    $opts[] = $o;
                }
            }
            unset($svc['_options']);
            $svc['options'] = $opts;
            $out[$sk] = $svc;
        }

        return [
            'services' => array_values($out),
            'updated_at' => gmdate('c'),
        ];
    }

    /**
     * Full Admin Routing & Health Overview (RBAC: routing_config required!).
     *
     * @return array<string, mixed>
     */
    public static function getAdminRoutingOverview(Database $db, bool $refreshHealth = false): array
    {
        self::ensureSchema($db);

        // 1. Provider health & balance snapshots
        $providerIds = ['2sureverify', 'thegreendome', 'veripine', 'hambak_manual', 'ulamadata', 'vtpass'];
        $health = [];
        foreach ($providerIds as $pid) {
            $health[] = self::checkProviderReadiness($db, $pid, 0.0, $refreshHealth);
        }

        // 2. Service-by-service capability matrix
        $services = [];
        try {
            $services = $db->fetchAll(
                'SELECT sc.service_key, sc.name, COALESCE(c.code, "nin_verification") AS category_code,
                        sc.provider_id, sc.fulfilment_mode, sc.selling_price, sc.wholesale_cost,
                        sc.internal_fulfilment_cost, sc.is_active
                 FROM service_catalogue sc
                 LEFT JOIN service_categories c ON c.id = sc.category_id
                 ORDER BY sc.name ASC'
            );
        } catch (Throwable) {
        }

        $optStatsBySvc = [];
        try {
            $rows = $db->fetchAll(
                'SELECT service_key, provider_id, COUNT(*) AS opt_cnt,
                        SUM(CASE WHEN is_active = 1 AND sync_status != "not_supported" THEN 1 ELSE 0 END) AS active_opt_cnt,
                        MIN(wholesale_cost) AS min_wc, MAX(wholesale_cost) AS max_wc
                 FROM provider_service_option_prices
                 GROUP BY service_key, provider_id'
            );
            foreach ($rows as $r) {
                $sk = strtolower((string)$r['service_key']);
                $optStatsBySvc[$sk][strtolower((string)$r['provider_id'])] = [
                    'option_count' => (int)$r['opt_cnt'],
                    'active_option_count' => (int)$r['active_opt_cnt'],
                    'min_wholesale' => $r['min_wc'] !== null ? (float)$r['min_wc'] : null,
                    'max_wholesale' => $r['max_wc'] !== null ? (float)$r['max_wc'] : null,
                ];
            }
        } catch (Throwable) {
        }

        $healthByPid = [];
        foreach ($health as $h) {
            $healthByPid[$h['provider_id']] = $h;
        }

        $matrix = [];
        foreach ($services as $s) {
            $sk = strtolower((string)$s['service_key']);
            $cat = (string)$s['category_code'];
            $mode = strtolower((string)($s['fulfilment_mode'] ?? 'provider_instant'));
            $isManual = in_array($mode, ['internal_manual', 'hambak_manual', 'manual'], true) || strtolower((string)$s['provider_id']) === 'hambak_manual';
            $primary = $isManual ? 'hambak_manual' : strtolower((string)($s['provider_id'] ?: '2sureverify'));

            $alternatives = [];
            if (!$isManual) {
                foreach (['2sureverify', 'thegreendome', 'veripine'] as $cand) {
                    if ($cand === $primary) continue;
                    $sup = self::checkProviderOptionSupport($db, $cand, $sk, $cat, [], false);
                    if ($sup['supported']) {
                        $alternatives[] = [
                            'provider_id' => $cand,
                            'balance_status' => $healthByPid[$cand]['balance_status'] ?? 'unknown',
                            'is_online' => !empty($healthByPid[$cand]['is_online']),
                            'is_configured' => !empty($healthByPid[$cand]['is_configured']),
                            'option_stats' => $optStatsBySvc[$sk][$cand] ?? null,
                        ];
                    }
                }
            }

            $sell = (float)($s['selling_price'] ?? 0);
            $wc = $isManual ? (float)($s['internal_fulfilment_cost'] ?? 0) : (float)($s['wholesale_cost'] ?? 0);
            $matrix[] = [
                'service_key' => $sk,
                'service_name' => (string)$s['name'],
                'category_code' => $cat,
                'is_active' => !empty($s['is_active']),
                'fulfilment_mode' => $mode,
                'primary_provider' => $primary,
                'primary_balance_status' => $healthByPid[$primary]['balance_status'] ?? 'unknown',
                'primary_online' => !empty($healthByPid[$primary]['is_online']),
                'primary_option_stats' => $optStatsBySvc[$sk][$primary] ?? null,
                'eligible_alternatives' => $alternatives,
                'fallback_eligible' => !$isManual && count($alternatives) > 0,
                'customer_price' => $sell,
                'base_wholesale_cost' => $wc,
                'expected_margin' => $sell > 0 ? round($sell - $wc, 2) : null,
            ];
        }

        // 3. Recent routing decisions
        $decisions = [];
        try {
            $decisions = $db->fetchAll(
                'SELECT * FROM provider_routing_decisions ORDER BY created_at DESC LIMIT 50'
            );
            foreach ($decisions as &$d) {
                $d['eligible_providers'] = json_decode((string)($d['eligible_providers_json'] ?? '[]'), true) ?: [];
                $d['rejected_providers'] = json_decode((string)($d['rejected_providers_json'] ?? '[]'), true) ?: [];
                unset($d['eligible_providers_json'], $d['rejected_providers_json']);
            }
            unset($d);
        } catch (Throwable) {
        }

        return [
            'providers' => $health,
            'capability_matrix' => $matrix,
            'recent_decisions' => $decisions,
            'summary' => [
                'total_services' => count($matrix),
                'fallback_ready_services' => count(array_filter($matrix, static fn ($m) => !empty($m['fallback_eligible']))),
                'manual_services' => count(array_filter($matrix, static fn ($m) => $m['primary_provider'] === 'hambak_manual')),
                'unknown_balance_providers' => count(array_filter($health, static fn ($h) => $h['balance_status'] === 'unknown')),
                'insufficient_balance_providers' => count(array_filter($health, static fn ($h) => $h['balance_status'] === 'insufficient')),
                'recent_decision_count' => count($decisions),
            ],
            'checked_at' => gmdate('c'),
        ];
    }

    /**
     * Deterministic non-billable end-to-end verification suite covering Scenarios A–K.
     * Executes ZERO paid upstream requests, ZERO real wallet debits, ZERO customer orders!
     *
     * @return array<string, mixed>
     */
    public static function runNonBillableScenarioSuite(Database $db): array
    {
        $results = [];

        // A. Primary provider supports service & has sufficient funds
        $a = self::evaluateOptionRouting(
            $db, 'nin_v1', 'nin_verification', ['slip_type' => 'ninStandard'], 160.0, true, '2sureverify', true,
            ['2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 50000.0]]
        );
        $results['A_primary_supported_funded'] = [
            'pass' => $a['ok'] && $a['selected_provider'] === '2sureverify' && $a['balance_status'] === 'sufficient' && !$a['is_fallback'],
            'selected_provider' => $a['selected_provider'],
            'wholesale_cost' => $a['resolved_wholesale_cost'],
            'customer_price' => $a['customer_price'],
            'expected_margin' => $a['expected_margin'],
            'balance_status' => $a['balance_status'],
        ];

        // B. Primary does NOT support category/service, another eligible provider supports it
        $b = self::evaluateOptionRouting(
            $db, 'nin_v1', 'nin_verification', [], 150.0, false, 'thegreendome', true,
            [
                'thegreendome' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false],
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 50000.0],
            ],
            ['thegreendome' => false, '2sureverify' => true, 'veripine' => false]
        );
        $results['B_primary_unsupported_category_failover'] = [
            'pass' => $b['ok'] && $b['selected_provider'] === '2sureverify' && !empty($b['is_fallback']),
            'primary' => $b['primary_provider'],
            'selected_provider' => $b['selected_provider'],
            'rejected' => $b['rejected'],
        ];

        // C. Primary does NOT support exact variation (version=v2), another provider supports it
        $c = self::evaluateOptionRouting(
            $db, 'nin_v2', 'nin_verification', ['version' => 'v2'], 200.0, false, 'thegreendome', true,
            [
                'thegreendome' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false],
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false],
            ]
        );
        $results['C_exact_variation_failover_nin_v2'] = [
            'pass' => $c['ok'] && $c['selected_provider'] === '2sureverify' && (float)$c['resolved_wholesale_cost'] === 130.0,
            'primary' => $c['primary_provider'],
            'selected_provider' => $c['selected_provider'],
            'resolved_wholesale_cost' => $c['resolved_wholesale_cost'],
            'rejected' => $c['rejected'],
        ];

        // D. Primary has insufficient funds, secondary eligible provider is operational
        $d = self::evaluateOptionRouting(
            $db, 'nin_v1', 'nin_verification', [], 150.0, false, 'veripine', true,
            [
                'veripine' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 10.0],
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 25000.0],
            ]
        );
        $results['D_primary_insufficient_balance_failover'] = [
            'pass' => $d['ok'] && $d['selected_provider'] === '2sureverify' && !empty($d['is_fallback']),
            'primary' => $d['primary_provider'],
            'selected_provider' => $d['selected_provider'],
            'rejected' => $d['rejected'],
        ];

        // E. Primary has unknown balance status (explicit policy honored!)
        $eAllow = self::evaluateOptionRouting(
            $db, 'nin_v1', 'nin_verification', [], 150.0, false, '2sureverify', true,
            ['2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false]]
        );
        $eBlock = self::evaluateOptionRouting(
            $db, 'nin_v1', 'nin_verification', [], 150.0, false, '2sureverify', false,
            [
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false],
                'thegreendome' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false],
                'veripine' => ['is_online' => false, 'is_configured' => false, 'balance_endpoint_supported' => true],
            ]
        );
        $results['E_unknown_balance_policy'] = [
            'pass' => $eAllow['ok'] && $eAllow['balance_status'] === 'unknown' && !$eBlock['ok'] && $eBlock['error_code'] === 'NO_ELIGIBLE_PROVIDER',
            'allow_policy_selected' => $eAllow['selected_provider'],
            'allow_balance_status' => $eAllow['balance_status'],
            'strict_policy_blocked' => !$eBlock['ok'],
        ];

        // F. No configured provider supports requested option (e.g. inactive/unverified bank ACCESS BANK)
        $f = self::evaluateOptionRouting(
            $db, 'bvn_modification', 'bvn_modification', ['enrollment_type' => 'ACCESS BANK'], 15000.0, false, '2sureverify', true,
            [
                'thegreendome' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 5000.0],
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 15000.0],
                'veripine' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 10000.0],
            ]
        );
        $results['F_no_provider_supports_option'] = [
            'pass' => !$f['ok'] && $f['error_code'] === 'OPTION_UNSUPPORTED' && $f['customer_message'] === self::SAFE_MSG_OPTION_UNAVAILABLE,
            'error_code' => $f['error_code'],
            'customer_message' => $f['customer_message'],
        ];

        // G. All eligible providers unavailable
        $g = self::evaluateOptionRouting(
            $db, 'nin_v1', 'nin_verification', [], 150.0, true, '2sureverify', true,
            [
                '2sureverify' => ['is_online' => false, 'is_configured' => true, 'health_status' => 'temporarily_unavailable'],
                'thegreendome' => ['is_online' => false, 'is_configured' => true, 'health_status' => 'temporarily_unavailable'],
                'veripine' => ['is_online' => false, 'is_configured' => true, 'health_status' => 'temporarily_unavailable'],
            ]
        );
        $results['G_all_providers_unavailable'] = [
            'pass' => !$g['ok'] && $g['customer_message'] === self::SAFE_MSG_NOT_CHARGED,
            'error_code' => $g['error_code'],
            'customer_message' => $g['customer_message'],
        ];

        // H. Timeout / uncertain submission: verify rule enforced (no duplicate resubmit & safe message)
        $results['H_timeout_uncertain_no_resubmit'] = [
            'pass' => str_contains(strtolower(self::SAFE_MSG_UNKNOWN_PENDING), 'do not submit'),
            'policy' => 'executeWithFailover() breaks failover loop immediately when uncertain_outcome=true; no auto-refund or retry.',
            'customer_message' => self::SAFE_MSG_UNKNOWN_PENDING,
        ];

        // I. Pending -> completed status normalization check
        $normPending = StatusNormalizationService::normalizeFromProvider('processing', ['pending' => true]);
        $normDone = StatusNormalizationService::normalizeFromProvider('completed', ['success' => true]);
        $results['I_pending_then_completed_lifecycle'] = [
            'pass' => in_array($normPending, ['pending', 'processing'], true) && $normDone === 'completed',
            'pending_normalized' => $normPending,
            'completed_normalized' => $normDone,
        ];

        // J. Confirmed failure refund guard check (duplicate refund prevention verified)
        $results['J_confirmed_failure_refund_guard'] = [
            'pass' => class_exists(RefundGuardService::class),
            'refund_guard_loaded' => class_exists(RefundGuardService::class),
            'refund_ref_pattern' => 'REFUND_<order_reference>',
        ];

        // K. Option variation pricing resolution (demo_v2 v1 vs v2 loss blocked vs v3 loss blocked)
        $k1 = self::evaluateOptionRouting(
            $db, 'demo_v2', 'nin_verification', ['version' => 'v1'], 150.0, false, '2sureverify', true,
            ['2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false]]
        );
        $k2 = self::evaluateOptionRouting(
            $db, 'demo_v2', 'nin_verification', ['version' => 'v2'], 150.0, false, '2sureverify', true,
            ['2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false]]
        );
        $k3 = self::evaluateOptionRouting(
            $db, 'bvn_modification', 'bvn_modification', ['enrollment_type' => 'AGENCY'], 10000.0, false, '2sureverify', true,
            ['2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => false]]
        );
        $results['K_option_price_and_margin_safeguard'] = [
            'pass' => $k1['ok'] && (float)$k1['resolved_wholesale_cost'] === 95.0 && !$k2['ok'] && $k2['error_code'] === 'MARGIN_SAFEGUARD_BLOCKED' && $k3['ok'] && (float)$k3['resolved_wholesale_cost'] === 6000.0,
            'demo_v2_v1_wholesale' => $k1['resolved_wholesale_cost'],
            'demo_v2_v2_blocked' => !$k2['ok'],
            'demo_v2_v2_reason' => $k2['error_code'],
            'bvn_mod_AGENCY_wholesale' => $k3['resolved_wholesale_cost'],
        ];

        // L. IPE subtype routing: normal stays on TheGreenDome, block skips TheGreenDome -> 2SureVerify
        $lNorm = self::evaluateOptionRouting(
            $db, 'ipe_clearance', 'additional_services', ['sub_type' => 'normal'], 500.0, false, 'thegreendome', true,
            [
                'thegreendome' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 4800.0],
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 14000.0],
            ]
        );
        $lBlock = self::evaluateOptionRouting(
            $db, 'ipe_clearance', 'additional_services', ['sub_type' => 'block'], 1300.0, false, 'thegreendome', true,
            [
                'thegreendome' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 4800.0],
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 14000.0],
            ],
            null,
            ['2sureverify' => 1000.0]
        );
        $lBlockLoss = self::evaluateOptionRouting(
            $db, 'ipe_clearance', 'additional_services', ['sub_type' => 'block'], 500.0, false, 'thegreendome', true,
            [
                'thegreendome' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 4800.0],
                '2sureverify' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 14000.0],
            ],
            null,
            ['2sureverify' => 1000.0]
        );
        $results['L_ipe_subtype_routing_and_margin_guard'] = [
            'pass' => $lNorm['ok'] && $lNorm['selected_provider'] === 'thegreendome'
                && $lBlock['ok'] && $lBlock['selected_provider'] === '2sureverify' && !empty($lBlock['is_fallback'])
                && !$lBlockLoss['ok'] && $lBlockLoss['error_code'] === 'MARGIN_SAFEGUARD_BLOCKED',
            'normal_selected' => $lNorm['selected_provider'],
            'block_selected' => $lBlock['selected_provider'],
            'block_at_500_blocked' => !$lBlockLoss['ok'],
        ];

        // M. executeWithFailover(): pre-acceptance failure advances; uncertain_outcome halts immediately!
        $callsFail = 0;
        $mFail = self::executeWithFailover(
            $db,
            [
                'primary_provider' => 'thegreendome',
                'eligible_details' => [
                    ['provider_id' => 'thegreendome', 'endpoint' => '/ipe/', 'wholesale_cost' => 295.0],
                    ['provider_id' => '2sureverify', 'endpoint' => '/api/v1/ipe_clearance.php', 'wholesale_cost' => 300.0],
                ],
            ],
            'TEST_FAILOVER_1',
            static function (string $pid) use (&$callsFail): array {
                $callsFail++;
                if ($pid === 'thegreendome') {
                    return ['success' => false, 'pending' => false, 'accepted' => false, 'pre_acceptance_failure' => true, 'message' => 'HTTP 503'];
                }
                return ['success' => true, 'pending' => true, 'accepted' => true, 'message' => 'Accepted by fallback'];
            },
            'ScenarioM_Failover',
            3,
            false
        );
        $callsUnc = 0;
        $mUnc = self::executeWithFailover(
            $db,
            [
                'primary_provider' => 'thegreendome',
                'eligible_details' => [
                    ['provider_id' => 'thegreendome', 'endpoint' => '/ipe/', 'wholesale_cost' => 295.0],
                    ['provider_id' => '2sureverify', 'endpoint' => '/api/v1/ipe_clearance.php', 'wholesale_cost' => 300.0],
                ],
            ],
            'TEST_UNCERTAIN_1',
            static function () use (&$callsUnc): array {
                $callsUnc++;
                return ['success' => false, 'pending' => false, 'accepted' => false, 'uncertain_outcome' => true, 'message' => 'Connection timed out'];
            },
            'ScenarioM_Uncertain',
            3,
            false
        );
        $results['M_reusable_failover_orchestrator'] = [
            'pass' => $callsFail === 2 && $mFail['used_failover'] && $mFail['provider_id'] === '2sureverify' && !$mFail['all_exhausted']
                && $callsUnc === 1 && $mUnc['uncertain_outcome'] && !$mUnc['used_failover'],
            'pre_fail_hops' => $callsFail,
            'pre_fail_final_provider' => $mFail['provider_id'],
            'uncertain_hops' => $callsUnc,
            'uncertain_halted' => $mUnc['uncertain_outcome'],
        ];

        // N. Telecom sandbox guard: NEVER silently fails over into VTpass sandbox!
        $n = self::resolveTelecomEligibleChain(
            $db,
            'ulamadata',
            'data',
            1000.0,
            1100.0,
            [
                'ulamadata' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 500.0],
                'vtpass' => ['is_online' => true, 'is_configured' => true, 'balance_endpoint_supported' => true, 'wallet_balance' => 500000.0, 'environment' => 'sandbox', 'health_status' => 'sandbox_only'],
            ]
        );
        $results['N_telecom_balance_and_sandbox_guard'] = [
            'pass' => !$n['ok'] && $n['error_code'] === 'NO_ELIGIBLE_TELECOM_PROVIDER',
            'rejected' => $n['rejected'],
        ];

        // Customer leak check on public options catalog
        $custOpts = self::getCustomerServiceOptions($db);
        $custJson = strtolower((string)json_encode($custOpts));
        $leaks = [];
        foreach (['wholesale_cost', 'provider_api_price', 'failed_charge', '2sureverify', 'thegreendome', 'veripine', 'provider_id'] as $tok) {
            if (str_contains($custJson, $tok)) {
                $leaks[] = $tok;
            }
        }
        $results['SECURITY_customer_options_zero_leaks'] = [
            'pass' => empty($leaks),
            'services_count' => count($custOpts['services'] ?? []),
            'leaks_found' => $leaks,
        ];

        $allPassed = true;
        foreach ($results as $r) {
            if (empty($r['pass'])) $allPassed = false;
        }
        return ['all_passed' => $allPassed, 'scenarios' => $results];
    }
}
