<?php
/**
 * @file FulfilmentRouterService.php
 * Unified Service Routing & Fulfilment Engine (Phase 3)
 *
 * Central decision engine governing:
 *   1. Resolving per-SKU fulfilment_mode ('provider_instant' | 'provider_async' | 'internal_manual')
 *   2. Enforcing strict eligibility, active provider & credential readiness (fail-closed)
 *   3. Prohibiting silent cross-mode fallbacks (never routes external failures to manual,
 *      never enables internal_manual on ineligible instant registry lookups)
 *   4. Capturing immutable per-order routing_snapshot, sla_due_at, and internal_fulfilment_cost
 *   5. Enforcing atomic dispatch locking & attempt accounting across order tables
 *   6. Managing administrator routing updates with mandatory change reason & full audit log
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;
use Throwable;

class FulfilmentRouterService
{
    public const VALID_MODES = ['provider_instant', 'provider_async', 'internal_manual'];

    public const INSTANT_REGISTRY_KEYS = [
        'nin_v1', 'nin_v2', 'nin_v3',
        'phone_v1', 'phone_v2', 'phone_v3',
        'demo_v1', 'demo_v2', 'demo_v3',
        'vnin_verification',
        'bvn_v1', 'bvn_v2', 'bvn_v3',
    ];

    public const NECO_MANUAL_ONLY_KEYS = [
        'NECO_NCEE_REGISTRATION',
        'neco_ncee_individual',
        'neco_ncee_bulk',
    ];

    public static function isManualOnlyService(string $serviceKey, string $categoryCode = ''): bool
    {
        $sk = trim($serviceKey);
        if (in_array($sk, self::NECO_MANUAL_ONLY_KEYS, true) || str_starts_with(strtolower($sk), 'neco_ncee')) {
            return true;
        }
        return strtolower(trim($categoryCode)) === 'education_exams';
    }

    public static function isSupportedByTheGreenDome(string $serviceKey, string $categoryCode = ''): bool
    {
        $sk = strtolower(trim($serviceKey));
        $cat = strtolower(trim($categoryCode));
        $blockedCategories = [
            'nin_modification',
            'bvn_modification',
            'enrolment',
            'nin_enrolment',
            'bvn_enrolment',
            'printing',
        ];
        if (in_array($cat, $blockedCategories, true)) {
            return false;
        }
        $allowedKeys = [
            'bvn_v1',
            'bvn_full',
            'nin_v1',
            'phone_v1',
            'demo_v1',
            'ipe_clearance',
            'validation',
            'nin_validation',
            'personalization',
            'nin_personalization',
            'personalization_2',
            'nin_personalization_2',
            'express_personalization',
            'nin_express_personalization',
        ];
        return in_array($sk, $allowedKeys, true);
    }

    private Database $db;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
    }

    private static function isValidCredentialValue(?string $raw): bool
    {
        $k = trim((string)$raw);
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

    /**
     * Checks whether a given provider row has usable server-side credentials configured.
     */
    public function hasProviderCredentials(string $providerId, ?array $providerRow = null): bool
    {
        $pid = strtolower(trim($providerId));
        if ($pid === '') {
            return false;
        }
        if ($pid === 'hambak_manual') {
            return $providerRow !== null && !empty($providerRow['is_active']);
        }
        if ($pid === '2sureverify') {
            if (self::isValidCredentialValue((string)($providerRow['api_key'] ?? '')) || self::isValidCredentialValue((string)(getenv('TWOSUREVERIFY_API_KEY') ?: ''))) {
                return true;
            }
            try {
                $cfg = require __DIR__ . '/../config/config.php';
                return self::isValidCredentialValue((string)($cfg['providers']['twosureverify']['api_key'] ?? ($cfg['providers']['2sureverify']['api_key'] ?? '')));
            } catch (Throwable) {
                return false;
            }
        }
        if ($pid === 'veripine') {
            if (self::isValidCredentialValue((string)($providerRow['api_key'] ?? '')) || self::isValidCredentialValue((string)(getenv('VERIPINE_API_KEY') ?: ''))) {
                return true;
            }
            try {
                $cfg = require __DIR__ . '/../config/config.php';
                return self::isValidCredentialValue((string)($cfg['providers']['veripine']['api_key'] ?? ''));
            } catch (Throwable) {
                return false;
            }
        }
        if ($pid === 'thegreendome') {
            if (self::isValidCredentialValue((string)($providerRow['api_key'] ?? '')) || self::isValidCredentialValue((string)(getenv('THEGREENDOME_API_KEY') ?: ''))) {
                return true;
            }
            try {
                $cfg = require __DIR__ . '/../config/config.php';
                return self::isValidCredentialValue((string)($cfg['providers']['thegreendome']['api_key'] ?? ''));
            } catch (Throwable) {
                return false;
            }
        }

        if ($providerRow === null) {
            return false;
        }
        return self::isValidCredentialValue((string)($providerRow['api_key'] ?? ''))
            || self::isValidCredentialValue((string)($providerRow['secret_key'] ?? ''));
    }

    /**
     * Normalizes raw service_catalogue + provider + mapping metadata into an authoritative route structure.
     */
    public function resolveRoute(string $serviceKey, ?string $providerIdOverride = null): ?array
    {
        $sk = trim($serviceKey);
        if ($sk === '') {
            return null;
        }

        $row = null;
        try {
            $row = $this->db->fetchOne(
                'SELECT s.*,
                        COALESCE(c.code, "nin_verification") AS category_code,
                        c.name AS category_name,
                        psm.id AS mapping_id,
                        psm.provider_endpoint AS mapping_endpoint,
                        psm.wholesale_cost AS mapping_wholesale_cost,
                        psm.is_active AS mapping_is_active,
                        psm.schema_verified AS mapping_schema_verified,
                        psm.schema_verification_notes AS mapping_schema_notes,
                        p.name AS provider_name,
                        p.provider_type AS provider_type,
                        p.is_active AS provider_is_active,
                        p.api_key AS provider_api_key,
                        p.secret_key AS provider_secret_key,
                        p.base_url AS provider_base_url
                 FROM service_catalogue s
                 LEFT JOIN service_categories c ON c.id = s.category_id
                 LEFT JOIN provider_service_mappings psm ON psm.provider_id = s.provider_id AND psm.service_key = s.service_key
                 LEFT JOIN providers p ON p.id = s.provider_id
                 WHERE s.service_key = :sk
                 LIMIT 1',
                ['sk' => $sk]
            );
        } catch (Throwable) {
            $row = $this->db->fetchOne(
                'SELECT s.*,
                        COALESCE(c.code, "nin_verification") AS category_code,
                        c.name AS category_name,
                        p.name AS provider_name,
                        p.provider_type AS provider_type,
                        p.is_active AS provider_is_active,
                        p.api_key AS provider_api_key,
                        p.secret_key AS provider_secret_key,
                        p.base_url AS provider_base_url
                 FROM service_catalogue s
                 LEFT JOIN service_categories c ON c.id = s.category_id
                 LEFT JOIN providers p ON p.id = s.provider_id
                 WHERE s.service_key = :sk
                 LIMIT 1',
                ['sk' => $sk]
            );
        }

        if (!$row) {
            return null;
        }

        $hambakDesk = null;
        try {
            $hambakDesk = $this->db->fetchOne('SELECT id, name, provider_type, is_active FROM providers WHERE id = "hambak_manual" LIMIT 1');
        } catch (Throwable) {
        }

        $overridePid = $providerIdOverride !== null ? strtolower(trim($providerIdOverride)) : '';
        $providerOverridden = false;

        $providerId = trim((string)($row['provider_id'] ?? '2sureverify'));
        $rawMode = strtolower(trim((string)($row['fulfilment_mode'] ?? '')));
        if (!in_array($rawMode, self::VALID_MODES, true)) {
            if ($providerId === 'hambak_manual') {
                $rawMode = 'internal_manual';
            } elseif (($row['processing_type'] ?? 'instant') === 'manual' || $sk === 'bvn_retrieval') {
                $rawMode = 'provider_async';
            } else {
                $rawMode = 'provider_instant';
            }
        }

        $providerName = (string)($row['provider_name'] ?? $providerId);
        $providerType = (string)($row['provider_type'] ?? 'identity');
        $providerRow = [
            'id' => $providerId,
            'is_active' => $row['provider_is_active'] ?? 0,
            'api_key' => $row['provider_api_key'] ?? '',
            'secret_key' => $row['provider_secret_key'] ?? '',
            'base_url' => $row['provider_base_url'] ?? '',
        ];
        $providerActive = !empty($row['provider_is_active']);
        $providerConfigured = $this->hasProviderCredentials($providerId, $providerRow);
        $hambakDeskActive = $hambakDesk !== null && !empty($hambakDesk['is_active']);
        $schemaVerified = array_key_exists('mapping_schema_verified', $row) && $row['mapping_schema_verified'] !== null
            ? !empty($row['mapping_schema_verified'])
            : !empty($row['provider_schema_verified']);
        $endpoint = trim((string)($row['mapping_endpoint'] ?? $row['endpoint'] ?? ''));
        $wholesaleCost = (float)($row['mapping_wholesale_cost'] ?? $row['wholesale_cost'] ?? 0.0);

        // Runtime-only provider override (never modifies service_catalogue)
        if ($overridePid !== '') {
            $providerOverridden = true;
            $providerId = $overridePid;
            if ($overridePid === 'hambak_manual') {
                $rawMode = 'internal_manual';
                $providerName = (string)($hambakDesk['name'] ?? 'HAMBAK Manual Fulfilment Desk');
                $providerType = (string)($hambakDesk['provider_type'] ?? 'internal');
                $providerActive = $hambakDeskActive;
                $providerConfigured = $hambakDeskActive;
                $endpoint = 'internal://hambak-manual';
                $wholesaleCost = 0.0;
                $schemaVerified = true;
            } else {
                $catLower = strtolower(trim((string)($row['category_code'] ?? '')));
                $skLower = strtolower($sk);
                $isAsyncService = ($row['processing_type'] ?? 'instant') === 'manual'
                    || $skLower === 'bvn_retrieval'
                    || in_array($catLower, ['nin_modification', 'bvn_modification', 'enrolment', 'nin_enrolment', 'additional_services'], true);
                if ($rawMode === 'internal_manual' || !in_array($rawMode, ['provider_instant', 'provider_async'], true)) {
                    $rawMode = $isAsyncService ? 'provider_async' : 'provider_instant';
                }

                $ovProv = null;
                try {
                    $ovProv = $this->db->fetchOne('SELECT * FROM providers WHERE LOWER(id) = :pid LIMIT 1', ['pid' => $overridePid]);
                } catch (Throwable) {
                }
                $ovMap = null;
                try {
                    $ovMap = $this->db->fetchOne(
                        'SELECT * FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk AND is_active = 1 LIMIT 1',
                        ['pid' => $overridePid, 'sk' => $sk]
                    );
                } catch (Throwable) {
                }

                $providerName = (string)($ovProv['name'] ?? $overridePid);
                $providerType = (string)($ovProv['provider_type'] ?? 'identity');
                $ovProviderRow = [
                    'id' => $overridePid,
                    'is_active' => $ovProv['is_active'] ?? 0,
                    'api_key' => $ovProv['api_key'] ?? '',
                    'secret_key' => $ovProv['secret_key'] ?? '',
                    'base_url' => $ovProv['base_url'] ?? '',
                ];
                $providerActive = !empty($ovProv['is_active']);
                $providerConfigured = $this->hasProviderCredentials($overridePid, $ovProviderRow);
                $endpoint = trim((string)($ovMap['provider_endpoint'] ?? $row['endpoint'] ?? ''));
                $wholesaleCost = $ovMap ? (float)($ovMap['wholesale_cost'] ?? 0.0) : 0.0;
                $schemaVerified = $ovMap && array_key_exists('schema_verified', $ovMap) && $ovMap['schema_verified'] !== null
                    ? !empty($ovMap['schema_verified'])
                    : !empty($row['provider_schema_verified']);
            }
        }

        $slaHours = isset($row['sla_hours']) && $row['sla_hours'] !== null ? (int)$row['sla_hours'] : null;
        if ($slaHours === null && $rawMode !== 'provider_instant') {
            $slaHours = $sk === 'bvn_retrieval' ? 24 : 72;
        }

        $internalCost = (float)($row['internal_fulfilment_cost'] ?? 0.0);
        $sellingPrice = (float)($row['selling_price'] ?? 0.0);

        return [
            'service_id' => (string)$row['id'],
            'service_key' => (string)$row['service_key'],
            'name' => (string)($row['name'] ?? $sk),
            'category_id' => (string)($row['category_id'] ?? ''),
            'category_code' => (string)($row['category_code'] ?? ''),
            'category_name' => (string)($row['category_name'] ?? ''),
            'is_active' => !empty($row['is_active']),
            'is_refundable' => !isset($row['is_refundable']) || !empty($row['is_refundable']),
            'fulfilment_mode' => $rawMode,
            'provider_id' => $providerId,
            'provider_name' => $providerName,
            'provider_type' => $providerType,
            'endpoint' => $endpoint,
            'selling_price' => $sellingPrice,
            'wholesale_cost' => $wholesaleCost,
            'internal_fulfilment_cost' => $internalCost,
            'sla_hours' => $slaHours,
            'internal_manual_eligible' => !empty($row['internal_manual_eligible']),
            'provider_schema_verified' => $schemaVerified,
            'eligibility_notes' => (string)($row['eligibility_notes'] ?? ''),
            'provider_active' => $providerActive,
            'provider_configured' => $providerConfigured,
            'hambak_manual_active' => $hambakDeskActive,
            'estimated_turnaround' => (string)($row['estimated_turnaround'] ?? ''),
            'routing_initialized_at' => $row['routing_initialized_at'] ?? null,
            'routing_updated_at' => $row['routing_updated_at'] ?? null,
            'routing_updated_by' => $row['routing_updated_by'] ?? null,
            'provider_overridden' => $providerOverridden,
            'service_row' => $row,
        ];
    }

    /**
     * Strict fail-closed validation for external provider dispatch.
     * NEVER allows fallback from unconfigured/disabled external provider to internal_manual.
     */
    public function canDispatchExternal(array $route): array
    {
        if (empty($route['is_active'])) {
            return [
                'allowed' => false,
                'code' => 422,
                'reason' => 'Service is disabled in service_catalogue.',
                'customer_message' => 'This service is currently unavailable.',
            ];
        }

        $mode = (string)($route['fulfilment_mode'] ?? '');
        $pid = strtolower(trim((string)($route['provider_id'] ?? '')));
        $catCode = strtolower(trim((string)($route['category_code'] ?? '')));
        $sk = (string)($route['service_key'] ?? '');

        if (self::isManualOnlyService($sk, $catCode)) {
            return [
                'allowed' => false,
                'code' => 422,
                'reason' => 'NECO NCEE registration is strictly manual-only (HAMBAK MANUAL) and must never dispatch to an external provider.',
                'customer_message' => 'This service uses internal manual fulfilment.',
            ];
        }

        if ($mode === 'internal_manual' || $pid === 'hambak_manual') {
            return [
                'allowed' => false,
                'code' => 422,
                'reason' => 'Service is routed to internal_manual and must not be dispatched to an external provider.',
                'customer_message' => 'This service uses internal manual fulfilment.',
            ];
        }

        if ($pid === 'veripine' && in_array($catCode, ['nin_modification', 'bvn_modification', 'enrolment', 'nin_enrolment', 'additional_services'], true)) {
            return [
                'allowed' => false,
                'code' => 503,
                'reason' => "External provider 'veripine' does not support verified modification/enrolment document upload schemas.",
                'customer_message' => 'This service is temporarily unavailable for external automated dispatch. Please contact support.',
            ];
        }

        if ($pid === 'thegreendome' && !self::isSupportedByTheGreenDome($sk, $catCode)) {
            return [
                'allowed' => false,
                'code' => 503,
                'reason' => "External provider 'thegreendome' does not support service '{$sk}' ({$catCode}).",
                'customer_message' => 'This service is temporarily unavailable for external automated dispatch. Please contact support.',
            ];
        }

        $skLower = strtolower(trim($sk));
        if (in_array($skLower, ['express_personalization', 'nin_express_personalization', 'expresspersonalization'], true)) {
            if ($pid !== 'thegreendome') {
                return [
                    'allowed' => false,
                    'code' => 503,
                    'reason' => "External provider '{$pid}' does not support Express Personalization ('{$sk}').",
                    'customer_message' => 'Express Personalisation is currently unavailable.',
                ];
            }
            if ((float)($route['wholesale_cost'] ?? 0) <= 0) {
                return [
                    'allowed' => false,
                    'code' => 503,
                    'reason' => "Express Personalization ('{$sk}') endpoint and wholesale cost are not confirmed.",
                    'customer_message' => 'Express Personalisation is currently unavailable pending tariff confirmation.',
                ];
            }
        }

        if (!in_array($mode, ['provider_instant', 'provider_async'], true)) {
            return [
                'allowed' => false,
                'code' => 422,
                'reason' => 'Unsupported fulfilment_mode for external dispatch: ' . $mode,
                'customer_message' => 'This service is currently unavailable. Please contact support.',
            ];
        }

        if (empty($route['provider_active'])) {
            return [
                'allowed' => false,
                'code' => 503,
                'reason' => "External provider '{$pid}' is inactive.",
                'customer_message' => 'This service is temporarily unavailable. Please try again later, or contact support on WhatsApp for faster assistance.',
            ];
        }

        if (empty($route['provider_configured'])) {
            return [
                'allowed' => false,
                'code' => 503,
                'reason' => "External provider '{$pid}' is not configured with API credentials.",
                'customer_message' => 'We could not process your request at this time. Please try again later, or contact support on WhatsApp for faster assistance.',
            ];
        }

        if (trim((string)($route['endpoint'] ?? '')) === '') {
            return [
                'allowed' => false,
                'code' => 503,
                'reason' => "No external provider endpoint configured for {$route['service_key']}.",
                'customer_message' => 'This service is temporarily unavailable. Please try again later.',
            ];
        }

        return ['allowed' => true, 'code' => 200, 'reason' => null, 'customer_message' => null];
    }

    /**
     * Strict fail-closed validation for HAMBAK MANUAL fulfilment.
     */
    public function canRouteManual(array $route): array
    {
        if (empty($route['is_active'])) {
            return [
                'allowed' => false,
                'code' => 422,
                'reason' => 'Service is disabled in service_catalogue.',
                'customer_message' => 'This service is currently unavailable.',
            ];
        }

        if (($route['fulfilment_mode'] ?? '') !== 'internal_manual') {
            return [
                'allowed' => false,
                'code' => 422,
                'reason' => 'Service fulfilment_mode is not internal_manual.',
                'customer_message' => 'Invalid fulfilment routing for this request.',
            ];
        }

        if (empty($route['internal_manual_eligible'])) {
            return [
                'allowed' => false,
                'code' => 503,
                'reason' => 'Service is marked internal_manual_eligible = 0 (ineligible for HAMBAK MANUAL).',
                'customer_message' => 'This service is currently unavailable for manual processing. Please try again later or contact support.',
            ];
        }

        if (empty($route['hambak_manual_active'])) {
            return [
                'allowed' => false,
                'code' => 503,
                'reason' => 'HAMBAK Internal Fulfilment Desk provider (hambak_manual) is inactive.',
                'customer_message' => 'This service is currently offline. Please try again later or contact support.',
            ];
        }

        $sla = (int)($route['sla_hours'] ?? 0);
        if ($sla <= 0) {
            return [
                'allowed' => false,
                'code' => 422,
                'reason' => 'Manual service must define a positive sla_hours value.',
                'customer_message' => 'Service turnaround configuration is incomplete. Please contact support.',
            ];
        }

        return ['allowed' => true, 'code' => 200, 'reason' => null, 'customer_message' => null];
    }

    /**
     * Builds the immutable order-creation routing snapshot & SLA fields.
     * Existing orders retain this snapshot permanently even if catalog routing changes later.
     */
    public function buildOrderRoutingMetadata(array $route): array
    {
        $mode = (string)$route['fulfilment_mode'];
        $isManual = ($mode === 'internal_manual');
        $providerId = $isManual ? 'hambak_manual' : (string)$route['provider_id'];
        $slaHours = isset($route['sla_hours']) && (int)$route['sla_hours'] > 0 ? (int)$route['sla_hours'] : null;
        $slaDueAt = null;
        if ($mode !== 'provider_instant' && $slaHours !== null && $slaHours > 0) {
            $slaDueAt = date('Y-m-d H:i:s', time() + ($slaHours * 3600));
        }

        $internalCost = $isManual ? max(0.0, (float)($route['internal_fulfilment_cost'] ?? 0.0)) : 0.0;
        $wholesaleCost = $isManual ? 0.0 : max(0.0, (float)($route['wholesale_cost'] ?? 0.0));

        $snapshot = [
            'service_key' => (string)$route['service_key'],
            'service_name' => (string)$route['name'],
            'fulfilment_mode' => $mode,
            'provider_id' => $providerId,
            'endpoint' => $isManual ? 'internal://hambak-manual' : (string)$route['endpoint'],
            'selling_price' => round((float)($route['selling_price'] ?? 0.0), 2),
            'wholesale_cost' => round($wholesaleCost, 2),
            'internal_fulfilment_cost' => round($internalCost, 2),
            'sla_hours' => $slaHours,
            'sla_due_at' => $slaDueAt,
            'internal_manual_eligible' => !empty($route['internal_manual_eligible']),
            'provider_schema_verified' => !empty($route['provider_schema_verified']),
            'captured_at' => gmdate('c'),
        ];

        return [
            'fulfilment_mode' => $mode,
            'provider_id' => $providerId,
            'endpoint' => $isManual ? 'internal://hambak-manual' : (string)$route['endpoint'],
            'sla_hours' => $slaHours,
            'sla_due_at' => $slaDueAt,
            'internal_fulfilment_cost' => $internalCost,
            'provider_cost_estimate' => $wholesaleCost,
            'routing_snapshot_json' => json_encode($snapshot, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            'routing_snapshot' => $snapshot,
        ];
    }

    /**
     * Checks immutable order-level routing provenance (NEVER reads service_catalogue).
     */
    public static function isInternalManualOrder(array $row): bool
    {
        $mode = strtolower(trim((string)($row['fulfilment_mode'] ?? '')));
        if ($mode === 'internal_manual') {
            return true;
        }
        if ($mode === 'provider_instant' || $mode === 'provider_async') {
            return false;
        }

        $snap = self::extractOrderRoutingSnapshot($row);
        if (!empty($snap['fulfilment_mode'])) {
            return strtolower(trim((string)$snap['fulfilment_mode'])) === 'internal_manual';
        }

        $pid = strtolower(trim((string)($row['provider_id'] ?? $row['provider'] ?? '')));
        return $pid === 'hambak_manual';
    }

    public static function extractOrderRoutingSnapshot(array $row): array
    {
        $raw = $row['routing_snapshot'] ?? null;
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && trim($raw) !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                return $decoded;
            }
        }
        return [];
    }

    /**
     * Acquires a 3-minute atomic dispatch lock on an order row to stop concurrent duplicate upstream calls.
     */
    public function acquireDispatchLock(string $table, string $recordId): bool
    {
        if (!in_array($table, ['modification_requests', 'enrolment_orders', 'verification_records'], true)) {
            return false;
        }
        try {
            $affected = $this->db->execute(
                "UPDATE `{$table}`
                 SET dispatch_locked_at = NOW(),
                     dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1
                 WHERE id = :id
                   AND (dispatch_locked_at IS NULL OR dispatch_locked_at < DATE_SUB(NOW(), INTERVAL 3 MINUTE))",
                ['id' => $recordId]
            );
            return $affected > 0;
        } catch (Throwable $e) {
            Security::logPrivateError('FulfilmentDispatchLock', $e, [
                'table' => $table,
                'record_id' => $recordId,
            ]);
            return false;
        }
    }

    public function releaseDispatchLock(string $table, string $recordId, ?string $lastError = null): void
    {
        if (!in_array($table, ['modification_requests', 'enrolment_orders', 'verification_records'], true)) {
            return;
        }
        try {
            $this->db->execute(
                "UPDATE `{$table}`
                 SET dispatch_locked_at = NULL,
                     last_dispatch_error = :err
                 WHERE id = :id",
                [
                    'err' => $lastError !== null && trim($lastError) !== '' ? substr(trim($lastError), 0, 1000) : null,
                    'id' => $recordId,
                ]
            );
        } catch (Throwable) {
        }
    }

    /**
     * Aggregates historical and active application counts per service_key across
     * verification_records, modification_requests, and enrolment_orders broken down by
     * execution mode (provider_instant / provider_async / internal_manual) and status
     * (pending vs completed vs failed_refunded).
     */
    private function fetchApplicationCountsByService(): array
    {
        $byService = [];
        $summary = [
            'total' => 0,
            'pending' => 0,
            'completed' => 0,
            'failed_refunded' => 0,
            'by_mode' => [
                'provider_instant' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                'provider_async' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                'internal_manual' => ['total' => 0, 'pending' => 0, 'completed' => 0],
            ],
        ];

        $accumulate = static function (array $rows, string $defaultExternalMode) use (&$byService, &$summary): void {
            foreach ($rows as $row) {
                $sk = trim((string)($row['service_key'] ?? ''));
                if ($sk === '') {
                    continue;
                }
                $cnt = (int)($row['cnt'] ?? 0);
                if ($cnt <= 0) {
                    continue;
                }
                $rawMode = strtolower(trim((string)($row['eff_mode'] ?? '')));
                $mode = in_array($rawMode, self::VALID_MODES, true) ? $rawMode : $defaultExternalMode;
                $st = strtolower(trim((string)($row['status'] ?? 'pending')));

                if (!isset($byService[$sk])) {
                    $byService[$sk] = [
                        'total' => 0,
                        'pending' => 0,
                        'completed' => 0,
                        'failed_refunded' => 0,
                        'by_mode' => [
                            'provider_instant' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                            'provider_async' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                            'internal_manual' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                        ],
                    ];
                }

                $bucket = 'pending';
                if ($st === 'completed') {
                    $bucket = 'completed';
                } elseif (in_array($st, ['failed', 'rejected', 'refunded'], true)) {
                    $bucket = 'failed_refunded';
                }

                $byService[$sk]['total'] += $cnt;
                $byService[$sk][$bucket] += $cnt;
                $byService[$sk]['by_mode'][$mode]['total'] += $cnt;
                if ($bucket === 'pending' || $bucket === 'completed') {
                    $byService[$sk]['by_mode'][$mode][$bucket] += $cnt;
                }

                $summary['total'] += $cnt;
                $summary[$bucket] += $cnt;
                $summary['by_mode'][$mode]['total'] += $cnt;
                if ($bucket === 'pending' || $bucket === 'completed') {
                    $summary['by_mode'][$mode][$bucket] += $cnt;
                }
            }
        };

        try {
            $vRows = $this->db->fetchAll(
                'SELECT COALESCE(NULLIF(TRIM(service_key), ""), verification_type) AS service_key,
                        CASE
                            WHEN LOWER(COALESCE(fulfilment_mode, "")) IN ("provider_instant", "provider_async", "internal_manual") THEN LOWER(fulfilment_mode)
                            WHEN LOWER(COALESCE(provider, "")) = "hambak_manual" THEN "internal_manual"
                            ELSE "provider_instant"
                        END AS eff_mode,
                        LOWER(COALESCE(status, "pending")) AS status,
                        COUNT(*) AS cnt
                 FROM verification_records
                 GROUP BY service_key, eff_mode, status'
            );
            $accumulate($vRows, 'provider_instant');
        } catch (Throwable) {
        }

        try {
            $mRows = $this->db->fetchAll(
                'SELECT modification_type AS service_key,
                        CASE
                            WHEN LOWER(COALESCE(fulfilment_mode, "")) IN ("provider_instant", "provider_async", "internal_manual") THEN LOWER(fulfilment_mode)
                            WHEN LOWER(COALESCE(provider_id, "")) = "hambak_manual" THEN "internal_manual"
                            ELSE "provider_async"
                        END AS eff_mode,
                        LOWER(COALESCE(status, "pending")) AS status,
                        COUNT(*) AS cnt
                 FROM modification_requests
                 GROUP BY service_key, eff_mode, status'
            );
            $accumulate($mRows, 'provider_async');
        } catch (Throwable) {
        }

        try {
            $eRows = $this->db->fetchAll(
                'SELECT service_key,
                        CASE
                            WHEN LOWER(COALESCE(fulfilment_mode, "")) IN ("provider_instant", "provider_async", "internal_manual") THEN LOWER(fulfilment_mode)
                            WHEN LOWER(COALESCE(provider_id, "")) = "hambak_manual" THEN "internal_manual"
                            ELSE "provider_async"
                        END AS eff_mode,
                        LOWER(COALESCE(status, "pending")) AS status,
                        COUNT(*) AS cnt
                 FROM enrolment_orders
                 GROUP BY service_key, eff_mode, status'
            );
            $accumulate($eRows, 'provider_async');
        } catch (Throwable) {
        }

        try {
            $necoRows = $this->db->fetchAll(
                'SELECT service_key,
                        "internal_manual" AS eff_mode,
                        LOWER(COALESCE(status, "pending")) AS status,
                        COUNT(*) AS cnt
                 FROM neco_registration_batches
                 WHERE status <> "draft"
                 GROUP BY service_key, status'
            );
            $accumulate($necoRows, 'internal_manual');
        } catch (Throwable) {
        }

        return [
            'by_service' => $byService,
            'summary' => $summary,
        ];
    }

    /**
     * Lists all catalog services with full Phase 2/3/4 routing, schema verification,
     * provider readiness, cost, SLA, and application count metrics.
     */
    public function listServicesWithRouting(): array
    {
        try {
            SchemaSync::syncManualCostSchemaAndDefaults($this->db);
        } catch (Throwable) {
        }

        $hambakDesk = null;
        $providers = [];
        try {
            $provRows = $this->db->fetchAll('SELECT id, name, provider_type, is_active, is_default, base_url, api_key, secret_key FROM providers ORDER BY name ASC');
            foreach ($provRows as $pr) {
                $pid = strtolower((string)$pr['id']);
                if ($pid === 'hambak_manual') {
                    $hambakDesk = $pr;
                }
                $providers[] = [
                    'id' => (string)$pr['id'],
                    'name' => (string)$pr['name'],
                    'provider_type' => (string)($pr['provider_type'] ?? 'identity'),
                    'is_active' => !empty($pr['is_active']),
                    'is_default' => !empty($pr['is_default']),
                    'is_configured' => $this->hasProviderCredentials($pid, $pr),
                ];
            }
        } catch (Throwable) {
        }

        $countsData = $this->fetchApplicationCountsByService();
        $countsByService = $countsData['by_service'];
        $appSummary = $countsData['summary'];

        $rows = $this->db->fetchAll(
            'SELECT s.id, s.category_id, s.service_key, s.service_key AS `key`, s.name, s.description,
                    s.selling_price, s.selling_price AS price, s.wholesale_cost,
                    s.provider_id, s.provider_id AS provider, s.endpoint, s.is_active,
                    s.processing_type, s.manual_label, s.estimated_turnaround, s.is_refundable,
                    s.fulfilment_mode, s.internal_fulfilment_cost, s.sla_hours, s.turnaround_unit,
                    s.manual_cost_updated_at, s.manual_cost_updated_by,
                    s.internal_manual_eligible, s.provider_schema_verified, s.eligibility_notes,
                    s.routing_initialized_at, s.routing_updated_at, s.routing_updated_by,
                    COALESCE(c.code, "nin_verification") AS category_code,
                    COALESCE(c.name, "Identity Services") AS category_name,
                    psm.provider_endpoint AS mapping_endpoint,
                    psm.provider_plan_code AS mapping_plan_code,
                    psm.schema_verified AS mapping_schema_verified,
                    psm.schema_verification_notes AS mapping_schema_notes,
                    p.name AS provider_name,
                    p.provider_type AS provider_type,
                    p.is_active AS provider_is_active,
                    p.api_key AS provider_api_key,
                    p.secret_key AS provider_secret_key
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             LEFT JOIN provider_service_mappings psm ON psm.provider_id = s.provider_id AND psm.service_key = s.service_key
             LEFT JOIN providers p ON p.id = s.provider_id
             ORDER BY c.display_order ASC, s.name ASC'
        );

        foreach ($rows as &$r) {
            $mode = strtolower(trim((string)($r['fulfilment_mode'] ?? '')));
            if (!in_array($mode, self::VALID_MODES, true)) {
                $mode = (($r['provider_id'] ?? '') === 'hambak_manual')
                    ? 'internal_manual'
                    : (($r['processing_type'] ?? 'instant') === 'manual' ? 'provider_async' : 'provider_instant');
            }
            $r['fulfilment_mode'] = $mode;
            $r['price'] = (float)$r['price'];
            $r['selling_price'] = (float)$r['selling_price'];
            $r['wholesale_cost'] = (float)$r['wholesale_cost'];
            $r['internal_fulfilment_cost'] = (float)($r['internal_fulfilment_cost'] ?? 0);
            $r['sla_hours'] = $r['sla_hours'] !== null ? (int)$r['sla_hours'] : null;
            $r['is_active'] = !empty($r['is_active']);
            $r['enabled'] = $r['is_active'];
            $r['is_refundable'] = !isset($r['is_refundable']) || !empty($r['is_refundable']);
            $r['internal_manual_eligible'] = !empty($r['internal_manual_eligible']);
            $r['provider_schema_verified'] = $r['mapping_schema_verified'] !== null
                ? !empty($r['mapping_schema_verified'])
                : !empty($r['provider_schema_verified']);
            $r['provider_is_active'] = !empty($r['provider_is_active']);
            $r['provider_type'] = (string)($r['provider_type'] ?? 'identity');
            $r['provider_is_configured'] = $this->hasProviderCredentials((string)$r['provider_id'], [
                'id' => $r['provider_id'],
                'is_active' => $r['provider_is_active'],
                'api_key' => $r['provider_api_key'] ?? '',
                'secret_key' => $r['provider_secret_key'] ?? '',
            ]);
            // Never return provider secret fields
            unset($r['provider_api_key'], $r['provider_secret_key']);

            $r['is_instant_registry_sku'] = in_array((string)$r['service_key'], self::INSTANT_REGISTRY_KEYS, true);
            $r['category'] = (string)$r['category_code'];

            $activeCost = $mode === 'internal_manual' ? $r['internal_fulfilment_cost'] : $r['wholesale_cost'];
            $margin = $r['selling_price'] - $activeCost;
            $r['active_cost'] = round($activeCost, 2);
            $r['profit_per_transaction'] = round($margin, 2);
            $r['margin_percent'] = $r['selling_price'] > 0 ? (int)round(($margin / $r['selling_price']) * 100) : 0;

            $manualMargin = round($r['selling_price'] - $r['internal_fulfilment_cost'], 2);
            $r['manual_margin'] = $manualMargin;
            $r['manual_margin_percent'] = $r['selling_price'] > 0 ? round(($manualMargin / $r['selling_price']) * 100, 1) : 0.0;
            $hasExtCost = $r['wholesale_cost'] > 0;
            $extMargin = $hasExtCost ? round($r['selling_price'] - $r['wholesale_cost'], 2) : null;
            $r['external_margin'] = $extMargin;
            $r['external_margin_percent'] = ($hasExtCost && $r['selling_price'] > 0) ? round(($extMargin / $r['selling_price']) * 100, 1) : null;
            $r['turnaround_unit'] = strtolower((string)($r['turnaround_unit'] ?? '')) === 'days' ? 'days' : 'hours';

            $sk = (string)$r['service_key'];
            $r['application_counts'] = $countsByService[$sk] ?? [
                'total' => 0,
                'pending' => 0,
                'completed' => 0,
                'failed_refunded' => 0,
                'by_mode' => [
                    'provider_instant' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                    'provider_async' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                    'internal_manual' => ['total' => 0, 'pending' => 0, 'completed' => 0],
                ],
            ];
        }
        unset($r);

        $mappingsData = $this->listProviderMappings();

        return [
            'services' => $rows,
            'providers' => $providers,
            'hambak_manual_active' => $hambakDesk !== null && !empty($hambakDesk['is_active']),
            'application_summary' => $appSummary,
            'provider_mappings' => $mappingsData['mappings'],
        ];
    }

    /**
     * Validates and applies a routing configuration change for a single SKU, writing
     * an immutable entry to service_routing_audit_logs + audit_logs.
     */
    public function updateServiceRouting(string $serviceKey, array $payload, array $actor, string $ipAddress): array
    {
        $sk = trim($serviceKey);
        if ($sk === '') {
            return ['ok' => false, 'code' => 422, 'message' => 'Service key is required.'];
        }

        $reason = trim((string)($payload['reason'] ?? ''));
        if (strlen($reason) < 5) {
            return ['ok' => false, 'code' => 422, 'message' => 'A mandatory change reason (minimum 5 characters) is required for every routing change.'];
        }

        $current = $this->resolveRoute($sk);
        if (!$current) {
            return ['ok' => false, 'code' => 404, 'message' => "Service '{$sk}' not found."];
        }

        $targetMode = strtolower(trim((string)($payload['fulfilment_mode'] ?? $current['fulfilment_mode'])));
        if (!in_array($targetMode, self::VALID_MODES, true)) {
            return ['ok' => false, 'code' => 422, 'message' => "Invalid fulfilment_mode '{$targetMode}'."];
        }

        $isInstantLookup = in_array($sk, self::INSTANT_REGISTRY_KEYS, true);
        $isManualOnly = self::isManualOnlyService($sk, (string)($current['category_code'] ?? ''));
        $targetEligible = array_key_exists('internal_manual_eligible', $payload)
            ? !empty($payload['internal_manual_eligible'])
            : (bool)$current['internal_manual_eligible'];

        if ($isManualOnly && ($targetMode !== 'internal_manual' || !$targetEligible)) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => "NECO NCEE service '{$sk}' is strictly manual-only (HAMBAK MANUAL) and cannot be routed to external providers.",
            ];
        }

        if ($isInstantLookup && $targetEligible) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => "Real-time NIN/BVN registry verification SKU '{$sk}' cannot be marked eligible for HAMBAK MANUAL.",
            ];
        }

        if ($isInstantLookup && $targetMode === 'internal_manual') {
            return [
                'ok' => false,
                'code' => 422,
                'message' => "Real-time NIN/BVN registry verification SKU '{$sk}' cannot use internal_manual fulfilment.",
            ];
        }

        if ($targetMode === 'internal_manual') {
            if (!$targetEligible) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => "Service '{$sk}' is not authorized for HAMBAK MANUAL (internal_manual_eligible is disabled).",
                ];
            }
            if (empty($current['hambak_manual_active'])) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => 'HAMBAK Internal Fulfilment Desk (hambak_manual) must be active in Providers before switching any service to internal_manual.',
                ];
            }
        }

        $targetProvider = trim((string)($payload['provider_id'] ?? $current['provider_id']));
        if ($targetMode === 'internal_manual') {
            $targetProvider = 'hambak_manual';
        } elseif ($targetProvider === '' || $targetProvider === 'hambak_manual') {
            $targetProvider = '2sureverify';
        }

        // Verify target external provider exists, is compatible with identity/verification services, and has usable configuration
        $providerRow = $this->db->fetchOne('SELECT id, name, provider_type, is_active, api_key, secret_key FROM providers WHERE id = :pid LIMIT 1', ['pid' => $targetProvider]);
        if (!$providerRow) {
            return ['ok' => false, 'code' => 422, 'message' => "Provider '{$targetProvider}' does not exist."];
        }
        if ($targetMode !== 'internal_manual') {
            $catLower = strtolower(trim((string)($current['category_code'] ?? '')));
            if (in_array(strtolower($sk), ['nin_express_personalization', 'express_personalization', 'expresspersonalization'], true)) {
                if (strtolower($targetProvider) !== 'thegreendome') {
                    return [
                        'ok' => false,
                        'code' => 422,
                        'message' => 'Express Personalisation cannot be routed to ' . $targetProvider . '. It remains unconfirmed and inactive pending exact endpoint and wholesale tariff verification.',
                    ];
                }
                $targetExpressCost = array_key_exists('wholesale_cost', $payload)
                    ? (float)$payload['wholesale_cost']
                    : (float)($current['wholesale_cost'] ?? 0);
                if (!empty($payload['is_active']) && $targetExpressCost <= 0) {
                    return [
                        'ok' => false,
                        'code' => 422,
                        'message' => 'Express Personalisation cannot be activated until exact endpoint and positive wholesale cost are confirmed.',
                    ];
                }
            }
            if (strtolower($targetProvider) === 'veripine' && !in_array($sk, self::INSTANT_REGISTRY_KEYS, true)) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => 'Veripine only supports instant NIN, BVN, Phone, and Demographic lookups. Route this SKU to 2SureVerify, TheGreenDome, or HAMBAK MANUAL.',
                ];
            }
            if (strtolower($targetProvider) === 'thegreendome' && !self::isSupportedByTheGreenDome($sk, $catLower)) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => 'TheGreenDome supports BVN, NIN, Phone, Demographic verification plus IPE Clearance, NIN Validation, and Personalisation only. Route modification/enrolment/NPC/delinking SKUs to 2SureVerify or HAMBAK MANUAL.',
                ];
            }
            $pType = strtolower(trim((string)($providerRow['provider_type'] ?? '')));
            if (!in_array($pType, ['identity', 'verification'], true)) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => "Provider '{$targetProvider}' (type '{$pType}') cannot be assigned to identity/verification/modification routing.",
                ];
            }
            if (empty($providerRow['is_active']) || !$this->hasProviderCredentials($targetProvider, $providerRow)) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => "Provider '{$targetProvider}' is inactive or missing server credentials and cannot be assigned for automated dispatch.",
                ];
            }
        }

        $targetSchemaVerified = array_key_exists('provider_schema_verified', $payload)
            ? !empty($payload['provider_schema_verified'])
            : (bool)$current['provider_schema_verified'];
        $targetEndpoint = trim((string)($current['endpoint'] ?? ''));
        $mappedWholesale = null;

        $providerSwitched = isset($payload['provider_id'])
            && strtolower($targetProvider) !== strtolower((string)$current['provider_id'])
            && $targetMode !== 'internal_manual';
        $wholesaleExplicitlyChanged = array_key_exists('wholesale_cost', $payload)
            && abs((float)$payload['wholesale_cost'] - (float)$current['wholesale_cost']) >= 0.01;

        if ($providerSwitched) {
            if (strtolower($targetProvider) === 'thegreendome') {
                SchemaSync::syncTheGreenDomeMappings($this->db);
            }
            // Re-check mapping endpoint, wholesale tariff, and schema verification for the newly selected external provider
            try {
                $psmRow = $this->db->fetchOne(
                    'SELECT provider_endpoint, wholesale_cost, schema_verified FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk LIMIT 1',
                    ['pid' => strtolower($targetProvider), 'sk' => $sk]
                );
                if (!array_key_exists('provider_schema_verified', $payload)) {
                    $isExpressKey = in_array(strtolower($sk), ['express_personalization', 'nin_express_personalization', 'expresspersonalization'], true);
                    $targetSchemaVerified = $psmRow ? !empty($psmRow['schema_verified']) : (strtolower($targetProvider) === 'thegreendome' && !$isExpressKey);
                }
                if ($psmRow) {
                    if (!empty($psmRow['provider_endpoint'])) {
                        $targetEndpoint = trim((string)$psmRow['provider_endpoint']);
                    }
                    if (isset($psmRow['wholesale_cost']) && is_numeric($psmRow['wholesale_cost']) && (float)$psmRow['wholesale_cost'] > 0) {
                        $mappedWholesale = round((float)$psmRow['wholesale_cost'], 2);
                    }
                } elseif (strtolower($targetProvider) === 'thegreendome') {
                    $tgdTariffs = \HambakTech\Adapters\Verification\TheGreenDomeAdapter::getCatalogTariffs();
                    if (isset($tgdTariffs[$sk])) {
                        $targetEndpoint = (string)$tgdTariffs[$sk]['endpoint'];
                        $mappedWholesale = (float)$tgdTariffs[$sk]['wholesale_cost'];
                    }
                }
            } catch (Throwable) {
            }
        }

        if ($providerSwitched && $mappedWholesale !== null && !$wholesaleExplicitlyChanged) {
            $targetWholesale = $mappedWholesale;
        } else {
            $targetWholesale = array_key_exists('wholesale_cost', $payload)
                ? max(0.0, (float)$payload['wholesale_cost'])
                : ($mappedWholesale !== null ? $mappedWholesale : (float)$current['wholesale_cost']);
        }
        $targetInternalCost = array_key_exists('internal_fulfilment_cost', $payload)
            ? max(0.0, (float)$payload['internal_fulfilment_cost'])
            : (float)$current['internal_fulfilment_cost'];
        $targetSelling = array_key_exists('selling_price', $payload)
            ? max(0.0, (float)$payload['selling_price'])
            : (float)$current['selling_price'];

        if ($targetMode === 'internal_manual' && $targetSelling < $targetInternalCost) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => 'Customer selling price cannot be lower than internal fulfilment cost.',
            ];
        }
        if ($targetMode !== 'internal_manual' && $targetSelling < $targetWholesale) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => 'Customer selling price cannot be lower than external provider wholesale cost.',
            ];
        }

        $targetSla = array_key_exists('sla_hours', $payload)
            ? ($payload['sla_hours'] === null || $payload['sla_hours'] === '' ? null : (int)$payload['sla_hours'])
            : $current['sla_hours'];
        if ($targetMode === 'internal_manual' && ($targetSla === null || $targetSla <= 0)) {
            $targetSla = 72;
        } elseif ($targetMode === 'provider_async' && ($targetSla === null || $targetSla <= 0)) {
            $targetSla = $sk === 'bvn_retrieval' ? 24 : 72;
        } elseif ($targetMode === 'provider_instant') {
            $targetSla = null;
        }

        $targetProcessingType = $targetMode === 'provider_instant' ? 'instant' : 'manual';
        $targetManualLabel = trim((string)($payload['manual_label'] ?? ($targetMode === 'internal_manual' ? 'Manual Processing' : ($targetMode === 'provider_async' ? 'Provider Async Processing' : 'Instant Registry'))));
        $targetNotes = array_key_exists('eligibility_notes', $payload)
            ? trim((string)$payload['eligibility_notes'])
            : (string)$current['eligibility_notes'];
        $targetActive = array_key_exists('is_active', $payload)
            ? (!empty($payload['is_active']) ? 1 : 0)
            : (!empty($current['is_active']) ? 1 : 0);

        $this->db->withTransaction(function () use (
            $sk,
            $current,
            $targetMode,
            $targetProvider,
            $targetEndpoint,
            $targetEligible,
            $targetSchemaVerified,
            $targetWholesale,
            $targetInternalCost,
            $targetSelling,
            $targetSla,
            $targetProcessingType,
            $targetManualLabel,
            $targetNotes,
            $targetActive,
            $reason,
            $actor,
            $ipAddress,
            $providerSwitched,
            $wholesaleExplicitlyChanged
        ): void {
            $this->db->execute(
                'UPDATE service_catalogue
                 SET fulfilment_mode = :mode,
                     provider_id = :pid,
                     endpoint = :ep,
                     processing_type = :pt,
                     manual_label = :ml,
                     internal_manual_eligible = :ime,
                     provider_schema_verified = :psv,
                     wholesale_cost = :wc,
                     internal_fulfilment_cost = :ifc,
                     selling_price = :sp,
                     sla_hours = :sla,
                     eligibility_notes = :notes,
                     is_active = :act,
                     routing_updated_at = NOW(),
                     routing_updated_by = :uid,
                     updated_at = NOW()
                 WHERE service_key = :sk',
                [
                    'mode' => $targetMode,
                    'pid' => $targetProvider,
                    'ep' => $targetEndpoint,
                    'pt' => $targetProcessingType,
                    'ml' => $targetManualLabel,
                    'ime' => $targetEligible ? 1 : 0,
                    'psv' => $targetSchemaVerified ? 1 : 0,
                    'wc' => $targetWholesale,
                    'ifc' => $targetInternalCost,
                    'sp' => $targetSelling,
                    'sla' => $targetSla,
                    'notes' => $targetNotes,
                    'act' => $targetActive,
                    'uid' => $actor['id'] ?? null,
                    'sk' => $sk,
                ]
            );

            // Only external providers belong in provider_service_mappings; preserve existing mapping endpoint & service code
            if ($targetMode !== 'internal_manual' && strtolower($targetProvider) !== 'hambak_manual') {
                try {
                    $existingMapping = $this->db->fetchOne(
                        'SELECT id, provider_endpoint, provider_plan_code, wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk LIMIT 1',
                        ['pid' => strtolower($targetProvider), 'sk' => $sk]
                    );
                    if ($existingMapping) {
                        $shouldUpdateMapWc = (!$providerSwitched && $wholesaleExplicitlyChanged) || ($providerSwitched && $wholesaleExplicitlyChanged);
                        $nextMapWc = $shouldUpdateMapWc
                            ? $targetWholesale
                            : ((isset($existingMapping['wholesale_cost']) && (float)$existingMapping['wholesale_cost'] > 0) ? (float)$existingMapping['wholesale_cost'] : $targetWholesale);
                        $this->db->execute(
                            'UPDATE provider_service_mappings
                             SET provider_endpoint = CASE WHEN COALESCE(TRIM(provider_endpoint), "") = "" THEN :ep ELSE provider_endpoint END,
                                 wholesale_cost = :wc,
                                 is_active = :act,
                                 schema_verified = :sv,
                                 schema_verified_at = CASE WHEN :sv2 = 1 THEN COALESCE(schema_verified_at, NOW()) ELSE NULL END,
                                 schema_verified_by = CASE WHEN :sv3 = 1 THEN COALESCE(schema_verified_by, :uid) ELSE NULL END
                             WHERE id = :id',
                            [
                                'ep' => $targetEndpoint !== '' ? $targetEndpoint : (string)$current['endpoint'],
                                'wc' => $nextMapWc,
                                'act' => $targetActive,
                                'sv' => $targetSchemaVerified ? 1 : 0,
                                'sv2' => $targetSchemaVerified ? 1 : 0,
                                'sv3' => $targetSchemaVerified ? 1 : 0,
                                'uid' => $actor['id'] ?? null,
                                'id' => $existingMapping['id'],
                            ]
                        );
                    } else {
                        $this->db->execute(
                            'INSERT INTO provider_service_mappings
                             (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active, schema_verified, schema_verified_at, schema_verified_by)
                             VALUES
                             (:id, :pid, :sk, :ep, NULL, :wc, :act, :sv, CASE WHEN :sv2 = 1 THEN NOW() ELSE NULL END, CASE WHEN :sv3 = 1 THEN :uid ELSE NULL END)',
                            [
                                'id' => Security::generateUuid(),
                                'pid' => $targetProvider,
                                'sk' => $sk,
                                'ep' => $targetEndpoint !== '' ? $targetEndpoint : (string)$current['endpoint'],
                                'wc' => $targetWholesale,
                                'act' => $targetActive,
                                'sv' => $targetSchemaVerified ? 1 : 0,
                                'sv2' => $targetSchemaVerified ? 1 : 0,
                                'sv3' => $targetSchemaVerified ? 1 : 0,
                                'uid' => $actor['id'] ?? null,
                            ]
                        );
                    }
                } catch (Throwable) {
                }
            } else {
                try {
                    $this->db->execute(
                        'DELETE FROM provider_service_mappings WHERE LOWER(COALESCE(provider_id, "")) IN ("hambak_manual", "internal_manual") AND service_key = :sk',
                        ['sk' => $sk]
                    );
                    $this->db->execute(
                        'UPDATE provider_service_mappings SET is_active = 0 WHERE service_key = :sk',
                        ['sk' => $sk]
                    );
                } catch (Throwable) {
                }
            }

            $this->db->execute(
                'INSERT INTO service_routing_audit_logs
                 (id, service_id, service_key, previous_mode, new_mode, previous_provider_id, new_provider_id,
                  previous_internal_eligible, new_internal_eligible, previous_schema_verified, new_schema_verified,
                  previous_wholesale_cost, new_wholesale_cost, previous_internal_cost, new_internal_cost,
                  previous_sla_hours, new_sla_hours, reason, actor_user_id, actor_email, actor_name, actor_role, ip_address, created_at)
                 VALUES
                 (:id, :sid, :sk, :pm, :nm, :pp, :np, :pie, :nie, :psv, :nsv, :pwc, :nwc, :pic, :nic, :psla, :nsla, :rsn, :uid, :uem, :unm, :url, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'sid' => $current['service_id'],
                    'sk' => $sk,
                    'pm' => $current['fulfilment_mode'],
                    'nm' => $targetMode,
                    'pp' => $current['provider_id'],
                    'np' => $targetProvider,
                    'pie' => !empty($current['internal_manual_eligible']) ? 1 : 0,
                    'nie' => $targetEligible ? 1 : 0,
                    'psv' => !empty($current['provider_schema_verified']) ? 1 : 0,
                    'nsv' => $targetSchemaVerified ? 1 : 0,
                    'pwc' => $current['wholesale_cost'],
                    'nwc' => $targetWholesale,
                    'pic' => $current['internal_fulfilment_cost'],
                    'nic' => $targetInternalCost,
                    'psla' => $current['sla_hours'],
                    'nsla' => $targetSla,
                    'rsn' => $reason,
                    'uid' => $actor['id'] ?? null,
                    'uem' => $actor['email'] ?? null,
                    'unm' => $actor['full_name'] ?? null,
                    'url' => $actor['role'] ?? null,
                    'ip' => substr($ipAddress, 0, 45),
                ]
            );
        });

        $diff = AdminAuditService::buildDiff(
            [
                'fulfilment_mode' => $current['fulfilment_mode'] ?? null,
                'provider_id' => $current['provider_id'] ?? null,
                'is_active' => !empty($current['is_active']),
                'selling_price' => (float)($current['selling_price'] ?? 0),
                'wholesale_cost' => isset($current['wholesale_cost']) ? (float)$current['wholesale_cost'] : null,
                'internal_fulfilment_cost' => isset($current['internal_fulfilment_cost']) ? (float)$current['internal_fulfilment_cost'] : null,
                'internal_manual_eligible' => !empty($current['internal_manual_eligible']),
                'provider_schema_verified' => !empty($current['provider_schema_verified']),
                'sla_hours' => $current['sla_hours'] ?? null,
            ],
            [
                'fulfilment_mode' => $targetMode,
                'provider_id' => $targetProvider,
                'is_active' => !empty($targetActive),
                'selling_price' => (float)$targetSelling,
                'wholesale_cost' => $targetWholesale !== null ? (float)$targetWholesale : null,
                'internal_fulfilment_cost' => $targetInternalCost !== null ? (float)$targetInternalCost : null,
                'internal_manual_eligible' => !empty($targetEligible),
                'provider_schema_verified' => !empty($targetSchemaVerified),
                'sla_hours' => $targetSla,
            ]
        );
        AdminAuditService::record(
            $this->db,
            $actor,
            'ADMIN_SERVICE_ROUTING_UPDATED',
            'service_catalogue',
            $sk,
            $diff + [
                'service_key' => $sk,
                'reason' => $reason,
                'source_ip' => substr($ipAddress, 0, 45),
            ],
            'success'
        );

        return [
            'ok' => true,
            'code' => 200,
            'message' => "Routing configuration updated for '{$current['name']}'.",
            'service' => $this->resolveRoute($sk),
        ];
    }

    public function listRoutingAuditLogs(array $filters = []): array
    {
        $limit = max(1, min(200, (int)($filters['limit'] ?? 60)));
        $serviceKey = trim((string)($filters['service_key'] ?? ''));
        $sql = 'SELECT * FROM service_routing_audit_logs WHERE 1=1';
        $params = [];
        if ($serviceKey !== '') {
            $sql .= ' AND service_key = :sk';
            $params['sk'] = $serviceKey;
        }
        $sql .= ' ORDER BY created_at DESC LIMIT ' . $limit;
        try {
            $rows = $this->db->fetchAll($sql, $params);
            foreach ($rows as &$r) {
                $r['previous_internal_eligible'] = !empty($r['previous_internal_eligible']);
                $r['new_internal_eligible'] = !empty($r['new_internal_eligible']);
                $r['previous_schema_verified'] = !empty($r['previous_schema_verified']);
                $r['new_schema_verified'] = !empty($r['new_schema_verified']);
                $r['previous_wholesale_cost'] = $r['previous_wholesale_cost'] !== null ? (float)$r['previous_wholesale_cost'] : null;
                $r['new_wholesale_cost'] = $r['new_wholesale_cost'] !== null ? (float)$r['new_wholesale_cost'] : null;
                $r['previous_internal_cost'] = $r['previous_internal_cost'] !== null ? (float)$r['previous_internal_cost'] : null;
                $r['new_internal_cost'] = $r['new_internal_cost'] !== null ? (float)$r['new_internal_cost'] : null;
                $r['previous_sla_hours'] = $r['previous_sla_hours'] !== null ? (int)$r['previous_sla_hours'] : null;
                $r['new_sla_hours'] = $r['new_sla_hours'] !== null ? (int)$r['new_sla_hours'] : null;
            }
            unset($r);
            return $rows;
        } catch (Throwable) {
            return [];
        }
    }

    // =========================================================================
    // PHASE 4 — EXTERNAL PROVIDER SERVICE MAPPINGS MANAGEMENT
    // Strictly isolates mapping rows from active route switches and from provider
    // credential/base_url edits; permanently blocks hambak_manual/internal_manual.
    // =========================================================================

    public function listProviderMappings(array $filters = []): array
    {
        $serviceKey = trim((string)($filters['service_key'] ?? ''));
        $providerId = trim((string)($filters['provider_id'] ?? ''));

        $sql = 'SELECT psm.id, psm.provider_id, psm.service_key, psm.provider_endpoint, psm.provider_plan_code,
                       psm.wholesale_cost, psm.is_active, psm.schema_verified, psm.schema_verified_at,
                       psm.schema_verified_by, psm.schema_verification_notes, psm.schema_initialized_at,
                       p.name AS provider_name, p.provider_type, p.is_active AS provider_is_active,
                       p.api_key AS provider_api_key, p.secret_key AS provider_secret_key,
                       s.name AS service_name, COALESCE(c.code, "") AS category_code,
                       s.fulfilment_mode AS active_fulfilment_mode,
                       s.provider_id AS active_provider_id,
                       s.is_active AS service_is_active
                FROM provider_service_mappings psm
                LEFT JOIN providers p ON p.id = psm.provider_id
                LEFT JOIN service_catalogue s ON s.service_key = psm.service_key
                LEFT JOIN service_categories c ON c.id = s.category_id
                WHERE LOWER(COALESCE(psm.provider_id, "")) NOT IN ("hambak_manual", "internal_manual")';
        $params = [];
        if ($serviceKey !== '') {
            $sql .= ' AND psm.service_key = :sk';
            $params['sk'] = $serviceKey;
        }
        if ($providerId !== '') {
            $sql .= ' AND psm.provider_id = :pid';
            $params['pid'] = $providerId;
        }
        $sql .= ' ORDER BY psm.service_key ASC, psm.provider_id ASC';

        $mappings = [];
        try {
            $rows = $this->db->fetchAll($sql, $params);
            foreach ($rows as $row) {
                $pid = (string)$row['provider_id'];
                $isActiveRoute = ((string)($row['active_provider_id'] ?? '') === $pid)
                    && strtolower((string)($row['active_fulfilment_mode'] ?? '')) !== 'internal_manual';
                $mappings[] = [
                    'id' => (string)$row['id'],
                    'provider_id' => $pid,
                    'provider_name' => (string)($row['provider_name'] ?? $pid),
                    'provider_type' => (string)($row['provider_type'] ?? 'identity'),
                    'provider_is_active' => !empty($row['provider_is_active']),
                    'provider_is_configured' => $this->hasProviderCredentials($pid, [
                        'id' => $pid,
                        'is_active' => $row['provider_is_active'] ?? 0,
                        'api_key' => $row['provider_api_key'] ?? '',
                        'secret_key' => $row['provider_secret_key'] ?? '',
                    ]),
                    'service_key' => (string)$row['service_key'],
                    'service_name' => (string)($row['service_name'] ?? $row['service_key']),
                    'category_code' => (string)($row['category_code'] ?? ''),
                    'provider_endpoint' => (string)($row['provider_endpoint'] ?? ''),
                    'provider_plan_code' => (string)($row['provider_plan_code'] ?? ''),
                    'wholesale_cost' => (float)($row['wholesale_cost'] ?? 0),
                    'is_active' => !empty($row['is_active']),
                    'schema_verified' => !empty($row['schema_verified']),
                    'schema_verified_at' => $row['schema_verified_at'] ?? null,
                    'schema_verified_by' => $row['schema_verified_by'] ?? null,
                    'schema_verification_notes' => (string)($row['schema_verification_notes'] ?? ''),
                    'is_current_route' => $isActiveRoute,
                    'service_is_active' => !empty($row['service_is_active']),
                ];
            }
        } catch (Throwable) {
        }

        return ['mappings' => $mappings];
    }

    public function saveProviderMapping(?string $mappingId, array $payload, array $actor, string $ipAddress): array
    {
        $id = $mappingId !== null ? trim($mappingId) : '';
        $isUpdate = $id !== '';

        $existing = null;
        if ($isUpdate) {
            $existing = $this->db->fetchOne('SELECT * FROM provider_service_mappings WHERE id = :id LIMIT 1', ['id' => $id]);
            if (!$existing) {
                return ['ok' => false, 'code' => 404, 'message' => 'Provider service mapping not found.'];
            }
        }

        $providerId = trim((string)($payload['provider_id'] ?? ($existing['provider_id'] ?? '')));
        $serviceKey = trim((string)($payload['service_key'] ?? ($existing['service_key'] ?? '')));
        $providerEndpoint = trim((string)($payload['provider_endpoint'] ?? ($existing['provider_endpoint'] ?? '')));
        $providerPlanCode = trim((string)($payload['provider_plan_code'] ?? ($existing['provider_plan_code'] ?? '')));
        $wholesaleCost = array_key_exists('wholesale_cost', $payload)
            ? max(0.0, (float)$payload['wholesale_cost'])
            : (float)($existing['wholesale_cost'] ?? 0);
        $isActive = array_key_exists('is_active', $payload)
            ? (!empty($payload['is_active']) ? 1 : 0)
            : (!empty($existing['is_active']) || !$isUpdate ? 1 : 0);
        $schemaVerified = array_key_exists('schema_verified', $payload)
            ? (!empty($payload['schema_verified']) ? 1 : 0)
            : (!empty($existing['schema_verified']) ? 1 : 0);
        $notes = array_key_exists('schema_verification_notes', $payload)
            ? trim((string)$payload['schema_verification_notes'])
            : (string)($existing['schema_verification_notes'] ?? '');

        if ($providerId === '' || in_array(strtolower($providerId), ['hambak_manual', 'internal_manual'], true)) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => 'HAMBAK MANUAL is internal-only and cannot be added to external provider_service_mappings.',
            ];
        }
        if ($serviceKey === '') {
            return ['ok' => false, 'code' => 422, 'message' => 'service_key is required.'];
        }
        if ($providerEndpoint === '' || mb_strlen($providerEndpoint) > 190) {
            return ['ok' => false, 'code' => 422, 'message' => 'Valid provider endpoint path/URL is required (max 190 characters).'];
        }
        if ($providerPlanCode === '' || mb_strlen($providerPlanCode) > 100) {
            return ['ok' => false, 'code' => 422, 'message' => 'Valid external provider service code is required (max 100 characters).'];
        }

        $providerRow = $this->db->fetchOne(
            'SELECT id, name, provider_type, is_active, api_key, secret_key FROM providers WHERE id = :pid LIMIT 1',
            ['pid' => $providerId]
        );
        if (!$providerRow) {
            return ['ok' => false, 'code' => 422, 'message' => "External provider '{$providerId}' does not exist."];
        }
        $pType = strtolower(trim((string)($providerRow['provider_type'] ?? '')));
        if (!in_array($pType, ['identity', 'verification'], true)) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => "Provider '{$providerId}' (type '{$pType}') is not an identity/verification provider.",
            ];
        }
        if ($isActive && (empty($providerRow['is_active']) || !$this->hasProviderCredentials($providerId, $providerRow))) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => "Provider '{$providerId}' is inactive or missing server credentials and cannot have an active mapping.",
            ];
        }

        $serviceRow = $this->db->fetchOne(
            'SELECT s.id, s.service_key, s.name, COALESCE(c.code, "") AS category_code
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :sk
             LIMIT 1',
            ['sk' => $serviceKey]
        );
        if (!$serviceRow) {
            return ['ok' => false, 'code' => 404, 'message' => "Service '{$serviceKey}' not found in service_catalogue."];
        }
        if (self::isManualOnlyService($serviceKey, (string)($serviceRow['category_code'] ?? ''))) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => "NECO NCEE service '{$serviceKey}' is strictly manual-only and cannot be mapped to external providers.",
            ];
        }
        if (strtolower($providerId) === 'veripine' && in_array(strtolower(trim((string)($serviceRow['category_code'] ?? ''))), ['nin_modification', 'bvn_modification', 'enrolment', 'nin_enrolment', 'additional_services'], true)) {
            return [
                'ok' => false,
                'code' => 422,
                'message' => 'Veripine does not support verified modification/enrolment request schemas with file uploads.',
            ];
        }

        $dupParams = ['pid' => $providerId, 'sk' => $serviceKey];
        $dupSql = 'SELECT id FROM provider_service_mappings WHERE provider_id = :pid AND service_key = :sk';
        if ($isUpdate) {
            $dupSql .= ' AND id != :curId';
            $dupParams['curId'] = $id;
        }
        $duplicate = $this->db->fetchOne($dupSql . ' LIMIT 1', $dupParams);
        if ($duplicate) {
            return [
                'ok' => false,
                'code' => 409,
                'message' => "A mapping already exists for provider '{$providerId}' and service '{$serviceKey}'. Edit the existing mapping instead.",
            ];
        }

        $targetId = $isUpdate ? $id : Security::generateUuid();
        if ($isUpdate) {
            $this->db->execute(
                'UPDATE provider_service_mappings
                 SET provider_id = :pid,
                     service_key = :sk,
                     provider_endpoint = :ep,
                     provider_plan_code = :code,
                     wholesale_cost = :wc,
                     is_active = :act,
                     schema_verified = :sv,
                     schema_verified_at = CASE WHEN :sv2 = 1 THEN COALESCE(schema_verified_at, NOW()) ELSE NULL END,
                     schema_verified_by = CASE WHEN :sv3 = 1 THEN COALESCE(schema_verified_by, :uid) ELSE NULL END,
                     schema_verification_notes = :notes
                 WHERE id = :id',
                [
                    'pid' => $providerId,
                    'sk' => $serviceKey,
                    'ep' => $providerEndpoint,
                    'code' => $providerPlanCode,
                    'wc' => $wholesaleCost,
                    'act' => $isActive,
                    'sv' => $schemaVerified,
                    'sv2' => $schemaVerified,
                    'sv3' => $schemaVerified,
                    'uid' => $actor['id'] ?? null,
                    'notes' => $notes !== '' ? $notes : null,
                    'id' => $targetId,
                ]
            );
        } else {
            $this->db->execute(
                'INSERT INTO provider_service_mappings
                 (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active, schema_verified, schema_verified_at, schema_verified_by, schema_verification_notes, schema_initialized_at)
                 VALUES
                 (:id, :pid, :sk, :ep, :code, :wc, :act, :sv, CASE WHEN :sv2 = 1 THEN NOW() ELSE NULL END, CASE WHEN :sv3 = 1 THEN :uid ELSE NULL END, :notes, NOW())',
                [
                    'id' => $targetId,
                    'pid' => $providerId,
                    'sk' => $serviceKey,
                    'ep' => $providerEndpoint,
                    'code' => $providerPlanCode,
                    'wc' => $wholesaleCost,
                    'act' => $isActive,
                    'sv' => $schemaVerified,
                    'sv2' => $schemaVerified,
                    'sv3' => $schemaVerified,
                    'uid' => $actor['id'] ?? null,
                    'notes' => $notes !== '' ? $notes : null,
                ]
            );
        }

        $all = $this->listProviderMappings(['service_key' => $serviceKey, 'provider_id' => $providerId]);
        $saved = $all['mappings'][0] ?? null;

        $diff = AdminAuditService::buildDiff(
            $existing ? [
                'provider_id' => $existing['provider_id'] ?? null,
                'service_key' => $existing['service_key'] ?? null,
                'provider_endpoint' => $existing['provider_endpoint'] ?? null,
                'provider_plan_code' => $existing['provider_plan_code'] ?? null,
                'wholesale_cost' => (float)($existing['wholesale_cost'] ?? 0),
                'is_active' => !empty($existing['is_active']),
                'schema_verified' => !empty($existing['schema_verified']),
            ] : [],
            [
                'provider_id' => $providerId,
                'service_key' => $serviceKey,
                'provider_endpoint' => $providerEndpoint,
                'provider_plan_code' => $providerPlanCode,
                'wholesale_cost' => (float)$wholesaleCost,
                'is_active' => !empty($isActive),
                'schema_verified' => !empty($schemaVerified),
            ]
        );
        AdminAuditService::record(
            $this->db,
            $actor,
            $isUpdate ? 'ADMIN_PROVIDER_MAPPING_UPDATED' : 'ADMIN_PROVIDER_MAPPING_CREATED',
            'provider_service_mapping',
            $targetId,
            $diff + [
                'mapping_id' => $targetId,
                'provider_id' => $providerId,
                'service_key' => $serviceKey,
                'source_ip' => substr($ipAddress, 0, 45),
            ],
            'success'
        );

        return [
            'ok' => true,
            'code' => $isUpdate ? 200 : 201,
            'message' => $isUpdate ? 'External provider mapping updated (active route unchanged).' : 'External provider mapping created (active route unchanged).',
            'mapping' => $saved,
        ];
    }

    public function deleteProviderMapping(string $mappingId, array $actor, string $ipAddress): array
    {
        $id = trim($mappingId);
        $existing = $this->db->fetchOne('SELECT * FROM provider_service_mappings WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$existing) {
            return ['ok' => false, 'code' => 404, 'message' => 'Provider service mapping not found.'];
        }

        $activeSvc = $this->db->fetchOne(
            'SELECT service_key, name, provider_id, fulfilment_mode, is_active FROM service_catalogue WHERE service_key = :sk LIMIT 1',
            ['sk' => $existing['service_key']]
        );
        if (
            $activeSvc
            && !empty($activeSvc['is_active'])
            && strtolower((string)($activeSvc['fulfilment_mode'] ?? '')) !== 'internal_manual'
            && (string)($activeSvc['provider_id'] ?? '') === (string)$existing['provider_id']
        ) {
            return [
                'ok' => false,
                'code' => 409,
                'message' => 'Cannot delete the active provider mapping while the service route is enabled and pointing to this provider. Switch or deactivate the route first.',
            ];
        }

        $this->db->execute('DELETE FROM provider_service_mappings WHERE id = :id', ['id' => $id]);

        AdminAuditService::record(
            $this->db,
            $actor,
            'ADMIN_PROVIDER_MAPPING_DELETED',
            'provider_service_mapping',
            $id,
            [
                'previous_value' => [
                    'mapping_id' => $id,
                    'provider_id' => $existing['provider_id'] ?? null,
                    'service_key' => $existing['service_key'] ?? null,
                    'provider_endpoint' => $existing['provider_endpoint'] ?? null,
                    'provider_plan_code' => $existing['provider_plan_code'] ?? null,
                    'wholesale_cost' => isset($existing['wholesale_cost']) ? (float)$existing['wholesale_cost'] : null,
                    'is_active' => !empty($existing['is_active']),
                ],
                'new_value' => null,
                'source_ip' => substr($ipAddress, 0, 45),
            ],
            'success'
        );

        return [
            'ok' => true,
            'code' => 200,
            'message' => 'External provider mapping deleted.',
        ];
    }
}
