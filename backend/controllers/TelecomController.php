<?php
/**
 * @file TelecomController.php
 * Production Telecommunications & VTU Controller
 * Target: cPanel PHP 8.2+ / MySQL 8.x
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Exception;
use Throwable;
use RuntimeException;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;
use HambakTech\Core\SchemaSync;
use HambakTech\Services\WalletService;
use HambakTech\Services\FootprintService;
use HambakTech\Services\PinSecurityService;
use HambakTech\Services\ReferralEngineService;
use HambakTech\Services\StatusNormalizationService;
use HambakTech\Services\ProviderCostExtractor;
use HambakTech\Services\ProviderResponseSanitizer;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\PricingSafeguardService;
use HambakTech\Services\ServiceVisibilityService;
use HambakTech\Adapters\Telecom\TelecomAdapterInterface;
use HambakTech\Adapters\Telecom\UlamaDataAdapter;
use HambakTech\Adapters\Telecom\VtpassAdapter;

class TelecomController
{
    private Database $db;
    private WalletService $walletService;
    private TelecomAdapterInterface $adapter;
    private string $activeProviderId;
    private ?PricingSafeguardService $pricingSafeguard = null;
    private ?\HambakTech\Services\ServiceAvailabilityService $availabilityService = null;

    private function safeguard(): PricingSafeguardService
    {
        if ($this->pricingSafeguard === null) {
            $this->pricingSafeguard = new PricingSafeguardService($this->db);
        }
        return $this->pricingSafeguard;
    }

    private function availability(): \HambakTech\Services\ServiceAvailabilityService
    {
        if ($this->availabilityService === null) {
            $this->availabilityService = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        }
        return $this->availabilityService;
    }

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->walletService = new WalletService();
        $this->activeProviderId = $this->resolveActiveProviderId();
        $this->adapter = ($this->activeProviderId === 'vtpass') ? new VtpassAdapter() : new UlamaDataAdapter();
    }

    private function resolveActiveProviderId(): string
    {
        try {
            $setting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "active_telecom_provider"');
            if ($setting && !empty($setting['setting_value'])) {
                $val = strtolower(trim((string)$setting['setting_value']));
                if (in_array($val, ['ulamadata', 'vtpass'], true)) {
                    return $val;
                }
            }
            $defaultRow = $this->db->fetchOne('SELECT id FROM providers WHERE provider_type = "telecom" AND is_default = 1 AND is_active = 1 LIMIT 1');
            if ($defaultRow && !empty($defaultRow['id'])) {
                $val = strtolower(trim((string)$defaultRow['id']));
                if (in_array($val, ['ulamadata', 'vtpass'], true)) {
                    return $val;
                }
            }
        } catch (Throwable) {
        }
        return 'ulamadata';
    }

    /**
     * Pre-debit routing & balance readiness guard ensuring the active telecom adapter
     * is online, live (not sandbox), and funded before debiting customer wallets.
     */
    private function enforcePreDebitTelecomRoute(string $serviceType, float $wholesaleCost, float $customerPrice): void
    {
        $telecomRoute = \HambakTech\Services\IntelligentRoutingService::resolveTelecomEligibleChain(
            $this->db,
            $this->activeProviderId,
            $serviceType,
            $wholesaleCost,
            $customerPrice
        );
        $selectedProvider = strtolower(trim((string)($telecomRoute['selected_provider'] ?? '')));
        if (empty($telecomRoute['ok']) || $selectedProvider !== $this->activeProviderId) {
            \HambakTech\Services\IntelligentRoutingService::recordDecision(
                $this->db,
                $telecomRoute,
                null,
                'blocked_pre_debit',
                (string)($telecomRoute['error_code'] ?? 'ACTIVE_TELECOM_PROVIDER_UNAVAILABLE'),
                "Active telecom provider {$this->activeProviderId} is unavailable, sandboxed, or insufficiently funded before wallet debit."
            );
            \HambakTech\Services\IntelligentRoutingService::notifyAdminRoutingIssue(
                $this->db,
                $telecomRoute,
                "Telecom {$serviceType} routing blocked",
                (string)($telecomRoute['error_code'] ?? 'ACTIVE_TELECOM_PROVIDER_UNAVAILABLE')
            );
            Response::error(
                (string)($telecomRoute['customer_message'] ?? \HambakTech\Services\IntelligentRoutingService::SAFE_MSG_NOT_CHARGED),
                503
            );
        }
    }

    private function logFootprint(array $user, string $serviceType, string $action, string $ref, float $amount, string $status, ?string $provider = 'ulamadata', ?string $error = null, ?array $meta = []): void
    {
        try {
            FootprintService::record([
                'user_id' => $user['id'] ?? null,
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => $action,
                'service_type' => $serviceType,
                'reference' => $ref,
                'provider' => $provider,
                'status' => $status,
                'amount' => $amount,
                'error_message' => $error,
                'metadata' => $meta,
            ]);
        } catch (\Throwable) {
            // Non-blocking footprint record
        }
    }

    private static bool $schemaChecked = false;

    /**
     * Ensures telecom_plans & telecom_orders support dynamic Ulamadata categories,
     * admin pricing precedence, and duplicate-request idempotency.
     */
    public function ensureDataSchema(): void
    {
        if (self::$schemaChecked || SchemaSync::isStampFresh('telecom_ensure_data_schema', 86400)) {
            self::$schemaChecked = true;
            return;
        }
        self::$schemaChecked = true;
        SchemaSync::markStampFresh('telecom_ensure_data_schema');
        try {
            $cols = $this->db->fetchAll('SHOW COLUMNS FROM telecom_plans');
            $colMap = [];
            foreach ($cols as $c) {
                $colMap[strtolower((string)$c['Field'])] = strtolower((string)$c['Type']);
            }
            if (isset($colMap['plan_type']) && str_starts_with($colMap['plan_type'], 'enum')) {
                $this->db->execute('ALTER TABLE telecom_plans MODIFY COLUMN plan_type VARCHAR(100) NOT NULL DEFAULT "SME"');
            }
            if (isset($colMap['name']) && !str_contains($colMap['name'], '150') && !str_contains($colMap['name'], '200')) {
                $this->db->execute('ALTER TABLE telecom_plans MODIFY COLUMN name VARCHAR(150) NOT NULL');
            }
            $addCols = [
                'pricing_mode' => 'ALTER TABLE telecom_plans ADD COLUMN pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup" AFTER price',
                'fixed_price' => 'ALTER TABLE telecom_plans ADD COLUMN fixed_price DECIMAL(15,2) NULL AFTER pricing_mode',
                'markup_percent' => 'ALTER TABLE telecom_plans ADD COLUMN markup_percent DECIMAL(8,2) NULL AFTER fixed_price',
                'discount_percent' => 'ALTER TABLE telecom_plans ADD COLUMN discount_percent DECIMAL(8,2) NULL AFTER markup_percent',
                'admin_price_locked' => 'ALTER TABLE telecom_plans ADD COLUMN admin_price_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER discount_percent',
                'network_id' => 'ALTER TABLE telecom_plans ADD COLUMN network_id INT NULL AFTER network',
                'sync_disabled' => 'ALTER TABLE telecom_plans ADD COLUMN sync_disabled TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active',
                'disabled_reason' => 'ALTER TABLE telecom_plans ADD COLUMN disabled_reason VARCHAR(64) NULL AFTER sync_disabled',
            ];
            foreach ($addCols as $colName => $ddl) {
                if (!isset($colMap[$colName])) {
                    try {
                        $this->db->execute($ddl);
                    } catch (Throwable) {
                    }
                }
            }

            $orderCols = $this->db->fetchAll('SHOW COLUMNS FROM telecom_orders');
            $orderMap = [];
            foreach ($orderCols as $c) {
                $orderMap[strtolower((string)$c['Field'])] = true;
            }
            if (!isset($orderMap['idempotency_key'])) {
                try {
                    $this->db->execute('ALTER TABLE telecom_orders ADD COLUMN idempotency_key VARCHAR(100) NULL AFTER provider_ref, ADD INDEX idx_to_idem (user_id, idempotency_key)');
                } catch (Throwable) {
                }
            }
            $telecomPhase7DCols = [
                'normalized_status' => 'ALTER TABLE telecom_orders ADD COLUMN normalized_status VARCHAR(32) NULL AFTER status, ADD INDEX idx_to_norm_status (normalized_status)',
                'provider_status' => 'ALTER TABLE telecom_orders ADD COLUMN provider_status VARCHAR(64) NULL AFTER normalized_status',
                'provider_response' => 'ALTER TABLE telecom_orders ADD COLUMN provider_response JSON NULL AFTER provider_status',
                'cost_breakdown' => 'ALTER TABLE telecom_orders ADD COLUMN cost_breakdown JSON NULL AFTER provider_response',
            ];
            foreach ($telecomPhase7DCols as $colName => $ddl) {
                if (!isset($orderMap[$colName])) {
                    try {
                        $this->db->execute($ddl);
                    } catch (Throwable) {
                    }
                }
            }

            // Stage 5 Phase 2: Upgrade airtime_pin_denominations
            try {
                $apinCols = $this->db->fetchAll('SHOW COLUMNS FROM airtime_pin_denominations');
                $apinMap = [];
                foreach ($apinCols as $c) {
                    $apinMap[strtolower((string)$c['Field'])] = strtolower((string)$c['Type']);
                }
                $apinAdds = [
                    'provider_plan_id' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN provider_plan_id INT NULL AFTER id',
                    'network_id' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN network_id INT NULL AFTER network',
                    'api_discount' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN api_discount DECIMAL(8,2) NOT NULL DEFAULT 0.00 AFTER wholesale_cost',
                    'available_stock' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN available_stock INT NOT NULL DEFAULT 0 AFTER api_discount',
                    'max_quantity' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN max_quantity INT NOT NULL DEFAULT 50 AFTER available_stock',
                    'pricing_mode' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup" AFTER price',
                    'fixed_price' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN fixed_price DECIMAL(15,2) NULL AFTER pricing_mode',
                    'markup_percent' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN markup_percent DECIMAL(8,2) NULL AFTER fixed_price',
                    'discount_percent' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN discount_percent DECIMAL(8,2) NULL AFTER markup_percent',
                    'admin_price_locked' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN admin_price_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER discount_percent',
                    'provider_id' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN provider_id VARCHAR(50) NOT NULL DEFAULT "ulamadata" AFTER admin_price_locked',
                    'sync_disabled' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN sync_disabled TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active',
                    'disabled_reason' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN disabled_reason VARCHAR(64) NULL AFTER sync_disabled',
                    'updated_at' => 'ALTER TABLE airtime_pin_denominations ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER is_active',
                ];
                foreach ($apinAdds as $colName => $ddl) {
                    if (!isset($apinMap[$colName])) {
                        try {
                            $this->db->execute($ddl);
                        } catch (Throwable) {
                        }
                    }
                }
            } catch (Throwable) {
            }

            // Stage 5 Phase 2: Upgrade data_pin_denominations
            try {
                $dpinCols = $this->db->fetchAll('SHOW COLUMNS FROM data_pin_denominations');
                $dpinMap = [];
                foreach ($dpinCols as $c) {
                    $dpinMap[strtolower((string)$c['Field'])] = strtolower((string)$c['Type']);
                }
                if (isset($dpinMap['name']) && !str_contains($dpinMap['name'], '150')) {
                    try {
                        $this->db->execute('ALTER TABLE data_pin_denominations MODIFY COLUMN name VARCHAR(150) NOT NULL');
                    } catch (Throwable) {
                    }
                }
                $dpinAdds = [
                    'provider_plan_id' => 'ALTER TABLE data_pin_denominations ADD COLUMN provider_plan_id INT NULL AFTER id',
                    'network_id' => 'ALTER TABLE data_pin_denominations ADD COLUMN network_id INT NULL AFTER network',
                    'validity' => 'ALTER TABLE data_pin_denominations ADD COLUMN validity VARCHAR(50) NOT NULL DEFAULT "30 Days" AFTER size',
                    'plan_type' => 'ALTER TABLE data_pin_denominations ADD COLUMN plan_type VARCHAR(100) NULL AFTER validity',
                    'available_stock' => 'ALTER TABLE data_pin_denominations ADD COLUMN available_stock INT NOT NULL DEFAULT 0 AFTER wholesale_cost',
                    'max_quantity' => 'ALTER TABLE data_pin_denominations ADD COLUMN max_quantity INT NOT NULL DEFAULT 50 AFTER available_stock',
                    'pricing_mode' => 'ALTER TABLE data_pin_denominations ADD COLUMN pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup" AFTER price',
                    'fixed_price' => 'ALTER TABLE data_pin_denominations ADD COLUMN fixed_price DECIMAL(15,2) NULL AFTER pricing_mode',
                    'markup_percent' => 'ALTER TABLE data_pin_denominations ADD COLUMN markup_percent DECIMAL(8,2) NULL AFTER fixed_price',
                    'discount_percent' => 'ALTER TABLE data_pin_denominations ADD COLUMN discount_percent DECIMAL(8,2) NULL AFTER markup_percent',
                    'admin_price_locked' => 'ALTER TABLE data_pin_denominations ADD COLUMN admin_price_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER discount_percent',
                    'provider_id' => 'ALTER TABLE data_pin_denominations ADD COLUMN provider_id VARCHAR(50) NOT NULL DEFAULT "ulamadata" AFTER admin_price_locked',
                    'sync_disabled' => 'ALTER TABLE data_pin_denominations ADD COLUMN sync_disabled TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active',
                    'disabled_reason' => 'ALTER TABLE data_pin_denominations ADD COLUMN disabled_reason VARCHAR(64) NULL AFTER sync_disabled',
                    'updated_at' => 'ALTER TABLE data_pin_denominations ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER is_active',
                ];
                foreach ($dpinAdds as $colName => $ddl) {
                    if (!isset($dpinMap[$colName])) {
                        try {
                            $this->db->execute($ddl);
                        } catch (Throwable) {
                        }
                    }
                }
            } catch (Throwable) {
            }

            // Ensure cable_packages supports UlamaData provider_plan_id & pricing overrides
            try {
                $cabCols = $this->db->fetchAll('SHOW COLUMNS FROM cable_packages');
                $cabMap = [];
                foreach ($cabCols as $c) {
                    $cabMap[strtolower((string)$c['Field'])] = strtolower((string)$c['Type']);
                }
                if (isset($cabMap['name']) && !str_contains($cabMap['name'], '150')) {
                    try { $this->db->execute('ALTER TABLE cable_packages MODIFY COLUMN name VARCHAR(150) NOT NULL'); } catch (Throwable) {}
                }
                $cabAdds = [
                    'provider_plan_id' => 'ALTER TABLE cable_packages ADD COLUMN provider_plan_id INT NULL AFTER id',
                    'cable_id' => 'ALTER TABLE cable_packages ADD COLUMN cable_id INT NULL AFTER provider_plan_id',
                    'pricing_mode' => 'ALTER TABLE cable_packages ADD COLUMN pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup" AFTER price',
                    'fixed_price' => 'ALTER TABLE cable_packages ADD COLUMN fixed_price DECIMAL(15,2) NULL AFTER pricing_mode',
                    'markup_percent' => 'ALTER TABLE cable_packages ADD COLUMN markup_percent DECIMAL(8,2) NULL AFTER fixed_price',
                    'discount_percent' => 'ALTER TABLE cable_packages ADD COLUMN discount_percent DECIMAL(8,2) NULL AFTER markup_percent',
                    'admin_price_locked' => 'ALTER TABLE cable_packages ADD COLUMN admin_price_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER discount_percent',
                    'provider_id' => 'ALTER TABLE cable_packages ADD COLUMN provider_id VARCHAR(50) NOT NULL DEFAULT "ulamadata" AFTER admin_price_locked',
                    'updated_at' => 'ALTER TABLE cable_packages ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER is_active',
                ];
                foreach ($cabAdds as $colName => $ddl) {
                    if (!isset($cabMap[$colName])) {
                        try { $this->db->execute($ddl); } catch (Throwable) {}
                    }
                }
            } catch (Throwable) {}

            // Ensure electricity_discos supports UlamaData provider_disco_id & fee settings
            try {
                $discCols = $this->db->fetchAll('SHOW COLUMNS FROM electricity_discos');
                $discMap = [];
                foreach ($discCols as $c) {
                    $discMap[strtolower((string)$c['Field'])] = strtolower((string)$c['Type']);
                }
                $discAdds = [
                    'provider_disco_id' => 'ALTER TABLE electricity_discos ADD COLUMN provider_disco_id INT NULL AFTER id',
                    'abbreviation' => 'ALTER TABLE electricity_discos ADD COLUMN abbreviation VARCHAR(30) NULL AFTER provider_disco_id',
                    'api_discount' => 'ALTER TABLE electricity_discos ADD COLUMN api_discount DECIMAL(8,2) NOT NULL DEFAULT 0.00 AFTER code',
                    'max_amount' => 'ALTER TABLE electricity_discos ADD COLUMN max_amount DECIMAL(15,2) NOT NULL DEFAULT 500000.00 AFTER minimum_amount',
                    'fee_type' => 'ALTER TABLE electricity_discos ADD COLUMN fee_type VARCHAR(30) NOT NULL DEFAULT "fixed_fee" AFTER max_amount',
                    'convenience_fee' => 'ALTER TABLE electricity_discos ADD COLUMN convenience_fee DECIMAL(15,2) NOT NULL DEFAULT 100.00 AFTER fee_type',
                    'discount_percent' => 'ALTER TABLE electricity_discos ADD COLUMN discount_percent DECIMAL(8,2) NOT NULL DEFAULT 0.00 AFTER convenience_fee',
                    'admin_price_locked' => 'ALTER TABLE electricity_discos ADD COLUMN admin_price_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER discount_percent',
                    'provider_id' => 'ALTER TABLE electricity_discos ADD COLUMN provider_id VARCHAR(50) NOT NULL DEFAULT "ulamadata" AFTER admin_price_locked',
                    'updated_at' => 'ALTER TABLE electricity_discos ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER is_active',
                ];
                foreach ($discAdds as $colName => $ddl) {
                    if (!isset($discMap[$colName])) {
                        try { $this->db->execute($ddl); } catch (Throwable) {}
                    }
                }
            } catch (Throwable) {}

            // Ensure exam_packages supports UlamaData provider_plan_id & pricing overrides
            try {
                $exmCols = $this->db->fetchAll('SHOW COLUMNS FROM exam_packages');
                $exmMap = [];
                foreach ($exmCols as $c) {
                    $exmMap[strtolower((string)$c['Field'])] = strtolower((string)$c['Type']);
                }
                if (isset($exmMap['exam_name']) && str_starts_with($exmMap['exam_name'], 'enum')) {
                    try { $this->db->execute('ALTER TABLE exam_packages MODIFY COLUMN exam_name VARCHAR(50) NOT NULL'); } catch (Throwable) {}
                }
                $exmAdds = [
                    'provider_plan_id' => 'ALTER TABLE exam_packages ADD COLUMN provider_plan_id INT NULL AFTER id',
                    'pricing_mode' => 'ALTER TABLE exam_packages ADD COLUMN pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup" AFTER price',
                    'fixed_price' => 'ALTER TABLE exam_packages ADD COLUMN fixed_price DECIMAL(15,2) NULL AFTER pricing_mode',
                    'markup_percent' => 'ALTER TABLE exam_packages ADD COLUMN markup_percent DECIMAL(8,2) NULL AFTER fixed_price',
                    'discount_percent' => 'ALTER TABLE exam_packages ADD COLUMN discount_percent DECIMAL(8,2) NULL AFTER markup_percent',
                    'admin_price_locked' => 'ALTER TABLE exam_packages ADD COLUMN admin_price_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER discount_percent',
                    'max_quantity' => 'ALTER TABLE exam_packages ADD COLUMN max_quantity INT NOT NULL DEFAULT 10 AFTER admin_price_locked',
                    'provider_id' => 'ALTER TABLE exam_packages ADD COLUMN provider_id VARCHAR(50) NOT NULL DEFAULT "ulamadata" AFTER max_quantity',
                    'updated_at' => 'ALTER TABLE exam_packages ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER is_active',
                ];
                foreach ($exmAdds as $colName => $ddl) {
                    if (!isset($exmMap[$colName])) {
                        try { $this->db->execute($ddl); } catch (Throwable) {}
                    }
                }
            } catch (Throwable) {}

            // Stage 5 Phase 2: Ensure telecom_vouchers table exists for protected PIN/Serial storage
            try {
                $this->db->execute(
                    'CREATE TABLE IF NOT EXISTS telecom_vouchers (
                        id VARCHAR(36) PRIMARY KEY,
                        order_id VARCHAR(36) NOT NULL,
                        user_id VARCHAR(36) NOT NULL,
                        service_type ENUM("airtime_pin", "data_pin") NOT NULL,
                        network VARCHAR(30) NOT NULL,
                        denomination_label VARCHAR(80) NOT NULL,
                        face_value DECIMAL(15, 2) NULL,
                        pin_code VARCHAR(120) NOT NULL,
                        serial_number VARCHAR(120) NOT NULL,
                        load_code VARCHAR(100) NULL,
                        check_balance_code VARCHAR(100) NULL,
                        card_name VARCHAR(120) NULL,
                        voucher_index INT NOT NULL DEFAULT 1,
                        provider_ref VARCHAR(100) NULL,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        UNIQUE KEY uniq_order_voucher_idx (order_id, voucher_index),
                        UNIQUE KEY uniq_pin_serial_pair (service_type, network, pin_code, serial_number),
                        INDEX idx_tv_user (user_id),
                        INDEX idx_tv_order (order_id)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
                );
            } catch (Throwable) {
            }
        } catch (Throwable) {
        }
    }

    public static function readAirtimeDiscountPercent(Database $db): float
    {
        try {
            $row = $db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "airtime_discount_percent"');
            if ($row !== null && $row['setting_value'] !== null && $row['setting_value'] !== '') {
                $val = (float)$row['setting_value'];
                if ($val >= 0 && $val <= 50) {
                    return round($val, 2);
                }
            }
        } catch (Throwable) {
        }
        return 0.0;
    }

    public static function readAirtimeWholesaleDiscountPercent(Database $db): float
    {
        try {
            $row = $db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "airtime_wholesale_discount_percent" LIMIT 1');
            if ($row !== null && $row['setting_value'] !== null && $row['setting_value'] !== '' && is_numeric($row['setting_value'])) {
                $val = (float)$row['setting_value'];
                if ($val >= 0 && $val <= 50) {
                    return round($val, 2);
                }
            }
        } catch (Throwable) {
        }
        return 0.0;
    }

    public static function readBulkSmsSettings(Database $db): array
    {
        $defaults = [
            'enabled' => true,
            'unit_price' => 3.50,
            'wholesale_unit_price' => 2.50,
            'max_recipients' => 500,
            'default_sender' => 'HAMBAK',
        ];
        try {
            $rows = $db->fetchAll(
                'SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ("bulksms_enabled", "bulksms_unit_price", "bulksms_wholesale_unit_price", "bulksms_max_recipients", "bulksms_default_sender")'
            );
            foreach ($rows as $row) {
                $k = (string)($row['setting_key'] ?? '');
                $v = $row['setting_value'] ?? null;
                if ($v === null || $v === '') {
                    continue;
                }
                if ($k === 'bulksms_enabled') {
                    $defaults['enabled'] = !in_array(strtolower(trim((string)$v)), ['0', 'false', 'off', 'no', 'disabled'], true);
                } elseif ($k === 'bulksms_unit_price' && is_numeric($v) && (float)$v > 0) {
                    $defaults['unit_price'] = round((float)$v, 2);
                } elseif ($k === 'bulksms_wholesale_unit_price' && is_numeric($v) && (float)$v >= 0) {
                    $defaults['wholesale_unit_price'] = round((float)$v, 2);
                } elseif ($k === 'bulksms_max_recipients' && is_numeric($v) && (int)$v > 0) {
                    $defaults['max_recipients'] = min(100000, max(1, (int)$v));
                } elseif ($k === 'bulksms_default_sender') {
                    $clean = preg_replace('/[^A-Za-z0-9._ -]/', '', trim((string)$v)) ?? '';
                    if ($clean !== '') {
                        $defaults['default_sender'] = substr($clean, 0, 11);
                    }
                }
            }
        } catch (Throwable) {
        }
        return $defaults;
    }

    public static function readAirtimeSwapEnabled(Database $db): bool
    {
        try {
            $row = $db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "airtime_swap_enabled" LIMIT 1');
            if ($row && $row['setting_value'] !== null && $row['setting_value'] !== '') {
                return !in_array(strtolower(trim((string)$row['setting_value'])), ['0', 'false', 'off', 'no', 'disabled'], true);
            }
        } catch (Throwable) {
        }
        return false;
    }

    private function readSettingFloat(string $key, float $default, float $min = 0.0, float $max = 100.0): float
    {
        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = :k LIMIT 1', ['k' => $key]);
            if ($row && $row['setting_value'] !== null && $row['setting_value'] !== '' && is_numeric($row['setting_value'])) {
                $val = (float)$row['setting_value'];
                if ($val >= $min && $val <= $max) {
                    return round($val, 2);
                }
            }
        } catch (Throwable) {
        }
        return $default;
    }

    private function getAirtimeDiscountPercent(): float
    {
        return self::readAirtimeDiscountPercent($this->db);
    }

    private function extractIdempotencyKey(Request $request): string
    {
        $raw = trim((string)($request->header('x-idempotency-key') ?? $request->input('idempotency_key') ?? $request->input('idempotencyKey') ?? ''));
        return $raw !== '' ? mb_substr($raw, 0, 95) : '';
    }

    private function findIdempotentOrder(string $userId, string $serviceType, string $idempotencyKey): ?array
    {
        if ($idempotencyKey === '') {
            return null;
        }
        try {
            return $this->db->fetchOne(
                'SELECT id, service_type, network, phone, plan, amount, status, provider_ref, metadata, created_at
                 FROM telecom_orders
                 WHERE user_id = :uid AND idempotency_key = :ikey
                 ORDER BY created_at DESC LIMIT 1',
                ['uid' => $userId, 'ikey' => mb_substr($idempotencyKey, 0, 95)]
            );
        } catch (Throwable) {
            return null;
        }
    }

    private function handleExistingIdempotentOrder(string $userId, string $expectedServiceType, array $existingOrder, string $successMessage, string $cardNameFallback = ''): void
    {
        $existingSvc = (string)($existingOrder['service_type'] ?? '');
        if ($existingSvc !== '' && $existingSvc !== $expectedServiceType) {
            Response::error('Idempotency key has already been used for a different telecom service.', 409);
            return;
        }

        $status = strtolower((string)($existingOrder['status'] ?? ''));
        if (in_array($status, ['failed', 'refunded'], true)) {
            Response::error('This idempotency key belongs to a previously failed or refunded order. Please submit a new request to retry.', 409);
            return;
        }

        if (in_array($expectedServiceType, ['airtime_pin', 'data_pin'], true)) {
            $walletRow = $this->db->fetchOne('SELECT wallet_balance FROM users WHERE id = :uid LIMIT 1', ['uid' => $userId]);
            $bal = (float)($walletRow['wallet_balance'] ?? 0);
            $savedVouchers = $status === 'successful'
                ? $this->fetchOrderVouchers((string)$existingOrder['id'])
                : [];
            $safeRef = 'HT-' . strtoupper(substr(str_replace('-', '', (string)$existingOrder['id']), 0, 10));
            $recipient = (string)($existingOrder['phone'] ?: $cardNameFallback);
            $orderDto = StatusNormalizationService::attachStatusFields([
                'id' => $existingOrder['id'],
                'reference' => $safeRef,
                'provider_ref' => $safeRef,
                'service' => $expectedServiceType,
                'service_type' => $expectedServiceType,
                'network' => $existingOrder['network'],
                'recipient' => $recipient,
                'phone' => $existingOrder['phone'],
                'plan' => $existingOrder['plan'],
                'amount' => (float)$existingOrder['amount'],
                'status' => $existingOrder['status'],
                'voucher_count' => count($savedVouchers),
                'created_at' => $existingOrder['created_at'],
            ], 'telecom', $existingOrder, false);
            Response::success([
                'order_id' => $existingOrder['id'],
                'reference' => $safeRef,
                'status' => $existingOrder['status'],
                'normalized_status' => $orderDto['normalized_status'],
                'status_label' => $orderDto['status_label'],
                'vouchers' => $savedVouchers,
                'pins' => $savedVouchers,
                'quantity' => count($savedVouchers),
                'balance_after' => $bal,
                'newBalance' => $bal,
                'deduplicated' => true,
                'order' => $orderDto,
            ], $successMessage);
            return;
        }

        $this->respondExistingOrder($userId, $existingOrder, $successMessage);
    }

    private function reserveOrderWithDebit(
        array $user,
        string $serviceType,
        ?string $network,
        string $phoneOrTarget,
        string $planLabel,
        float $customerAmount,
        float $wholesaleCost,
        string $txCategory,
        string $refPrefix,
        string $txDescription,
        array $txMetadata,
        array $initialOrderMetadata,
        string $idempotencyKey,
        string $lockKey,
        string $dupMessage,
        ?string $dupPlanFilter = null,
        int $dupWindowSeconds = 15,
        string $cardNameFallback = ''
    ): ?array {
        $userId = (string)$user['id'];
        $idempNorm = $idempotencyKey !== '' ? mb_substr($idempotencyKey, 0, 95) : '';
        $orderId = Security::generateUuid();
        $reference = $idempNorm !== ''
            ? $refPrefix . '_' . strtoupper(substr(hash('sha256', $userId . '|' . $serviceType . '|' . $idempNorm), 0, 12))
            : $refPrefix . '_' . strtoupper(bin2hex(random_bytes(6)));
        $txIdempKey = $idempNorm !== ''
            ? 'tel:' . hash('sha256', $userId . '|' . $idempNorm)
            : null;

        $initialOrderMetadata['internal_reference'] = $reference;
        $initialOrderMetadata = $this->sanitizeTelecomMetadata($initialOrderMetadata);

        try {
            $txOut = $this->db->withTransaction(function (Database $db) use (
                $userId,
                $serviceType,
                $network,
                $phoneOrTarget,
                $planLabel,
                $customerAmount,
                $wholesaleCost,
                $txCategory,
                $reference,
                $txDescription,
                $txMetadata,
                $initialOrderMetadata,
                $idempNorm,
                $txIdempKey,
                $orderId,
                $dupMessage,
                $dupPlanFilter,
                $dupWindowSeconds
            ) {
                if ($idempNorm !== '') {
                    $existing = $db->fetchOne(
                        'SELECT id, service_type, network, phone, plan, amount, status, provider_ref, metadata, created_at
                         FROM telecom_orders
                         WHERE user_id = :uid AND idempotency_key = :ikey
                         LIMIT 1 FOR UPDATE',
                        ['uid' => $userId, 'ikey' => $idempNorm]
                    );
                    if ($existing) {
                        return ['existing_order' => $existing];
                    }
                }

                $dupSql = 'SELECT id FROM telecom_orders
                           WHERE user_id = :uid AND service_type = :st AND phone = :ph
                             AND ABS(amount - :amt) < 0.01
                             AND status IN ("successful", "pending")
                             AND created_at >= DATE_SUB(NOW(), INTERVAL :win SECOND)';
                $dupParams = [
                    'uid' => $userId,
                    'st' => $serviceType,
                    'ph' => $phoneOrTarget,
                    'amt' => round($customerAmount, 2),
                    'win' => max(1, $dupWindowSeconds),
                ];
                if ($dupPlanFilter !== null && $dupPlanFilter !== '') {
                    $dupSql .= ' AND plan = :pl';
                    $dupParams['pl'] = $dupPlanFilter;
                }
                $dupSql .= ' LIMIT 1 FOR UPDATE';
                if ($db->fetchOne($dupSql, $dupParams)) {
                    throw new RuntimeException($dupMessage, 409);
                }

                $debitResult = $this->walletService->debit(
                    $userId,
                    $customerAmount,
                    $txCategory,
                    $reference,
                    $txDescription,
                    'internal',
                    $txMetadata,
                    $txIdempKey
                );

                $db->execute(
                    'INSERT INTO telecom_orders
                     (id, user_id, service_type, network, phone, plan, amount, cost_price, profit, provider_id, provider_ref, idempotency_key, status, metadata, created_at)
                     VALUES
                     (:id, :uid, :st, :net, :phone, :plan, :amt, :cost, 0.00, :prov, :pref, :ikey, "pending", :meta, NOW())',
                    [
                        'id' => $orderId,
                        'uid' => $userId,
                        'st' => $serviceType,
                        'net' => $network,
                        'phone' => $phoneOrTarget,
                        'plan' => $planLabel,
                        'amt' => $customerAmount,
                        'cost' => $wholesaleCost,
                        'prov' => $this->activeProviderId,
                        'pref' => $reference,
                        'ikey' => $idempNorm !== '' ? $idempNorm : null,
                        'meta' => json_encode($initialOrderMetadata),
                    ]
                );

                return [
                    'order_id' => $orderId,
                    'reference' => $reference,
                    'debit' => $debitResult,
                ];
            });
        } catch (RuntimeException $e) {
            if ((int)$e->getCode() === 409) {
                $this->releaseOrderLock($lockKey);
                Response::error($e->getMessage(), 409);
                return null;
            }
            $this->releaseOrderLock($lockKey);
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 422;
            Response::error($errMsg, $status);
            return null;
        } catch (Throwable $e) {
            $isDupRace = $idempNorm !== '' && (
                ($e instanceof \PDOException && ((string)$e->getCode() === '23000' || (int)($e->errorInfo[1] ?? 0) === 1062))
                || str_contains(strtolower($e->getMessage()), 'duplicate entry')
            );
            if ($isDupRace) {
                $existingOrder = $this->findIdempotentOrder($userId, $serviceType, $idempNorm);
                if ($existingOrder) {
                    $this->releaseOrderLock($lockKey);
                    $this->handleExistingIdempotentOrder(
                        $userId,
                        $serviceType,
                        $existingOrder,
                        'Duplicate request prevented; returning existing order.',
                        $cardNameFallback
                    );
                    return null;
                }
            }
            $this->releaseOrderLock($lockKey);
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 422;
            Response::error($errMsg, $status);
            return null;
        }

        if (!empty($txOut['existing_order'])) {
            $this->releaseOrderLock($lockKey);
            $this->handleExistingIdempotentOrder(
                $userId,
                $serviceType,
                $txOut['existing_order'],
                'Duplicate request prevented; returning existing order.',
                $cardNameFallback
            );
            return null;
        }

        return $txOut;
    }

    private function issueOrderRefund(array $orderRow, string $refundPrefix, string $description, ?string $fallbackOrigRef = null): array
    {
        $meta = [];
        if (!empty($orderRow['metadata']) && is_string($orderRow['metadata'])) {
            $dec = json_decode($orderRow['metadata'], true);
            if (is_array($dec)) {
                $meta = $dec;
            }
        } elseif (is_array($orderRow['metadata'] ?? null)) {
            $meta = $orderRow['metadata'];
        }

        $origRef = trim((string)($meta['internal_reference'] ?? $fallbackOrigRef ?? $orderRow['provider_ref'] ?? $orderRow['id'] ?? ''));
        $refundStem = $refundPrefix === 'REFUND_'
            ? $origRef
            : trim((string)($orderRow['provider_ref'] ?: $origRef ?: $orderRow['id']));
        $refundRef = $refundPrefix . $refundStem;

        return $this->walletService->attemptConfirmedRefund(
            (string)$orderRow['user_id'],
            (float)$orderRow['amount'],
            'manual_adjustment',
            $refundRef,
            $description,
            [
                'order_id' => $orderRow['id'],
                'original_reference' => $origRef,
                'service_type' => $orderRow['service_type'] ?? null,
            ],
            [
                'original_reference' => $origRef,
                'max_refundable_amount' => (float)$orderRow['amount'],
                'idempotency_key' => 'refund:' . mb_substr($origRef !== '' ? $origRef : $refundRef, 0, 90),
            ]
        );
    }

    private function respondExistingOrder(string $userId, array $existingOrder, string $message): void
    {
        $walletRow = $this->db->fetchOne('SELECT wallet_balance FROM users WHERE id = :uid LIMIT 1', ['uid' => $userId]);
        $bal = (float)($walletRow['wallet_balance'] ?? 0);
        $safeRef = 'HT-' . strtoupper(substr(str_replace('-', '', (string)$existingOrder['id']), 0, 10));
        $orderDto = StatusNormalizationService::attachStatusFields([
            'id' => $existingOrder['id'],
            'reference' => $safeRef,
            'provider_ref' => $safeRef,
            'service' => $existingOrder['service_type'],
            'service_type' => $existingOrder['service_type'],
            'network' => $existingOrder['network'] ?? null,
            'recipient' => $existingOrder['phone'],
            'phone' => $existingOrder['phone'],
            'plan' => $existingOrder['plan'],
            'amount' => (float)$existingOrder['amount'],
            'status' => $existingOrder['status'],
            'created_at' => $existingOrder['created_at'],
        ], 'telecom', $existingOrder, false);
        Response::success([
            'order_id' => $existingOrder['id'],
            'reference' => $safeRef,
            'network' => $existingOrder['network'] ?? null,
            'phone' => $existingOrder['phone'],
            'amount' => (float)$existingOrder['amount'],
            'status' => $existingOrder['status'],
            'normalized_status' => $orderDto['normalized_status'],
            'status_label' => $orderDto['status_label'],
            'balance_after' => $bal,
            'newBalance' => $bal,
            'deduplicated' => true,
            'order' => $orderDto,
        ], $message);
    }

    private function extractTelecomCostAndSanitize(
        string $providerId,
        array $dispatch,
        float $configuredWholesaleCost,
        float $sellingPrice,
        ?string $existingProvRespJson = null,
        string $eventType = 'initial_submit'
    ): array {
        $costInfo = ProviderCostExtractor::extract($providerId, $dispatch, $configuredWholesaleCost, $sellingPrice);
        $effectiveCost = (!empty($costInfo['actual_cost_available']) && (float)($costInfo['external_provider_cost'] ?? 0) > 0)
            ? round((float)$costInfo['external_provider_cost'], 2)
            : round(max(0.0, $configuredWholesaleCost), 2);
        $effectiveProfit = round($sellingPrice - $effectiveCost, 2);

        $rawStatus = trim((string)(
            $dispatch['provider_status']
            ?? $dispatch['raw']['content']['transactions']['status']
            ?? $dispatch['raw']['status']
            ?? $dispatch['raw']['Status']
            ?? $dispatch['status']
            ?? ''
        ));
        if (strlen($rawStatus) > 64) {
            $rawStatus = substr($rawStatus, 0, 64);
        }

        $provRespJson = ProviderResponseSanitizer::appendEventHistory(
            $existingProvRespJson,
            $eventType,
            $dispatch['raw'] ?? $dispatch,
            $rawStatus !== '' ? $rawStatus : null
        );
        $sanitizedDispatch = ProviderResponseSanitizer::sanitizePayload($dispatch);
        if (!is_array($sanitizedDispatch)) {
            $sanitizedDispatch = [];
        }

        return [
            'cost_price' => $effectiveCost,
            'profit' => $effectiveProfit,
            'cost_breakdown' => $costInfo,
            'provider_status' => $rawStatus !== '' ? $rawStatus : null,
            'provider_response' => $provRespJson,
            'sanitized_dispatch' => $sanitizedDispatch,
        ];
    }

    private function updateTelecomOrderOutcome(
        Database $db,
        string $orderId,
        string $status,
        string $normalizedStatus,
        float $profit,
        array $meta,
        ?string $providerRef = null,
        ?float $costPrice = null,
        ?string $providerStatus = null,
        ?string $providerResponseJson = null,
        ?array $costBreakdown = null
    ): void {
        $sanitizedMeta = $this->sanitizeTelecomMetadata($meta);
        $baseSet = ['status = :st', 'profit = :profit', 'metadata = :meta', 'updated_at = NOW()'];
        $baseParams = [
            'st' => $status,
            'profit' => round($profit, 2),
            'meta' => json_encode($sanitizedMeta, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}',
            'id' => $orderId,
        ];
        if ($providerRef !== null) {
            $baseSet[] = 'provider_ref = :pref';
            $baseParams['pref'] = $providerRef;
        }
        if ($costPrice !== null) {
            $baseSet[] = 'cost_price = :cost';
            $baseParams['cost'] = round($costPrice, 2);
        }

        $p7dSet = $baseSet;
        $p7dParams = $baseParams;
        $p7dSet[] = 'normalized_status = :nst';
        $p7dParams['nst'] = $normalizedStatus;
        if ($providerStatus !== null) {
            $p7dSet[] = 'provider_status = :pst';
            $p7dParams['pst'] = substr($providerStatus, 0, 64);
        }
        if ($providerResponseJson !== null) {
            $p7dSet[] = 'provider_response = :pres';
            $p7dParams['pres'] = $providerResponseJson;
        }
        if ($costBreakdown !== null) {
            $p7dSet[] = 'cost_breakdown = :cb';
            $p7dParams['cb'] = json_encode($costBreakdown, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        }

        try {
            $db->execute('UPDATE telecom_orders SET ' . implode(', ', $p7dSet) . ' WHERE id = :id', $p7dParams);
        } catch (Throwable) {
            $db->execute('UPDATE telecom_orders SET ' . implode(', ', $baseSet) . ' WHERE id = :id', $baseParams);
        }
        try {
            \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('telecom_orders', $orderId);
        } catch (Throwable) {
        }
    }

    private function acquireOrderLock(string $userId, string $serviceType, string $target): string
    {
        $lockName = 'ht_tel_' . substr(hash('sha256', $userId . '|' . $serviceType . '|' . strtolower(trim($target))), 0, 56);
        try {
            $row = $this->db->fetchOne('SELECT GET_LOCK(:k, 3) AS acquired', ['k' => $lockName]);
            if ((int)($row['acquired'] ?? 0) !== 1) {
                Response::error('An identical order request is currently processing. Please wait a few seconds before retrying.', 409);
            }
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomOrderLock', $e, [
                'user_id' => $userId,
                'service_type' => $serviceType,
            ]);
            Response::error('Unable to safely serialize order request right now. Please try again shortly.', 503);
        }
        register_shutdown_function(function () use ($lockName): void {
            $this->releaseOrderLock($lockName);
        });
        return $lockName;
    }

    private function releaseOrderLock(string $lockName): void
    {
        if ($lockName === '') {
            return;
        }
        try {
            $this->db->execute('DO RELEASE_LOCK(:k)', ['k' => $lockName]);
        } catch (Throwable) {
        }
    }

    private function hasRecentDuplicateOrder(string $userId, string $serviceType, string $phone, float $amount, ?string $plan = null, int $windowSeconds = 15): bool
    {
        try {
            $sql = 'SELECT id FROM telecom_orders
                    WHERE user_id = :uid AND service_type = :st AND phone = :ph
                      AND ABS(amount - :amt) < 0.01
                      AND status IN ("successful", "pending")
                      AND created_at >= DATE_SUB(NOW(), INTERVAL :win SECOND)';
            $params = [
                'uid' => $userId,
                'st' => $serviceType,
                'ph' => $phone,
                'amt' => round($amount, 2),
                'win' => max(1, $windowSeconds),
            ];
            if ($plan !== null && $plan !== '') {
                $sql .= ' AND plan = :pl';
                $params['pl'] = $plan;
            }
            $sql .= ' LIMIT 1';
            return (bool)$this->db->fetchOne($sql, $params);
        } catch (Throwable) {
            return false;
        }
    }

    /**
     * Strip sensitive raw provider payloads, headers, secrets, and voucher PINs from telecom_orders.metadata
     * while preserving accounting/reconciliation fields (internal_reference, cost_breakdown, refund_confirmed, etc.).
     */
    private function sanitizeTelecomMetadata(array $meta): array
    {
        $strippedKeys = [
            'raw', 'raw_response', 'provider_payload', 'provider_raw',
            'headers', 'http_headers', 'authorization',
            'vouchers', 'cards', 'pins', 'pin_list',
            'secret', 'secret_key', 'api_key', 'apikey', 'webhook_secret',
            'password', 'pin', 'nin', 'bvn', 'vnin',
        ];
        foreach ($strippedKeys as $k) {
            unset($meta[$k]);
        }
        $sanitized = ProviderResponseSanitizer::sanitizePayload($meta);
        return is_array($sanitized) ? $sanitized : [];
    }

    /**
     * Atomically claim a telecom webhook delivery key before state mutation to prevent replay processing.
     */
    private function claimTelecomWebhookDelivery(
        string $providerId,
        string $deliveryKey,
        ?string $reference,
        ?string $status,
        string $rawBody
    ): bool {
        SchemaSync::syncSecurityAndReferralSchema($this->db);
        $cleanKey = substr(trim($deliveryKey), 0, 191);
        if ($cleanKey === '') {
            $cleanKey = 'sha256_' . hash('sha256', $rawBody !== '' ? $rawBody : ($providerId . '|' . ($reference ?? '') . '|' . ($status ?? '')));
        }
        $payloadHash = hash('sha256', $rawBody !== '' ? $rawBody : ($cleanKey . '|' . ($status ?? '')));
        try {
            return (bool)$this->db->withTransaction(function (Database $db) use ($providerId, $cleanKey, $reference, $status, $payloadHash) {
                $existing = $db->fetchOne(
                    'SELECT id FROM webhook_deliveries WHERE provider_id = :pid AND delivery_key = :dkey LIMIT 1 FOR UPDATE',
                    ['pid' => $providerId, 'dkey' => $cleanKey]
                );
                if ($existing) {
                    return false;
                }
                $db->execute(
                    'INSERT INTO webhook_deliveries
                        (id, provider_id, delivery_key, reference, status_received, payload_hash, created_at)
                     VALUES (:id, :pid, :dkey, :ref, :st, :ph, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'pid' => substr($providerId, 0, 50),
                        'dkey' => $cleanKey,
                        'ref' => $reference !== null && $reference !== '' ? substr($reference, 0, 128) : null,
                        'st' => $status !== null && $status !== '' ? substr($status, 0, 64) : null,
                        'ph' => $payloadHash,
                    ]
                );
                return true;
            });
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomWebhookClaim', $e, [
                'provider_id' => $providerId,
                'delivery_key' => $cleanKey,
            ]);
            return false;
        }
    }

    private function verifyWebhookSecretHeader(Request $request, string $raw, string $providerCode, string $envKey): array
    {
        $secret = trim((string)(getenv($envKey) ?: ($_ENV[$envKey] ?? '')));
        if ($secret === '') {
            try {
                $sRow = $this->db->fetchOne(
                    'SELECT setting_value FROM system_settings WHERE setting_key = :sk LIMIT 1',
                    ['sk' => $providerCode . '_webhook_secret']
                );
                if ($sRow && !empty($sRow['setting_value'])) {
                    $secret = trim((string)$sRow['setting_value']);
                }
            } catch (Throwable) {
            }
        }
        if ($secret === '') {
            try {
                $row = $this->db->fetchOne('SELECT webhook_secret FROM providers WHERE id = :id OR code = :code LIMIT 1', [
                    'id' => $providerCode,
                    'code' => $providerCode,
                ]);
                if ($row && !empty($row['webhook_secret'])) {
                    $secret = trim((string)$row['webhook_secret']);
                }
            } catch (Throwable) {
            }
        }

        if ($secret === '') {
            return ['configured' => false, 'authenticated' => false];
        }

        $vicomSig = trim((string)(
            $request->header('vicom_ulamadata_signature')
            ?? $request->header('vicom-ulamadata-signature')
            ?? ''
        ));
        $vicomTsRaw = trim((string)($request->header('vicom-webhook-timestamp') ?? $request->header('vicom_webhook_timestamp') ?? ''));
        if ($vicomSig !== '' && $vicomTsRaw !== '') {
            if (!ctype_digit($vicomTsRaw) || abs(time() - (int)$vicomTsRaw) > 300) {
                return ['configured' => true, 'authenticated' => false];
            }
        }

        $sigHeader = trim((string)(
            $vicomSig !== '' ? $vicomSig : (
                $request->header('x-ulamadata-signature')
                ?? $request->header('x-vtpass-signature')
                ?? $request->header('x-webhook-signature')
                ?? $request->header('x-signature')
                ?? $request->header('x-webhook-secret')
                ?? ''
            )
        ));
        $authHeader = trim((string)($request->header('authorization') ?? ''));
        $bearer = str_starts_with(strtolower($authHeader), 'bearer ') ? trim(substr($authHeader, 7)) : '';
        $expectedHmac = hash_hmac('sha256', $raw, $secret);

        $sigMatched = $sigHeader !== '' && (
            hash_equals($secret, $sigHeader)
            || hash_equals($expectedHmac, strtolower($sigHeader))
            || hash_equals('sha256=' . $expectedHmac, strtolower($sigHeader))
        );
        $bearerMatched = $bearer !== '' && hash_equals($secret, $bearer);

        return ['configured' => true, 'authenticated' => ($sigMatched || $bearerMatched)];
    }

    private function getNetworkPrefixMap(): array
    {
        $fallback = [
            'MTN' => ['0702', '0703', '0704', '0706', '0707', '0803', '0806', '0810', '0813', '0814', '0816', '0903', '0906', '0913', '0916'],
            'AIRTEL' => ['0701', '0708', '0802', '0808', '0812', '0901', '0902', '0904', '0907', '0911', '0912'],
            'GLO' => ['0705', '0805', '0807', '0811', '0815', '0905', '0915'],
            '9MOBILE' => ['0809', '0817', '0818', '0908', '0909'],
        ];
        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "ulamadata_network_prefixes"');
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded) && !empty($decoded)) {
                    foreach ($fallback as $net => $pfxs) {
                        $apiPfxs = $decoded[$net]['prefixes'] ?? [];
                        if (is_array($apiPfxs) && !empty($apiPfxs)) {
                            $fallback[$net] = array_values(array_unique(array_merge($apiPfxs, $pfxs)));
                        }
                    }
                    return $fallback;
                }
            }
            if ($this->adapter instanceof UlamaDataAdapter) {
                $nets = $this->adapter->getNetworks('data');
                if (!empty($nets)) {
                    $map = [];
                    foreach ($nets as $n) {
                        $map[$n['network']] = $n;
                        if (!empty($n['prefixes'])) {
                            $fallback[$n['network']] = array_values(array_unique(array_merge($n['prefixes'], $fallback[$n['network']] ?? [])));
                        }
                    }
                    $this->db->execute(
                        'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                         VALUES ("set_ulamadata_prefixes", "ulamadata_network_prefixes", :v, "telecom", "Cached network prefixes")
                         ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                        ['v' => json_encode($map), 'v2' => json_encode($map)]
                    );
                }
            }
        } catch (Throwable) {
        }
        return $fallback;
    }

    private function normalizeNigerianPhone(string $raw): string
    {
        $digits = preg_replace('/\D+/', '', trim($raw));
        if (str_starts_with($digits, '234') && strlen($digits) === 13) {
            $digits = '0' . substr($digits, 3);
        } elseif (strlen($digits) === 10 && preg_match('/^[789][01]\d{8}$/', $digits)) {
            $digits = '0' . $digits;
        }
        return $digits;
    }

    private function validatePhoneForNetwork(string $rawPhone, string $selectedNetwork, bool $ported = false): array
    {
        $phone = $this->normalizeNigerianPhone($rawPhone);
        $selected = strtoupper(trim($selectedNetwork));
        if ($selected === 'ETISALAT') {
            $selected = '9MOBILE';
        }

        if (!preg_match('/^0[789][01]\d{8}$/', $phone)) {
            return [
                'valid' => false,
                'matches_network' => false,
                'ported' => $ported,
                'ported_allowed' => false,
                'formatted_phone' => $phone,
                'detected_network' => null,
                'selected_network' => $selected,
                'message' => 'Enter a valid 11-digit Nigerian mobile number (e.g. 0803..., 0814..., 0901...).',
            ];
        }

        $prefixMap = $this->getNetworkPrefixMap();
        $prefix4 = substr($phone, 0, 4);
        $prefix5 = substr($phone, 0, 5);
        $detected = null;
        foreach ($prefixMap as $net => $prefixes) {
            if (in_array($prefix5, $prefixes, true) || in_array($prefix4, $prefixes, true)) {
                $detected = $net;
                break;
            }
        }

        if ($detected === null) {
            if ($ported) {
                return [
                    'valid' => true,
                    'matches_network' => true,
                    'ported' => true,
                    'ported_allowed' => true,
                    'formatted_phone' => $phone,
                    'detected_network' => null,
                    'selected_network' => $selected,
                    'message' => "{$phone} accepted in ported-number mode for {$selected}.",
                ];
            }
            return [
                'valid' => false,
                'matches_network' => false,
                'ported' => false,
                'ported_allowed' => false,
                'formatted_phone' => $phone,
                'detected_network' => null,
                'selected_network' => $selected,
                'message' => "Number prefix {$prefix4} could not be matched to a supported Nigerian mobile carrier. Enable Ported / MNP mode if transferred.",
            ];
        }

        $matches = ($selected === '' || $detected === $selected);
        if (!$matches) {
            if ($ported) {
                return [
                    'valid' => true,
                    'matches_network' => false,
                    'ported' => true,
                    'ported_allowed' => true,
                    'formatted_phone' => $phone,
                    'detected_network' => $detected,
                    'selected_network' => $selected,
                    'message' => "{$phone} has {$detected} prefix, confirmed as ported to {$selected} (MNP).",
                ];
            }
            return [
                'valid' => true,
                'matches_network' => false,
                'ported' => false,
                'ported_allowed' => false,
                'formatted_phone' => $phone,
                'detected_network' => $detected,
                'selected_network' => $selected,
                'message' => "{$phone} belongs to {$detected}, which does not match your selected network ({$selected}). Select {$detected} or mark the line as ported (MNP).",
            ];
        }

        return [
            'valid' => true,
            'matches_network' => true,
            'ported' => $ported,
            'ported_allowed' => true,
            'formatted_phone' => $phone,
            'detected_network' => $detected,
            'selected_network' => $selected,
            'message' => "{$phone} verified for {$detected} Nigeria.",
        ];
    }

    /**
     * POST /api/telecom/validate-phone
     */
    public function validatePhone(Request $request): void
    {
        Auth::requireAuth($request);
        $phone = (string)$request->input('phone', '');
        $network = strtoupper(trim((string)$request->input('network', '')));
        $ported = filter_var($request->input('ported') ?? $request->input('allow_ported') ?? false, FILTER_VALIDATE_BOOLEAN);
        if (trim($phone) === '' || $network === '') {
            Response::error('Recipient phone number and network are required for validation.', 422);
            return;
        }
        $result = $this->validatePhoneForNetwork($phone, $network, $ported);
        Response::success($result, $result['message']);
    }

    /**
     * 1. GET /api/telecom/plans
     * Dynamic service catalogue from database cache
     */
    public function plans(Request $request): void
    {
        $this->ensureDataSchema();
        $network = strtoupper((string)$request->query('network', ''));

        // Check if requester is authenticated admin
        $user = Auth::user($request);
        $isAdmin = $user && in_array($user['role'] ?? '', ['admin', 'superadmin'], true);

        // Serve DB-cached plans instantly to customers; only sync live upstream when table is empty
        // or when an authenticated admin explicitly requests ?refresh=true.
        $forceRefresh = $isAdmin && filter_var($request->query('refresh', false), FILTER_VALIDATE_BOOLEAN);
        $this->refreshDataPlansIfStale($forceRefresh, $isAdmin);

        if ($isAdmin) {
            $sql = 'SELECT id, provider_plan_id, network, network_id, name, size, plan_type as type, validity, wholesale_cost, price, pricing_mode, fixed_price, markup_percent, discount_percent, admin_price_locked, is_active as enabled, provider_id as provider 
                    FROM telecom_plans WHERE is_active = 1 ';
            $params = [];
            if (!empty($network)) {
                $sql .= 'AND network = :net ';
                $params['net'] = $network;
            }
            $sql .= 'ORDER BY network ASC, plan_type ASC, price ASC';

            $dataPlans = $this->db->fetchAll($sql, $params);
            foreach ($dataPlans as &$p) {
                $p['wholesale_cost'] = round((float)$p['wholesale_cost'], 2);
                $p['price'] = round((float)$p['price'], 2);
                $p['fixed_price'] = $p['fixed_price'] !== null ? round((float)$p['fixed_price'], 2) : null;
                $p['markup_percent'] = $p['markup_percent'] !== null ? round((float)$p['markup_percent'], 2) : null;
                $p['discount_percent'] = $p['discount_percent'] !== null ? round((float)$p['discount_percent'], 2) : null;
                $p['admin_price_locked'] = (bool)($p['admin_price_locked'] ?? false);
                $p['margin'] = round($p['price'] - $p['wholesale_cost'], 2);
                $p['enabled'] = (bool)$p['enabled'];
            }
        } else {
            // CUSTOMER-SAFE MODEL: Omits wholesale_cost, provider_plan_id, pricing rules, and provider completely
            \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
            $sql = 'SELECT id, network, name, size, plan_type as type, validity, price, is_active as enabled, disabled_reason 
                    FROM telecom_plans WHERE is_active = 1 ';
            $params = [];
            if (!empty($network)) {
                $sql .= 'AND network = :net ';
                $params['net'] = $network;
            }
            $sql .= 'ORDER BY network ASC, plan_type ASC, price ASC';

            $dataPlans = $this->db->fetchAll($sql, $params);
            $blockedPlanIds = $this->safeguard()->getBlockedTelecomPlanIds();
            $availSvc = $this->availability();
            $filteredPlans = [];
            foreach ($dataPlans as $p) {
                $pid = (string)$p['id'];
                if (isset($blockedPlanIds[$pid])) {
                    continue;
                }
                $av = $availSvc->evaluate([
                    'service_domain' => 'telecom_plan',
                    'service_key' => $pid,
                    'category_key' => 'category:data',
                    'is_active' => true,
                    'customer_price' => (float)$p['price'],
                    'disabled_reason' => $p['disabled_reason'] ?? null,
                ]);
                if (!$av['allowed']) {
                    continue;
                }
                unset($p['disabled_reason']);
                $p['price'] = round((float)$p['price'], 2);
                $p['enabled'] = (bool)$p['enabled'];
                $filteredPlans[] = $p;
            }
            $dataPlans = $filteredPlans;
        }

        $categoriesByNetwork = [];
        foreach ($dataPlans as $p) {
            $netKey = $p['network'];
            $cat = $p['type'];
            if (!isset($categoriesByNetwork[$netKey])) {
                $categoriesByNetwork[$netKey] = [];
            }
            if (!in_array($cat, $categoriesByNetwork[$netKey], true)) {
                $categoriesByNetwork[$netKey][] = $cat;
            }
        }

        if ($isAdmin) {
            $cablePackages = $this->db->fetchAll('SELECT * FROM cable_packages WHERE is_active = 1 ORDER BY provider ASC, price ASC');
            $electricityDiscos = $this->db->fetchAll('SELECT * FROM electricity_discos WHERE is_active = 1 ORDER BY name ASC');
        } else {
            $cablePackages = $this->db->fetchAll(
                'SELECT id, provider as provider_type, name, price, is_active
                 FROM cable_packages
                 WHERE is_active = 1 AND price > 0 AND (wholesale_cost <= 0 OR price >= wholesale_cost)
                 ORDER BY provider ASC, price ASC'
            );
            $electricityDiscos = $this->db->fetchAll('SELECT id, name, code, is_active FROM electricity_discos WHERE is_active = 1 ORDER BY name ASC');
        }
        try {
            $examSql = $isAdmin
                ? 'SELECT id, name, price, is_active FROM exam_packages WHERE is_active = 1 ORDER BY price ASC'
                : 'SELECT id, name, price, is_active FROM exam_packages WHERE is_active = 1 AND price > 0 AND (wholesale_cost <= 0 OR price >= wholesale_cost) ORDER BY price ASC';
            $examPackages = $this->db->fetchAll($examSql);
        } catch (\Throwable) {
            $examPackages = [];
        }

        try {
            $airtimeSwap = $this->db->fetchAll('SELECT network, conversion_rate_percent, conversion_rate_percent as swap_rate_percent, is_active FROM airtime_swap_configs WHERE is_active = 1');
        } catch (\Throwable) {
            $airtimeSwap = [];
        }

        $airtimeDiscount = $this->getAirtimeDiscountPercent();
        $bulkSms = self::readBulkSmsSettings($this->db);
        $publicAvail = $this->availability()->getPublicSummary();
        if (!$isAdmin) {
            $availSvc = $this->availability();
            $cablePackages = array_values(array_filter($cablePackages, fn($cb) => $availSvc->evaluate([
                'service_domain' => 'cable',
                'service_key' => (string)($cb['id'] ?? ''),
                'category_key' => 'category:cable',
                'customer_price' => (float)($cb['price'] ?? 0),
            ])['allowed']));
            $electricityDiscos = array_values(array_filter($electricityDiscos, fn($dc) => $availSvc->evaluate([
                'service_domain' => 'electricity',
                'service_key' => (string)($dc['id'] ?? ''),
                'category_key' => 'category:electricity',
            ])['allowed']));
            $examPackages = array_values(array_filter($examPackages, fn($ex) => $availSvc->evaluate([
                'service_domain' => 'exam',
                'service_key' => (string)($ex['id'] ?? ''),
                'category_key' => 'category:exam',
                'customer_price' => (float)($ex['price'] ?? 0),
            ])['allowed']));
            if (empty($publicAvail['telecom_categories']['airtime_swap'])) {
                $airtimeSwap = [];
            }
        }

        ServiceVisibilityService::sendNoCacheHeaders();
        $visRole = strtolower(trim((string)($user['role'] ?? 'customer')));
        if ($visRole !== 'superadmin') {
            if (empty(ServiceVisibilityService::isAllowed($this->db, $user, 'telecom', 'data', 'data')['allowed'])) {
                $dataPlans = [];
                $categoriesByNetwork = [];
            }
            if (empty(ServiceVisibilityService::isAllowed($this->db, $user, 'telecom', 'cable', 'cable')['allowed'])) {
                $cablePackages = [];
            }
            if (empty(ServiceVisibilityService::isAllowed($this->db, $user, 'telecom', 'electricity', 'electricity')['allowed'])) {
                $electricityDiscos = [];
            }
            if (empty(ServiceVisibilityService::isAllowed($this->db, $user, 'telecom', 'exam', 'exam')['allowed'])) {
                $examPackages = [];
            }
            if (empty(ServiceVisibilityService::isAllowed($this->db, $user, 'telecom', 'airtime_swap', 'airtime_swap')['allowed'])) {
                $airtimeSwap = [];
            }
        }
        Response::success([
            'activeProvider' => $isAdmin ? $this->activeProviderId : 'sovereign',
            'active_provider' => $isAdmin ? $this->activeProviderId : 'sovereign',
            'catalog_version' => $publicAvail['catalog_version'],
            'available_categories' => $publicAvail['available_telecom_categories'],
            'telecom_categories' => $publicAvail['telecom_categories'],
            'available_airtime_networks' => $publicAvail['available_airtime_networks'],
            'available_data_networks' => $publicAvail['available_data_networks'],
            'plans' => $dataPlans,
            'categories_by_network' => $categoriesByNetwork,
            'cable_packages' => $cablePackages,
            'electricity_discos' => $electricityDiscos,
            'exam_packages' => $examPackages,
            'airtime_swap' => $airtimeSwap,
            'airtime_discount_percent' => $airtimeDiscount,
            'bulksms_unit_price' => $bulkSms['unit_price'],
            'bulksms_sender_id' => $bulkSms['default_sender'],
        ]);
    }

    /**
     * 2. POST /api/telecom/plans/sync (Admin or Auto)
     * Dynamic catalogue synchronization directly from provider
     */
    public function syncPlans(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $recalc = filter_var($request->input('recalculate_unlocked', false), FILTER_VALIDATE_BOOLEAN);
        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $res = $this->adapter->syncLivePlans($recalc);
            } else {
                $res = $this->adapter->syncLivePlans();
            }
            AdminAuditService::record(
                $this->db,
                $admin,
                'ADMIN_TELECOM_PLANS_SYNCED',
                'telecom_plans',
                $this->activeProviderId,
                [
                    'provider_id' => $this->activeProviderId,
                    'recalculate_unlocked' => $recalc,
                    'synced_count' => (int)($res['synced_count'] ?? 0),
                    'preserved_overrides' => (int)($res['preserved_overrides'] ?? 0),
                ],
                'success',
                $request
            );
            Response::success($res, "Successfully synchronized {$res['synced_count']} plans from UlamaData (preserved {$res['preserved_overrides']} admin-configured prices)!");
        } catch (Throwable $e) {
            AdminAuditService::record(
                $this->db,
                $admin,
                'ADMIN_TELECOM_PLANS_SYNC_FAILED',
                'telecom_plans',
                $this->activeProviderId,
                ['provider_id' => $this->activeProviderId, 'error' => $e->getMessage()],
                'failed',
                $request
            );
            Response::error('Failed to sync plans from provider: ' . $e->getMessage(), 502);
        }
    }

    /**
     * 3. POST /api/telecom/data and POST /api/telecom/purchase-data
     */
    public function purchaseData(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'data', 'data');
        $planId = trim((string)($request->input('planId') ?? $request->input('plan_id', '')));
        $rawPhone = trim((string)$request->input('phone', ''));
        $selectedNetwork = strtoupper(trim((string)$request->input('network', '')));
        $ported = filter_var($request->input('ported') ?? $request->input('allow_ported') ?? false, FILTER_VALIDATE_BOOLEAN);
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if ($planId === '' || $rawPhone === '') {
            Response::error('Data plan selection and recipient phone number are required.', 422);
            return;
        }

        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'data', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'data', $existingOrder, 'Duplicate request prevented; returning existing data bundle order.');
                return;
            }
        }

        $plan = $this->db->fetchOne(
            'SELECT * FROM telecom_plans WHERE (id = :id OR provider_plan_id = :ppid) AND is_active = 1 ORDER BY (provider_id = :aprov) DESC, id ASC LIMIT 1',
            [
                'id' => $planId,
                'ppid' => $planId,
                'aprov' => $this->activeProviderId,
            ]
        );
        if (!$plan) {
            Response::error('Selected data plan is currently not available.', 404);
            return;
        }
        $planProviderId = strtolower(trim((string)($plan['provider_id'] ?? '')));
        if ($planProviderId !== '' && $planProviderId !== $this->activeProviderId) {
            Response::error('Selected data plan is not available on the currently active telecom provider. Please refresh plans and try again.', 409);
            return;
        }
        if ((float)($plan['wholesale_cost'] ?? 0) >= 100000.0 && (float)($plan['price'] ?? 0) < (float)($plan['wholesale_cost'] ?? 0) && (string)($plan['disabled_reason'] ?? '') !== 'admin_override') {
            Response::error('Selected data plan is temporarily suspended due to upstream tariff anomaly.', 409);
            return;
        }

        if ($selectedNetwork !== '' && $selectedNetwork !== strtoupper((string)$plan['network'])) {
            Response::error("Selected plan belongs to {$plan['network']}, not {$selectedNetwork}.", 422);
            return;
        }

        $phoneCheck = $this->validatePhoneForNetwork($rawPhone, (string)$plan['network'], $ported);
        if (!$phoneCheck['valid'] || (!$phoneCheck['matches_network'] && !$ported)) {
            Response::error($phoneCheck['message'], 422);
            return;
        }
        $phone = $phoneCheck['formatted_phone'];

        $price = round((float)$plan['price'], 2);
        $wholesaleCost = round((float)$plan['wholesale_cost'], 2);
        if ($price <= 0) {
            Response::error('Data plan selling price is not configured. Contact support.', 422);
            return;
        }
        $planLabel = "{$plan['network']} {$plan['size']} ({$plan['plan_type']})";

        // Centralized pre-debit service availability check (admin status + provider health + config)
        $this->availability()->enforceOrRespond([
            'service_domain' => 'telecom_plan',
            'service_key' => (string)$plan['id'],
            'category_key' => 'category:data',
            'provider_id' => (string)($plan['provider_id'] ?? $this->activeProviderId),
            'is_active' => (bool)($plan['is_active'] ?? true),
            'customer_price' => $price,
            'disabled_reason' => $plan['disabled_reason'] ?? null,
        ], (string)$user['id']);

        // Central pre-debit financial loss prevention check (blocks negative margin unless approved subsidy exception exists)
        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'telecom_plan',
            'service_key' => (string)$plan['id'],
            'service_name' => $planLabel,
            'provider_id' => (string)($plan['provider_id'] ?? $this->activeProviderId),
            'fulfilment_mode' => 'external',
            'is_active' => (bool)($plan['is_active'] ?? true),
            'customer_price' => $price,
            'provider_cost' => $wholesaleCost,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $profit = round($price - $wholesaleCost, 2);

        // Enforce compulsory Transaction PIN before acquiring order lock or debiting wallet
        $this->verifyTransactionPinOrFail($user, $request, 'telecom_data', 'data');

        // Pre-debit intelligent telecom readiness check (live balance + active status + blocks VTpass sandbox)
        $this->enforcePreDebitTelecomRoute('data', (float)$wholesaleCost, (float)$price);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'data', $idempotencyKey !== '' ? $idempotencyKey : ($phone . '|' . $plan['id']));

        // 1. Atomic Wallet Debit + Pending Order Pre-Reservation (commits BEFORE external provider HTTP call)
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'data',
            (string)$plan['network'],
            $phone,
            $planLabel,
            (float)$price,
            (float)$wholesaleCost,
            'data_purchase',
            'HT_DAT',
            "{$plan['network']} {$plan['size']} Data top-up to {$phone}",
            ['plan_id' => $plan['id'], 'phone' => $phone],
            ['plan_id' => $plan['id'], 'validity' => $plan['validity']],
            $idempotencyKey,
            $lockKey,
            'An identical data bundle purchase for this number was just submitted. Please check your Order History before retrying.',
            $planLabel,
            15
        );
        if (!$reserved) {
            return;
        }
        $this->safeguard()->recordExceptionUsage($sgEval, (string)$reserved['reference'], (string)$user['id']);
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];

        // 2. Dispatch to Live Provider (strictly outside DB transaction)
        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatchRes = $this->adapter->purchaseData($plan['network'], $phone, $plan['provider_plan_id'], $ported, $reference);
            } else {
                $dispatchRes = $this->adapter->purchaseData($plan['network'], $phone, $plan['provider_plan_id'], $ported);
            }

            $orderStatus = ($dispatchRes['status'] ?? 'successful') === 'pending' ? 'pending' : 'successful';
            $providerRef = (string)($dispatchRes['provider_reference'] ?? $reference);
            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatchRes, $wholesaleCost, $price, null, 'initial_submit');
            $effectiveWholesale = $extracted['cost_price'];
            $effectiveProfit = $orderStatus === 'successful' ? $extracted['profit'] : 0.00;
            $normStatus = StatusNormalizationService::normalizeStatus('telecom', $orderStatus);

            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                $orderStatus,
                $normStatus,
                $effectiveProfit,
                [
                    'internal_reference' => $reference,
                    'plan_id' => $plan['id'],
                    'validity' => $plan['validity'],
                    'api_response' => $extracted['sanitized_dispatch']['api_response'] ?? null,
                    'cost_breakdown' => $extracted['cost_breakdown'],
                ],
                $providerRef,
                $effectiveWholesale,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            $customerSafeRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));
            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $customerSafeRef,
                'provider_ref' => $customerSafeRef,
                'service' => 'data',
                'service_type' => 'data',
                'network' => $plan['network'],
                'recipient' => $phone,
                'phone' => $phone,
                'plan' => $planLabel,
                'amount' => $price,
                'status' => $orderStatus,
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => $orderStatus, 'normalized_status' => $normStatus], false);

            $this->logFootprint($user, 'data', $orderStatus === 'pending' ? 'DATA_ORDER_PENDING' : 'DATA_PURCHASED', $reference, $price, $orderStatus, $this->activeProviderId, null, [
                'network' => $plan['network'],
                'phone' => $phone,
                'plan' => $planLabel,
            ]);

            if ($orderStatus === 'successful') {
                $this->availability()->recordProviderSuccess('telecom_plan', (string)$plan['id'], $planLabel, $this->activeProviderId);
                $this->triggerReferralReward((string)$user['id'], 'data', 'data', 'TEL_' . $orderId, $price, $effectiveWholesale);
            }

            try {
                (new \HambakTech\Services\AvailabilityNotificationService($this->db))->notifyTelecomTransaction([
                    'user_id' => (string)$user['id'],
                    'order_id' => (string)$orderId,
                    'reference' => (string)$customerSafeRef,
                    'service_type' => 'data',
                    'service_name' => "{$plan['network']} {$planLabel}",
                    'recipient' => (string)$phone,
                    'amount' => (float)$price,
                    'outcome' => $orderStatus === 'pending' ? 'pending' : 'successful',
                ]);
            } catch (Throwable) {
            }

            $msg = $orderStatus === 'pending'
                ? "{$plan['size']} Data order for {$phone} is processing and will complete shortly."
                : "{$plan['size']} Data successfully delivered to {$phone}!";

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'reference' => $customerSafeRef,
                'network' => $plan['network'],
                'phone' => $phone,
                'amount' => $price,
                'status' => $orderStatus,
                'normalized_status' => $normStatus,
                'status_label' => StatusNormalizationService::getLabel($normStatus),
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'order' => $order,
            ], $msg);
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomPurchaseData', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            $this->availability()->recordProviderFailure('telecom_plan', (string)$plan['id'], $planLabel, $this->activeProviderId, $e->getMessage());
            if ($this->isAmbiguousUpstreamException($e)) {
                $this->holdOrderPendingForReconciliation($user, $orderId, $reference, 'data', $planLabel, $phone, (float)$price, $lockKey, $e, ['network' => $plan['network'], 'phone' => $phone]);
                return;
            }
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'data',
                    'amount' => (float)$price,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed data order {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );

            $this->logFootprint($user, 'data', 'DATA_PURCHASE_FAILED', $reference, $price, 'failed', $this->activeProviderId, $safeMetaErr, [
                'network' => $plan['network'],
                'phone' => $phone,
            ]);

            try {
                $customerSafeFailRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));
                (new \HambakTech\Services\AvailabilityNotificationService($this->db))->notifyTelecomTransaction([
                    'user_id' => (string)$user['id'],
                    'order_id' => (string)$orderId,
                    'reference' => (string)$customerSafeFailRef,
                    'service_type' => 'data',
                    'service_name' => "{$plan['network']} {$planLabel}",
                    'recipient' => (string)$phone,
                    'amount' => (float)$price,
                    'outcome' => 'failed',
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? '')),
                ]);
            } catch (Throwable) {
            }

            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    /**
     * 4. POST /api/telecom/airtime
     */
    public function topupAirtime(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'airtime', 'airtime');
        $network = strtoupper(trim((string)$request->input('network', '')));
        if ($network === 'ETISALAT') {
            $network = '9MOBILE';
        }
        $rawPhone = trim((string)$request->input('phone', ''));
        $amount = (float)$request->input('amount', 0);
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if ($network === '' || $rawPhone === '' || $amount < 50) {
            Response::error('Network, valid phone number, and minimum ₦50 airtime amount are required.', 422);
            return;
        }

        $phone = $this->normalizeNigerianPhone($rawPhone);
        if (!preg_match('/^0[789][01]\d{8}$/', $phone)) {
            Response::error('Enter a valid 11-digit Nigerian mobile number.', 422);
            return;
        }

        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'airtime', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'airtime', $existingOrder, 'Duplicate request prevented; returning existing airtime order.');
                return;
            }
        }

        $discountPercent = $this->getAirtimeDiscountPercent();
        $discountedPrice = round($amount * (1 - ($discountPercent / 100)), 2);
        $discountSaved = round($amount - $discountedPrice, 2);
        // Safe default 0.0% — NEVER assume an unverified provider discount (e.g. UlamaData charges 100%)
        $wholesaleDiscountPct = self::readAirtimeWholesaleDiscountPercent($this->db);
        $wholesaleCost = round($amount * (1 - ($wholesaleDiscountPct / 100)), 2);

        // Centralized pre-debit service availability check
        $this->availability()->enforceOrRespond([
            'service_domain' => 'airtime',
            'service_key' => 'airtime:' . $network,
            'category_key' => 'category:airtime',
            'provider_id' => $this->activeProviderId,
            'is_active' => true,
            'customer_price' => $discountedPrice,
        ], (string)$user['id']);

        // Central pre-debit financial loss prevention check
        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'airtime',
            'service_key' => 'airtime:' . $network,
            'service_name' => "{$network} VTU Airtime (₦{$amount})",
            'provider_id' => $this->activeProviderId,
            'fulfilment_mode' => 'external',
            'is_active' => true,
            'customer_price' => $discountedPrice,
            'provider_cost' => $wholesaleCost,
            'customer_discount_percent' => $discountPercent,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        // Enforce compulsory Transaction PIN before locking or debiting wallet
        $this->verifyTransactionPinOrFail($user, $request, 'telecom_airtime', 'airtime');

        // Pre-debit intelligent telecom readiness check (live balance + active status + blocks VTpass sandbox)
        $this->enforcePreDebitTelecomRoute('airtime', (float)$wholesaleCost, (float)$discountedPrice);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'airtime', $idempotencyKey !== '' ? $idempotencyKey : ($phone . '|' . round($discountedPrice, 2)));
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'airtime',
            $network,
            $phone,
            "₦{$amount} VTU Airtime",
            (float)$discountedPrice,
            (float)$wholesaleCost,
            'airtime',
            'UD_AIR',
            "₦{$amount} {$network} Airtime recharge to {$phone} ({$discountPercent}% discount)",
            ['network' => $network, 'phone' => $phone, 'face_value' => $amount, 'discount_percent' => $discountPercent],
            ['network' => $network, 'face_value' => $amount, 'discount_percent' => $discountPercent],
            $idempotencyKey,
            $lockKey,
            'An identical airtime recharge for this number was just submitted. Please check your Order History before retrying.',
            null,
            15
        );
        if (!$reserved) {
            return;
        }
        $this->safeguard()->recordExceptionUsage($sgEval, (string)$reserved['reference'], (string)$user['id']);
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];

        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatchRes = $this->adapter->topupAirtime($network, $phone, $amount, 'VTU', $reference);
            } else {
                $dispatchRes = $this->adapter->topupAirtime($network, $phone, $amount);
            }
            $orderStatus = ($dispatchRes['status'] ?? 'successful') === 'pending' ? 'pending' : 'successful';
            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatchRes, $wholesaleCost, $discountedPrice, null, 'initial_submit');
            $wholesaleCost = $extracted['cost_price'];
            $profit = $orderStatus === 'successful' ? $extracted['profit'] : 0.00;
            $normStatus = StatusNormalizationService::normalizeStatus('telecom', $orderStatus);
            $metaMerged = array_merge($extracted['sanitized_dispatch'], [
                'internal_reference' => $reference,
                'cost_breakdown' => $extracted['cost_breakdown'],
            ]);
            unset($metaMerged['raw'], $metaMerged['raw_response'], $metaMerged['provider_status']);

            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                $orderStatus,
                $normStatus,
                $profit,
                $metaMerged,
                (string)($dispatchRes['provider_reference'] ?? $reference),
                $wholesaleCost,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $reference,
                'service' => 'airtime',
                'service_type' => 'airtime',
                'network' => $network,
                'recipient' => $phone,
                'phone' => $phone,
                'plan' => "₦{$amount} VTU Airtime",
                'amount' => $discountedPrice,
                'status' => $orderStatus,
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => $orderStatus, 'normalized_status' => $normStatus], false);

            $this->logFootprint($user, 'airtime', $orderStatus === 'pending' ? 'AIRTIME_ORDER_PENDING' : 'AIRTIME_TOPUP', $reference, $discountedPrice, $orderStatus, $this->activeProviderId, null, [
                'network' => $network,
                'phone' => $phone,
                'amount' => $amount,
                'discount_percent' => $discountPercent,
            ]);

            if ($orderStatus === 'successful') {
                $this->availability()->recordProviderSuccess('airtime', 'airtime:' . $network, "{$network} VTU Airtime", $this->activeProviderId);
                $this->triggerReferralReward((string)$user['id'], 'airtime', 'airtime', 'TEL_' . $orderId, $discountedPrice, $wholesaleCost);
            }

            try {
                (new \HambakTech\Services\AvailabilityNotificationService($this->db))->notifyTelecomTransaction([
                    'user_id' => (string)$user['id'],
                    'order_id' => (string)$orderId,
                    'reference' => (string)$reference,
                    'service_type' => 'airtime',
                    'service_name' => "{$network} ₦{$amount} Airtime",
                    'recipient' => (string)$phone,
                    'amount' => (float)$discountedPrice,
                    'outcome' => $orderStatus === 'pending' ? 'pending' : 'successful',
                ]);
            } catch (Throwable) {
            }

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'reference' => $reference,
                'amount_charged' => $discountedPrice,
                'status' => $orderStatus,
                'normalized_status' => $normStatus,
                'status_label' => StatusNormalizationService::getLabel($normStatus),
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'discountSaved' => $discountSaved,
                'airtime_discount_percent' => $discountPercent,
                'order' => $order,
            ], $orderStatus === 'pending' ? "₦{$amount} Airtime order for {$phone} is processing." : "₦{$amount} Airtime successfully credited to {$phone}!");
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomTopupAirtime', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            $this->availability()->recordProviderFailure('airtime', 'airtime:' . $network, "{$network} VTU Airtime", $this->activeProviderId, $e->getMessage());
            if ($this->isAmbiguousUpstreamException($e)) {
                $this->holdOrderPendingForReconciliation($user, $orderId, $reference, 'airtime', "{$network} ₦{$amount} Airtime", $phone, (float)$discountedPrice, $lockKey, $e, ['network' => $network, 'phone' => $phone]);
                return;
            }
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'airtime',
                    'amount' => (float)$discountedPrice,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed airtime {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );

            $this->logFootprint($user, 'airtime', 'AIRTIME_TOPUP_FAILED', $reference, $discountedPrice, 'failed', $this->activeProviderId, $safeMetaErr, [
                'network' => $network,
                'phone' => $phone,
            ]);

            try {
                $customerSafeFailRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));
                (new \HambakTech\Services\AvailabilityNotificationService($this->db))->notifyTelecomTransaction([
                    'user_id' => (string)$user['id'],
                    'order_id' => (string)$orderId,
                    'reference' => (string)$customerSafeFailRef,
                    'service_type' => 'airtime',
                    'service_name' => "{$network} ₦{$amount} Airtime",
                    'recipient' => (string)$phone,
                    'amount' => (float)$discountedPrice,
                    'outcome' => 'failed',
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? '')),
                ]);
            } catch (Throwable) {
            }

            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    private function triggerReferralReward(string $userId, string $category, string $serviceKey, string $sourceRef, float $gross, float $wholesale): void
    {
        try {
            (new ReferralEngineService($this->db))->recordQualifyingTransaction([
                'user_id' => $userId,
                'service_category' => $category,
                'service_key' => $serviceKey,
                'source_reference' => $sourceRef,
                'gross_amount' => $gross,
                'wholesale_cost' => $wholesale,
                'gateway_fee' => 0.0,
            ]);
        } catch (Throwable) {
        }
    }

    private function mapTelecomReferralCategory(string $serviceType): string
    {
        return match ($serviceType) {
            'data' => 'data',
            'airtime' => 'airtime',
            'airtime_pin' => 'airtime_pin',
            'data_pin' => 'data_pin',
            'cable' => 'cable',
            'electricity' => 'electricity',
            'exam' => 'exam_pin',
            'bulksms' => 'bulksms',
            default => $serviceType,
        };
    }

    private function verifyTransactionPinOrFail(array $user, Request $request, string $categoryKey = 'telecom_pins', ?string $serviceKey = null): bool
    {
        $pinService = new PinSecurityService($this->db);
        $pinService->requireValidPin($user, $request->getBody(), $categoryKey, $serviceKey);
        return true;
    }

    private function fetchOrderVouchers(string $orderId): array
    {
        try {
            $rows = $this->db->fetchAll(
                'SELECT voucher_index, pin_code, serial_number, denomination_label, face_value, network, load_code, check_balance_code, card_name, created_at
                 FROM telecom_vouchers
                 WHERE order_id = :oid
                 ORDER BY voucher_index ASC',
                ['oid' => $orderId]
            );
            $out = [];
            foreach ($rows as $r) {
                $out[] = [
                    'index' => (int)$r['voucher_index'],
                    'pin' => (string)$r['pin_code'],
                    'serial' => (string)$r['serial_number'],
                    'denomination_label' => (string)$r['denomination_label'],
                    'value' => $r['face_value'] !== null ? (float)$r['face_value'] : 0.0,
                    'network' => (string)$r['network'],
                    'load_code' => (string)($r['load_code'] ?? ''),
                    'check_balance' => (string)($r['check_balance_code'] ?? ''),
                    'card_name' => (string)($r['card_name'] ?? ''),
                    'created_at' => $r['created_at'],
                ];
            }
            return $out;
        } catch (Throwable) {
            return [];
        }
    }

    private function saveVerifiedVouchers(
        string $orderId,
        string $userId,
        string $serviceType,
        string $network,
        string $denomLabel,
        ?float $faceValue,
        array $vouchers,
        string $providerRef
    ): array {
        if (empty($vouchers)) {
            throw new RuntimeException('No verified vouchers supplied for persistence.');
        }

        // Verify none of these PIN+serial pairs already exist for a different order
        foreach ($vouchers as $v) {
            $dup = $this->db->fetchOne(
                'SELECT order_id FROM telecom_vouchers
                 WHERE service_type = :st AND network = :net AND pin_code = :pin AND serial_number = :ser
                 LIMIT 1',
                [
                    'st' => $serviceType,
                    'net' => strtoupper($network),
                    'pin' => (string)$v['pin'],
                    'ser' => (string)$v['serial'],
                ]
            );
            if ($dup && (string)$dup['order_id'] !== $orderId) {
                throw new RuntimeException('Provider returned a duplicate voucher PIN/serial already assigned to another order.');
            }
        }

        foreach ($vouchers as $idx => $v) {
            $vIndex = (int)($v['index'] ?? ($idx + 1));
            $this->db->execute(
                'INSERT INTO telecom_vouchers
                 (id, order_id, user_id, service_type, network, denomination_label, face_value, pin_code, serial_number, load_code, check_balance_code, card_name, voucher_index, provider_ref, created_at)
                 VALUES
                 (:id, :oid, :uid, :st, :net, :dlabel, :fval, :pin, :ser, :lcode, :cbal, :cname, :vidx, :pref, NOW())
                 ON DUPLICATE KEY UPDATE
                   pin_code = VALUES(pin_code),
                   serial_number = VALUES(serial_number),
                   load_code = VALUES(load_code),
                   check_balance_code = VALUES(check_balance_code),
                   card_name = VALUES(card_name)',
                [
                    'id' => Security::generateUuid(),
                    'oid' => $orderId,
                    'uid' => $userId,
                    'st' => $serviceType,
                    'net' => strtoupper($network),
                    'dlabel' => $denomLabel,
                    'fval' => $faceValue,
                    'pin' => (string)$v['pin'],
                    'ser' => (string)$v['serial'],
                    'lcode' => (string)($v['load_code'] ?? ''),
                    'cbal' => (string)($v['check_balance'] ?? ''),
                    'cname' => (string)($v['card_name'] ?? ''),
                    'vidx' => $vIndex,
                    'pref' => $providerRef,
                ]
            );
        }

        return $this->fetchOrderVouchers($orderId);
    }

    /**
     * 5. POST /api/telecom/airtime-pin and /api/telecom/purchase-airtime-pin
     */
    public function vendAirtimePin(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'airtime_pin', 'airtime_pin');
        if (!$this->verifyTransactionPinOrFail($user, $request, 'telecom_pins', 'airtime_pin')) {
            return;
        }

        $denominationId = trim((string)($request->input('denominationId') ?? $request->input('denomination_id') ?? $request->input('id') ?? ''));
        $network = strtoupper(trim((string)$request->input('network', '')));
        if ($network === 'ETISALAT') {
            $network = '9MOBILE';
        }
        $denominationValue = (float)($request->input('denomination') ?? $request->input('value') ?? 0);
        $quantity = (int)$request->input('quantity', 1);
        $rawCardName = trim((string)($request->input('card_name') ?? $request->input('businessName') ?? $request->input('business_name') ?? 'HambakTech'));
        $cardName = $rawCardName !== '' ? mb_substr($rawCardName, 0, 50) : 'HambakTech';
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if ($quantity < 1) {
            Response::error('Quantity must be at least 1 card.', 422);
            return;
        }

        // Idempotency deduplication before any stock check or wallet debit
        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'airtime_pin', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'airtime_pin', $existingOrder, 'Duplicate request prevented; returning existing Airtime PIN order.', $cardName);
                return;
            }
        }

        // Lookup active Airtime PIN denomination in DB
        $denom = null;
        if ($denominationId !== '') {
            $denom = $this->db->fetchOne(
                'SELECT * FROM airtime_pin_denominations WHERE id = :id AND is_active = 1 LIMIT 1',
                ['id' => $denominationId]
            );
        } elseif ($network !== '' && $denominationValue > 0) {
            $denom = $this->db->fetchOne(
                'SELECT * FROM airtime_pin_denominations WHERE network = :net AND ABS(value - :val) < 0.01 AND is_active = 1 AND id LIKE "apin_ud_%" LIMIT 1',
                ['net' => $network, 'val' => $denominationValue]
            );
            if (!$denom) {
                $denom = $this->db->fetchOne(
                    'SELECT * FROM airtime_pin_denominations WHERE network = :net AND ABS(value - :val) < 0.01 AND is_active = 1 LIMIT 1',
                    ['net' => $network, 'val' => $denominationValue]
                );
            }
        }

        if (!$denom) {
            Response::error('Selected Airtime PIN denomination is currently unavailable or disabled.', 404);
            return;
        }

        $denomNet = strtoupper((string)$denom['network']);
        if ($network !== '' && $network !== $denomNet) {
            Response::error("Selected denomination belongs to {$denomNet}, not {$network}.", 422);
            return;
        }
        $network = $denomNet;
        $faceValue = (float)$denom['value'];
        $providerPlanId = (int)($denom['provider_plan_id'] ?? 0);
        $maxQuantity = max(1, (int)($denom['max_quantity'] ?? 50));
        $availStock = max(0, (int)($denom['available_stock'] ?? 0));

        if ($quantity > $maxQuantity) {
            Response::error("Maximum allowed quantity per Airtime PIN order is {$maxQuantity} card(s).", 422);
            return;
        }

        if ($availStock <= 0) {
            Response::error("{$network} ₦" . number_format($faceValue) . " Airtime PINs are currently out of stock (0 available).", 409);
            return;
        }
        if ($quantity > $availStock) {
            Response::error("Only {$availStock} {$network} ₦" . number_format($faceValue) . " PIN(s) available in stock.", 422);
            return;
        }

        // Re-verify live provider stock right before wallet debit
        if ($this->adapter instanceof UlamaDataAdapter && $providerPlanId > 0) {
            try {
                $liveItems = $this->adapter->fetchAirtimePinCatalogue();
                foreach ($liveItems as $li) {
                    if ((int)$li['provider_plan_id'] === $providerPlanId) {
                        $availStock = max(0, (int)$li['available_stock']);
                        $this->db->execute(
                            'UPDATE airtime_pin_denominations SET available_stock = :avail, wholesale_cost = :wcost, api_discount = :adisc, updated_at = NOW() WHERE id = :id',
                            [
                                'avail' => $availStock,
                                'wcost' => $li['wholesale_cost'],
                                'adisc' => $li['api_discount'],
                                'id' => $denom['id'],
                            ]
                        );
                        $denom['wholesale_cost'] = $li['wholesale_cost'];
                        break;
                    }
                }
            } catch (Throwable) {
                // Use cached stock when live check temporarily fails; actual vend enforces upstream response
            }
        }

        if ($availStock <= 0) {
            Response::error("{$network} ₦" . number_format($faceValue) . " Airtime PINs are currently out of stock (0 available from carrier).", 409);
            return;
        }
        if ($quantity > $availStock) {
            Response::error("Requested quantity ({$quantity}) exceeds live available stock ({$availStock}).", 422);
            return;
        }

        // Server-side selling price (never charge wholesale cost!)
        $unitPrice = round((float)$denom['price'], 2);
        $wholesaleUnit = round((float)$denom['wholesale_cost'], 2);
        if ($unitPrice <= 0) {
            Response::error('Airtime PIN selling price is not configured. Contact support.', 422);
            return;
        }

        $totalPrice = round($unitPrice * $quantity, 2);
        $totalCost = round($wholesaleUnit * $quantity, 2);
        $profit = round($totalPrice - $totalCost, 2);
        $planLabel = "{$quantity}x {$network} ₦" . number_format($faceValue) . " Airtime PINs";

        $this->availability()->enforceOrRespond([
            'service_domain' => 'airtime_pin',
            'service_key' => (string)$denom['id'],
            'category_key' => 'category:airtime_pin',
            'provider_id' => $this->activeProviderId,
            'is_active' => (bool)($denom['is_active'] ?? false),
            'config_valid' => ((int)($denom['available_stock'] ?? 0)) >= $quantity,
            'config_reason' => 'Insufficient Airtime PIN stock.',
            'customer_price' => $totalPrice,
        ], (string)$user['id']);

        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'airtime_pin',
            'service_key' => (string)$denom['id'],
            'service_name' => $planLabel,
            'provider_id' => $this->activeProviderId,
            'fulfilment_mode' => 'external',
            'customer_price' => $totalPrice,
            'provider_cost' => $totalCost,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $this->enforcePreDebitTelecomRoute('airtime_pin', (float)$totalCost, (float)$totalPrice);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'airtime_pin', $idempotencyKey !== '' ? $idempotencyKey : ($denom['id'] . '|' . $quantity));
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'airtime_pin',
            $network,
            $cardName,
            $planLabel,
            (float)$totalPrice,
            (float)$totalCost,
            'airtime',
            'HT_APIN',
            "{$planLabel} ({$cardName})",
            ['denomination_id' => $denom['id'], 'quantity' => $quantity, 'card_name' => $cardName],
            [
                'denomination_id' => $denom['id'],
                'face_value' => $faceValue,
                'quantity' => $quantity,
                'card_name' => $cardName,
            ],
            $idempotencyKey,
            $lockKey,
            'An identical Airtime PIN order was just submitted. Please check your Order History before retrying.',
            $planLabel,
            12,
            $cardName
        );
        if (!$reserved) {
            return;
        }
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];
        $customerSafeRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));

        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatch = $this->adapter->vendAirtimePin($network, $faceValue, $quantity, $cardName, $providerPlanId > 0 ? $providerPlanId : null, $reference);
            } else {
                $dispatch = $this->adapter->vendAirtimePin($network, $faceValue, $quantity, $cardName);
            }

            $dispatchStatus = strtolower((string)($dispatch['status'] ?? 'pending'));
            $incomplete = !empty($dispatch['incomplete_vouchers']);
            $providerRef = (string)($dispatch['provider_reference'] ?? $reference);
            $rawVouchers = is_array($dispatch['vouchers'] ?? null) ? $dispatch['vouchers'] : ($dispatch['cards'] ?? []);

            if ($dispatchStatus === 'pending' || $incomplete) {
                $integrityErr = (string)($dispatch['integrity_error'] ?? 'Provider order is pending voucher delivery.');
                $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $totalCost, $totalPrice, null, 'initial_submit');
                $this->updateTelecomOrderOutcome(
                    $this->db,
                    $orderId,
                    'pending',
                    StatusNormalizationService::STATUS_PENDING,
                    0.00,
                    [
                        'internal_reference' => $reference,
                        'denomination_id' => $denom['id'],
                        'face_value' => $faceValue,
                        'quantity' => $quantity,
                        'card_name' => $cardName,
                        'incomplete_vouchers' => $incomplete,
                        'integrity_error' => $integrityErr,
                        'cost_breakdown' => $extracted['cost_breakdown'],
                    ],
                    $providerRef,
                    $extracted['cost_price'],
                    $extracted['provider_status'],
                    $extracted['provider_response'],
                    $extracted['cost_breakdown']
                );

                $this->logFootprint($user, 'airtime_pin', 'AIRTIME_PIN_PENDING', $reference, $totalPrice, 'pending', $this->activeProviderId, $incomplete ? $integrityErr : null, [
                    'network' => $network,
                    'quantity' => $quantity,
                    'denomination' => $faceValue,
                ]);

                $this->sendTelecomOrderNotification(
                    (string)$user['id'],
                    (string)$orderId,
                    (string)$customerSafeRef,
                    'airtime_pin',
                    "{$network} ₦" . number_format($faceValue) . ' Airtime PIN',
                    (string)$cardName,
                    (float)$totalPrice,
                    'pending',
                    false,
                    '',
                    ['Quantity' => "{$quantity} Card(s)"]
                );

                $order = StatusNormalizationService::attachStatusFields([
                    'id' => $orderId,
                    'reference' => $customerSafeRef,
                    'provider_ref' => $customerSafeRef,
                    'service' => 'airtime_pin',
                    'service_type' => 'airtime_pin',
                    'network' => $network,
                    'recipient' => $cardName,
                    'phone' => $cardName,
                    'plan' => $planLabel,
                    'amount' => $totalPrice,
                    'status' => 'pending',
                    'voucher_count' => 0,
                    'created_at' => date('Y-m-d H:i:s'),
                ], 'telecom', ['status' => 'pending', 'normalized_status' => StatusNormalizationService::STATUS_PENDING], false);

                $this->releaseOrderLock($lockKey);
                Response::success([
                    'order_id' => $orderId,
                    'reference' => $customerSafeRef,
                    'status' => 'pending',
                    'normalized_status' => StatusNormalizationService::STATUS_PENDING,
                    'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_PENDING),
                    'incomplete_vouchers' => $incomplete,
                    'vouchers' => [],
                    'pins' => [],
                    'quantity' => $quantity,
                    'unit_price' => $unitPrice,
                    'total_amount' => $totalPrice,
                    'balance_after' => $debitResult['balance_after'],
                    'newBalance' => $debitResult['balance_after'],
                    'order' => $order,
                ], $incomplete
                    ? 'Provider returned incomplete voucher data. Order marked Pending for verification — please click Verify/Requery in Orders.'
                    : 'Airtime PIN order is currently processing. Click Verify in Orders to retrieve vouchers once settled.');
                return;
            }

            // Persist verified vouchers first, then finalize order
            $savedVouchers = $this->saveVerifiedVouchers(
                $orderId,
                (string)$user['id'],
                'airtime_pin',
                $network,
                "₦" . number_format($faceValue) . " Airtime PIN",
                $faceValue,
                $rawVouchers,
                $providerRef
            );

            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $totalCost, $totalPrice, null, 'initial_submit');
            $effectiveTotalCost = $extracted['cost_price'];
            $effectiveProfit = $extracted['profit'];
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'successful',
                StatusNormalizationService::STATUS_COMPLETED,
                $effectiveProfit,
                [
                    'internal_reference' => $reference,
                    'denomination_id' => $denom['id'],
                    'face_value' => $faceValue,
                    'quantity' => $quantity,
                    'card_name' => $cardName,
                    'load_pin' => $dispatch['load_pin'] ?? '',
                    'check_balance' => $dispatch['check_balance'] ?? '',
                    'cost_breakdown' => $extracted['cost_breakdown'],
                ],
                $providerRef,
                $effectiveTotalCost,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            // Decrement cached stock cleanly
            try {
                $this->db->execute(
                    'UPDATE airtime_pin_denominations SET available_stock = GREATEST(0, available_stock - :qty), updated_at = NOW() WHERE id = :id',
                    ['qty' => $quantity, 'id' => $denom['id']]
                );
            } catch (Throwable) {
            }

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $customerSafeRef,
                'provider_ref' => $customerSafeRef,
                'service' => 'airtime_pin',
                'service_type' => 'airtime_pin',
                'network' => $network,
                'recipient' => $cardName,
                'phone' => $cardName,
                'plan' => $planLabel,
                'amount' => $totalPrice,
                'status' => 'successful',
                'voucher_count' => count($savedVouchers),
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => 'successful', 'normalized_status' => StatusNormalizationService::STATUS_COMPLETED], false);

            $this->logFootprint($user, 'airtime_pin', 'AIRTIME_PIN_VENDED', $reference, $totalPrice, 'successful', $this->activeProviderId, null, [
                'network' => $network,
                'quantity' => $quantity,
                'denomination' => $faceValue,
            ]);

            $this->triggerReferralReward((string)$user['id'], 'airtime_pin', 'airtime_pin', 'TEL_' . $orderId, $totalPrice, $effectiveTotalCost);

            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$customerSafeRef,
                'airtime_pin',
                "{$network} ₦" . number_format($faceValue) . ' Airtime PIN',
                (string)$cardName,
                (float)$totalPrice,
                'successful',
                false,
                '',
                ['Quantity' => count($savedVouchers) . ' Card(s)']
            );

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'reference' => $customerSafeRef,
                'status' => 'successful',
                'normalized_status' => StatusNormalizationService::STATUS_COMPLETED,
                'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_COMPLETED),
                'vouchers' => $savedVouchers,
                'pins' => $savedVouchers,
                'quantity' => count($savedVouchers),
                'unit_price' => $unitPrice,
                'total_amount' => $totalPrice,
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'order' => $order,
            ], count($savedVouchers) . " {$network} ₦" . number_format($faceValue) . " Recharge PIN(s) generated successfully!");
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomVendAirtimePin', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'airtime_pin',
                    'amount' => (float)$totalPrice,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed Airtime PIN order {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );
            $this->logFootprint($user, 'airtime_pin', 'AIRTIME_PIN_FAILED', $reference, $totalPrice, 'failed', $this->activeProviderId, $safeMetaErr);
            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$customerSafeRef,
                'airtime_pin',
                "{$network} ₦" . number_format($faceValue) . ' Airtime PIN',
                (string)$cardName,
                (float)$totalPrice,
                'failed',
                !empty($refundCheck['confirmed']),
                (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? ''))
            );
            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    /**
     * 6. POST /api/telecom/data-pin and /api/telecom/purchase-data-pin
     */
    public function vendDataPin(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'data_pin', 'data_pin');
        if (!$this->verifyTransactionPinOrFail($user, $request, 'telecom_pins', 'data_pin')) {
            return;
        }

        $network = strtoupper(trim((string)$request->input('network', '')));
        if ($network === 'ETISALAT') {
            $network = '9MOBILE';
        }
        $planId = trim((string)($request->input('planId') ?? $request->input('plan_id') ?? $request->input('id') ?? ''));
        $quantity = (int)$request->input('quantity', 1);
        $rawCardName = trim((string)($request->input('card_name') ?? $request->input('businessName') ?? $request->input('business_name') ?? 'HambakTech'));
        $cardName = $rawCardName !== '' ? mb_substr($rawCardName, 0, 50) : 'HambakTech';
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if ($quantity < 1) {
            Response::error('Quantity must be at least 1 card.', 422);
            return;
        }

        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'data_pin', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'data_pin', $existingOrder, 'Duplicate request prevented; returning existing Data PIN order.', $cardName);
                return;
            }
        }

        // Strict isolation: ONLY allow confirmed data_pin_denominations rows with confirmed provider_plan_id (never /api/data_plans fallback)
        if ($planId === '') {
            Response::error('Data PIN service is currently disabled pending confirmed Ulamadata Data PIN plan IDs and pricing.', 403);
            return;
        }

        $plan = $this->db->fetchOne(
            'SELECT * FROM data_pin_denominations WHERE id = :id AND is_active = 1 AND provider_plan_id IS NOT NULL AND provider_plan_id > 0 LIMIT 1',
            ['id' => $planId]
        );
        if (!$plan) {
            Response::error('Selected Data PIN plan is unavailable or disabled until confirmed Ulamadata Data PIN catalogue IDs are supplied.', 404);
            return;
        }

        $planNet = strtoupper((string)$plan['network']);
        if ($network !== '' && $network !== $planNet) {
            Response::error("Selected Data PIN plan belongs to {$planNet}, not {$network}.", 422);
            return;
        }
        $network = $planNet;

        $maxQuantity = max(1, (int)($plan['max_quantity'] ?? 50));
        $availStock = max(0, (int)($plan['available_stock'] ?? 0));
        if ($quantity > $maxQuantity) {
            Response::error("Maximum allowed quantity per Data PIN order is {$maxQuantity} card(s).", 422);
            return;
        }
        if ($availStock <= 0) {
            Response::error("{$plan['name']} Data PINs are currently out of stock (0 available).", 409);
            return;
        }
        if ($quantity > $availStock) {
            Response::error("Requested quantity ({$quantity}) exceeds available stock ({$availStock}).", 422);
            return;
        }

        $unitPrice = round((float)$plan['price'], 2);
        $wholesaleUnit = round((float)$plan['wholesale_cost'], 2);
        if ($unitPrice <= 0) {
            Response::error('Data PIN selling price is not configured. Contact support.', 422);
            return;
        }

        $totalPrice = round($unitPrice * $quantity, 2);
        $totalCost = round($wholesaleUnit * $quantity, 2);
        $profit = round($totalPrice - $totalCost, 2);
        $planLabel = "{$quantity}x {$network} {$plan['size']} Data PINs";

        $this->availability()->enforceOrRespond([
            'service_domain' => 'data_pin',
            'service_key' => (string)$plan['id'],
            'category_key' => 'category:data_pin',
            'provider_id' => $this->activeProviderId,
            'is_active' => (bool)($plan['is_active'] ?? false),
            'config_valid' => ((int)($plan['available_stock'] ?? 0)) >= $quantity,
            'config_reason' => 'Data PIN denomination is out of stock or unsupported.',
            'customer_price' => $totalPrice,
        ], (string)$user['id']);

        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'data_pin',
            'service_key' => (string)$plan['id'],
            'service_name' => $planLabel,
            'provider_id' => $this->activeProviderId,
            'fulfilment_mode' => 'external',
            'customer_price' => $totalPrice,
            'provider_cost' => $totalCost,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $this->enforcePreDebitTelecomRoute('data_pin', (float)$totalCost, (float)$totalPrice);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'data_pin', $idempotencyKey !== '' ? $idempotencyKey : ($plan['id'] . '|' . $quantity));
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'data_pin',
            $network,
            $cardName,
            $planLabel,
            (float)$totalPrice,
            (float)$totalCost,
            'data_purchase',
            'HT_DPIN',
            "{$planLabel} ({$cardName})",
            ['data_pin_id' => $plan['id'], 'quantity' => $quantity, 'card_name' => $cardName],
            [
                'data_pin_id' => $plan['id'],
                'size' => $plan['size'],
                'quantity' => $quantity,
                'card_name' => $cardName,
            ],
            $idempotencyKey,
            $lockKey,
            'An identical Data PIN order was just submitted. Please check your Order History before retrying.',
            $planLabel,
            12,
            $cardName
        );
        if (!$reserved) {
            return;
        }
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];
        $customerSafeRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));

        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatch = $this->adapter->vendDataPin($network, (int)$plan['provider_plan_id'], $quantity, $cardName, $reference);
            } else {
                $dispatch = $this->adapter->vendDataPin($network, (int)$plan['provider_plan_id'], $quantity, $cardName);
            }

            $dispatchStatus = strtolower((string)($dispatch['status'] ?? 'pending'));
            $incomplete = !empty($dispatch['incomplete_vouchers']);
            $providerRef = (string)($dispatch['provider_reference'] ?? $reference);
            $rawVouchers = is_array($dispatch['vouchers'] ?? null) ? $dispatch['vouchers'] : ($dispatch['cards'] ?? []);

            if ($dispatchStatus === 'pending' || $incomplete) {
                $integrityErr = (string)($dispatch['integrity_error'] ?? 'Provider Data PIN order is pending delivery.');
                $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $totalCost, $totalPrice, null, 'initial_submit');
                $this->updateTelecomOrderOutcome(
                    $this->db,
                    $orderId,
                    'pending',
                    StatusNormalizationService::STATUS_PENDING,
                    0.00,
                    [
                        'internal_reference' => $reference,
                        'data_pin_id' => $plan['id'],
                        'size' => $plan['size'],
                        'quantity' => $quantity,
                        'card_name' => $cardName,
                        'incomplete_vouchers' => $incomplete,
                        'integrity_error' => $integrityErr,
                        'cost_breakdown' => $extracted['cost_breakdown'],
                    ],
                    $providerRef,
                    $extracted['cost_price'],
                    $extracted['provider_status'],
                    $extracted['provider_response'],
                    $extracted['cost_breakdown']
                );

                $this->logFootprint($user, 'data_pin', 'DATA_PIN_PENDING', $reference, $totalPrice, 'pending', $this->activeProviderId, $incomplete ? $integrityErr : null);

                $this->sendTelecomOrderNotification(
                    (string)$user['id'],
                    (string)$orderId,
                    (string)$customerSafeRef,
                    'data_pin',
                    "{$network} {$plan['size']} Data PIN",
                    (string)$cardName,
                    (float)$totalPrice,
                    'pending',
                    false,
                    '',
                    ['Quantity' => "{$quantity} Card(s)"]
                );

                $this->releaseOrderLock($lockKey);
                $pendingOrder = StatusNormalizationService::attachStatusFields([
                    'id' => $orderId,
                    'reference' => $customerSafeRef,
                    'provider_ref' => $customerSafeRef,
                    'service' => 'data_pin',
                    'service_type' => 'data_pin',
                    'network' => $network,
                    'recipient' => $cardName,
                    'phone' => $cardName,
                    'plan' => $planLabel,
                    'amount' => $totalPrice,
                    'status' => 'pending',
                    'voucher_count' => 0,
                    'created_at' => date('Y-m-d H:i:s'),
                ], 'telecom', ['status' => 'pending', 'normalized_status' => StatusNormalizationService::STATUS_PENDING], false);
                Response::success([
                    'order_id' => $orderId,
                    'reference' => $customerSafeRef,
                    'status' => 'pending',
                    'normalized_status' => StatusNormalizationService::STATUS_PENDING,
                    'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_PENDING),
                    'incomplete_vouchers' => $incomplete,
                    'vouchers' => [],
                    'pins' => [],
                    'quantity' => $quantity,
                    'balance_after' => $debitResult['balance_after'],
                    'newBalance' => $debitResult['balance_after'],
                    'order' => $pendingOrder,
                ], $incomplete
                    ? 'Provider returned incomplete Data PIN vouchers. Order marked Pending for verification.'
                    : 'Data PIN order is processing. Check Orders & Receipts to verify completion.');
                return;
            }

            $savedVouchers = $this->saveVerifiedVouchers(
                $orderId,
                (string)$user['id'],
                'data_pin',
                $network,
                (string)$plan['size'] . ' Data PIN',
                null,
                $rawVouchers,
                $providerRef
            );

            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $totalCost, $totalPrice, null, 'initial_submit');
            $effectiveTotalCost = $extracted['cost_price'];
            $effectiveProfit = $extracted['profit'];
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'successful',
                StatusNormalizationService::STATUS_COMPLETED,
                $effectiveProfit,
                [
                    'internal_reference' => $reference,
                    'data_pin_id' => $plan['id'],
                    'size' => $plan['size'],
                    'quantity' => $quantity,
                    'card_name' => $cardName,
                    'cost_breakdown' => $extracted['cost_breakdown'],
                ],
                $providerRef,
                $effectiveTotalCost,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            try {
                $this->db->execute(
                    'UPDATE data_pin_denominations SET available_stock = GREATEST(0, available_stock - :qty), updated_at = NOW() WHERE id = :id',
                    ['qty' => $quantity, 'id' => $plan['id']]
                );
            } catch (Throwable) {
            }

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $customerSafeRef,
                'provider_ref' => $customerSafeRef,
                'service' => 'data_pin',
                'service_type' => 'data_pin',
                'network' => $network,
                'recipient' => $cardName,
                'phone' => $cardName,
                'plan' => $planLabel,
                'amount' => $totalPrice,
                'status' => 'successful',
                'voucher_count' => count($savedVouchers),
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => 'successful', 'normalized_status' => StatusNormalizationService::STATUS_COMPLETED], false);

            $this->logFootprint($user, 'data_pin', 'DATA_PIN_VENDED', $reference, $totalPrice, 'successful', $this->activeProviderId);
            $this->triggerReferralReward((string)$user['id'], 'data_pin', 'data_pin', 'TEL_' . $orderId, $totalPrice, $effectiveTotalCost);

            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$customerSafeRef,
                'data_pin',
                "{$network} {$plan['size']} Data PIN",
                (string)$cardName,
                (float)$totalPrice,
                'successful',
                false,
                '',
                ['Quantity' => count($savedVouchers) . ' Card(s)']
            );

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'reference' => $customerSafeRef,
                'status' => 'successful',
                'normalized_status' => StatusNormalizationService::STATUS_COMPLETED,
                'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_COMPLETED),
                'vouchers' => $savedVouchers,
                'pins' => $savedVouchers,
                'quantity' => count($savedVouchers),
                'unit_price' => $unitPrice,
                'total_amount' => $totalPrice,
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'order' => $order,
            ], count($savedVouchers) . " Data PIN(s) generated successfully!");
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomVendDataPin', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'data_pin',
                    'amount' => (float)$totalPrice,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed Data PIN order {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );
            $this->logFootprint($user, 'data_pin', 'DATA_PIN_FAILED', $reference, $totalPrice, 'failed', $this->activeProviderId, $safeMetaErr);
            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$customerSafeRef,
                'data_pin',
                "{$network} {$plan['size']} Data PIN",
                (string)$cardName,
                (float)$totalPrice,
                'failed',
                !empty($refundCheck['confirmed']),
                (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? ''))
            );
            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    /**
     * 7. POST /api/telecom/airtime-swap
     */
    public function processAirtimeSwap(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'airtime_swap', 'airtime_swap');
        if (!self::readAirtimeSwapEnabled($this->db)) {
            Response::error('Airtime to Cash service is currently disabled by administrator.', 403);
            return;
        }

        $network = strtoupper(trim((string)$request->input('network', '')));
        if ($network === 'ETISALAT') {
            $network = '9MOBILE';
        }
        $phone = trim((string)$request->input('phone', ''));
        $amount = (float)$request->input('amount', 0);
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if ($network === '' || $phone === '' || $amount < 500) {
            Response::error('Network, phone number and minimum ₦500 amount required.', 422);
            return;
        }

        $idempNorm = $idempotencyKey !== '' ? mb_substr($idempotencyKey, 0, 95) : '';
        if ($idempNorm !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'airtime_swap', $idempNorm);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'airtime_swap', $existingOrder, 'Duplicate request prevented; returning existing airtime swap request.');
                return;
            }
        }

        $this->availability()->enforceOrRespond([
            'service_domain' => 'telecom_category',
            'service_key' => 'category:airtime_swap',
            'provider_id' => 'hambak_manual',
        ], (string)$user['id']);

        $this->verifyTransactionPinOrFail($user, $request, 'telecom_swap', 'airtime_swap');

        $swapConfig = null;
        try {
            $swapConfig = $this->db->fetchOne('SELECT * FROM airtime_swap_configs WHERE network = :net LIMIT 1', ['net' => $network]);
        } catch (Throwable) {
        }
        if (!$swapConfig) {
            Response::error("Airtime swap is not configured for {$network}.", 404);
            return;
        }
        if (empty($swapConfig['is_active'])) {
            Response::error("Airtime swap for {$network} is currently inactive.", 403);
            return;
        }
        $configuredMerchantPhone = trim((string)($swapConfig['merchant_phone'] ?? ''));
        if (($configuredMerchantPhone === '' || str_contains($configuredMerchantPhone, '*')) && $this->activeProviderId !== 'vtpass') {
            Response::error("Airtime swap merchant line is not configured for {$network}. Please contact support.", 503);
            return;
        }

        $conversionRate = is_numeric($swapConfig['conversion_rate_percent'] ?? null)
            ? (float)$swapConfig['conversion_rate_percent']
            : 80.0;
        $wholesaleRate = $this->readSettingFloat('airtime_swap_wholesale_rate_percent', min(100.0, $conversionRate + 5.0), 0.0, 100.0);
        $customerPayout = round($amount * ($conversionRate / 100), 2);
        $wholesaleValue = round($amount * ($wholesaleRate / 100), 2);
        $expectedProfit = round(max(0.0, $wholesaleValue - $customerPayout), 2);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'airtime_swap', $idempNorm !== '' ? $idempNorm : ($phone . '|' . round($amount, 2)));
        if ($idempNorm !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'airtime_swap', $idempNorm);
            if ($existingOrder) {
                $this->releaseOrderLock($lockKey);
                $this->handleExistingIdempotentOrder((string)$user['id'], 'airtime_swap', $existingOrder, 'Duplicate request prevented; returning existing airtime swap request.');
                return;
            }
        }
        if ($this->hasRecentDuplicateOrder((string)$user['id'], 'airtime_swap', $phone, $amount, null, 15)) {
            $this->releaseOrderLock($lockKey);
            Response::error('An identical airtime swap request was just submitted. Please check your Order History.', 409);
            return;
        }

        try {
            $merchantPhone = trim((string)($swapConfig['merchant_phone'] ?? ''));
            $ussdTemplate = trim((string)($swapConfig['ussd_code'] ?? ''));
            $bankName = trim((string)($request->input('bankName') ?? $request->input('bank_name', 'Wallet Direct Credit')));
            $accountNumber = trim((string)($request->input('accountNumber') ?? $request->input('account_number', '')));
            $accountName = trim((string)($request->input('accountName') ?? $request->input('account_name', '')));
            if ($merchantPhone === '' && $this->activeProviderId === 'vtpass') {
                $dispatch = $this->adapter->processAirtimeSwap($network, $phone, $amount);
            } else {
                $ussdFormatted = $ussdTemplate !== ''
                    ? str_replace(['AMOUNT', '{AMOUNT}'], (string)((int)round($amount)), $ussdTemplate)
                    : "Transfer ₦{$amount} airtime to {$merchantPhone}";
                $dispatch = [
                    'status' => 'pending',
                    'provider_reference' => 'SWP_' . strtoupper(bin2hex(random_bytes(5))),
                    'amount_airtime' => $amount,
                    'merchant_phone' => $merchantPhone,
                    'transfer_number' => $merchantPhone,
                    'ussd_transfer_instruction' => $ussdFormatted,
                    'ussd_code' => $ussdFormatted,
                    'instructions' => "Dial {$ussdFormatted} from {$phone} to transfer ₦" . number_format($amount, 0) . " {$network} airtime to merchant line {$merchantPhone}. Payout of ₦" . number_format($customerPayout, 2) . " ({$conversionRate}%) will be settled to " . ($accountNumber !== '' ? "{$bankName} ({$accountNumber} - {$accountName})" : 'your Wallet') . " once verified.",
                    'payout_destination' => $accountNumber !== '' ? 'bank' : 'wallet',
                    'bank_name' => $bankName,
                    'account_number' => $accountNumber,
                    'account_name' => $accountName,
                    'cash_payout' => $customerPayout,
                    'estimated_payout' => $customerPayout,
                    'conversion_rate_percent' => $conversionRate,
                ];
            }
            $orderId = Security::generateUuid();

            $sanitizedSwapDispatch = ProviderResponseSanitizer::sanitizePayload($dispatch);
            $swapMeta = $this->sanitizeTelecomMetadata(array_merge(is_array($sanitizedSwapDispatch) ? $sanitizedSwapDispatch : [], [
                'conversion_rate_percent' => $conversionRate,
                'customer_payout' => $customerPayout,
                'wholesale_value' => $wholesaleValue,
                'expected_profit' => $expectedProfit,
            ]));

            $this->db->execute(
                'INSERT INTO telecom_orders
                 (id, user_id, service_type, network, phone, plan, amount, cost_price, profit, provider_id, provider_ref, idempotency_key, status, metadata, created_at)
                 VALUES
                 (:id, :uid, "airtime_swap", :net, :phone, :plan, :amt, :cost, 0.00, :prov, :pref, :ikey, "pending", :meta, NOW())',
                [
                    'id' => $orderId,
                    'uid' => $user['id'],
                    'net' => $network,
                    'phone' => $phone,
                    'plan' => "₦{$amount} Airtime Swap ({$conversionRate}%)",
                    'amt' => $amount,
                    'cost' => $customerPayout,
                    'prov' => $this->activeProviderId,
                    'pref' => $dispatch['provider_reference'] ?? ('SWP_' . strtoupper(bin2hex(random_bytes(5)))),
                    'ikey' => $idempNorm !== '' ? $idempNorm : null,
                    'meta' => json_encode($swapMeta),
                ]
            );

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $dispatch['provider_reference'] ?? $orderId,
                'service' => 'airtime_swap',
                'service_type' => 'airtime_swap',
                'network' => $network,
                'recipient' => $phone,
                'phone' => $phone,
                'plan' => "₦{$amount} Airtime Swap",
                'amount' => $amount,
                'payout_amount' => $customerPayout,
                'status' => 'pending',
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => 'pending', 'normalized_status' => StatusNormalizationService::STATUS_PENDING], false);

            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)($dispatch['provider_reference'] ?? $orderId),
                'airtime_swap',
                "{$network} ₦" . number_format($amount, 0) . ' Airtime Swap',
                (string)$phone,
                (float)$amount,
                'pending',
                false,
                '',
                [
                    'Expected Payout' => '₦' . number_format($customerPayout, 2),
                    'Conversion Rate' => "{$conversionRate}%",
                ]
            );

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'status' => 'pending',
                'normalized_status' => StatusNormalizationService::STATUS_PENDING,
                'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_PENDING),
                'order' => $order,
                'transfer_number' => $dispatch['transfer_number'] ?? ($swapConfig['merchant_phone'] ?? ''),
                'instructions' => $dispatch['instructions'] ?? ($swapConfig['ussd_code'] ?? ''),
                'swapDetails' => $sanitizedSwapDispatch,
            ], 'Airtime swap initiated! Please transfer airtime to complete.');
        } catch (Throwable $e) {
            $isDupRace = $idempNorm !== '' && (
                ($e instanceof \PDOException && ((string)$e->getCode() === '23000' || (int)($e->errorInfo[1] ?? 0) === 1062))
                || str_contains(strtolower($e->getMessage()), 'duplicate entry')
            );
            if ($isDupRace) {
                $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'airtime_swap', $idempNorm);
                if ($existingOrder) {
                    $this->releaseOrderLock($lockKey);
                    $this->handleExistingIdempotentOrder((string)$user['id'], 'airtime_swap', $existingOrder, 'Duplicate request prevented; returning existing airtime swap request.');
                    return;
                }
            }
            $this->releaseOrderLock($lockKey);
            Security::logPrivateError('TelecomAirtimeSwap', $e, [
                'user_id' => $user['id'],
                'network' => $network,
                'amount' => $amount,
                'provider' => $this->activeProviderId,
            ]);
            $classified = Security::classifyProviderError($e);
            Response::error($classified['message'], $classified['http_status']);
        }
    }

    /**
     * 8. GET /api/telecom/cable/validate & POST /api/telecom/verify-smartcard
     */
    public function validateSmartcard(Request $request): void
    {
        Auth::requireAuth($request);
        $provider = (string)($request->input('provider') ?? $request->query('provider', 'gotv'));
        $smartcard = trim((string)($request->input('smartcardNumber') ?? $request->input('smartcard') ?? $request->query('smartcardNumber') ?? $request->query('smartcard', '')));

        if (empty($smartcard)) {
            Response::error('Smartcard number required.', 422);
        }

        try {
            $res = $this->adapter->validateSmartcard($provider, $smartcard);
            Response::success([
                'success' => true,
                'provider' => $provider,
                'smartcardNumber' => $smartcard,
                'customerName' => $res['customer_name'] ?? 'Verified Customer',
                'dueDate' => $res['due_date'] ?? date('Y-m-d', strtotime('+30 days')),
                'status' => $res['status'] ?? 'active',
                'bouquet' => $res['bouquet'] ?? '',
                'data' => $res,
            ]);
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomValidateSmartcard', $e, [
                'provider' => $provider,
                'smartcard' => $smartcard,
                'active_provider' => $this->activeProviderId,
            ]);
            $classified = Security::classifyProviderError($e);
            if ($classified['category'] === 'customer_validation') {
                Response::error('Unable to verify smartcard number right now. Please check and try again.', 404);
            }
            Response::error($classified['message'], $classified['http_status']);
        }
    }

    /**
     * 9. POST /api/telecom/cable/subscribe and /api/telecom/purchase-cable
     */
    public function renewCable(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'cable', 'cable');
        $provider = strtolower(trim((string)$request->input('provider', 'gotv')));
        $smartcard = trim((string)($request->input('smartcardNumber') ?? $request->input('smartcard', '')));
        $packageCode = trim((string)($request->input('packageId') ?? $request->input('package_code', '')));
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if ($smartcard === '' || $packageCode === '') {
            Response::error('Smartcard/IUC number and cable package selection are required.', 422);
            return;
        }

        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'cable', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'cable', $existingOrder, 'Duplicate request prevented; returning existing cable subscription order.');
                return;
            }
        }

        $pkg = $this->db->fetchOne(
            'SELECT * FROM cable_packages WHERE (id = :id OR code = :code) AND is_active = 1 LIMIT 1',
            ['id' => $packageCode, 'code' => $packageCode]
        );
        if (!$pkg) {
            Response::error('Selected cable TV package is unavailable or inactive.', 404);
            return;
        }
        $pkgProviderId = strtolower(trim((string)($pkg['provider_id'] ?? '')));
        if ($pkgProviderId !== '' && $pkgProviderId !== $this->activeProviderId) {
            Response::error('Selected cable TV package is not available on the currently active provider. Please refresh packages.', 409);
            return;
        }

        $amount = (float)$pkg['price'];
        if ($amount <= 0) {
            Response::error('Cable TV package price is not configured.', 422);
            return;
        }
        $wholesaleCost = (float)($pkg['wholesale_cost'] ?? 0) > 0 ? (float)$pkg['wholesale_cost'] : $amount;
        $profit = round($amount - $wholesaleCost, 2);
        $planLabel = ($pkg['name'] ?? strtoupper($provider)) . ' Subscription';
        $cableNetwork = strtoupper((string)($pkg['provider'] ?: $provider));

        $this->availability()->enforceOrRespond([
            'service_domain' => 'cable',
            'service_key' => (string)$pkg['id'],
            'category_key' => 'category:cable',
            'provider_id' => $this->activeProviderId,
            'is_active' => (bool)($pkg['is_active'] ?? true),
            'customer_price' => (float)$amount,
        ], (string)$user['id']);

        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'cable',
            'service_key' => (string)$pkg['id'],
            'service_name' => $planLabel,
            'provider_id' => $this->activeProviderId,
            'fulfilment_mode' => 'external',
            'customer_price' => $amount,
            'provider_cost' => $wholesaleCost,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        // Enforce compulsory Transaction PIN before lock & debit
        $this->verifyTransactionPinOrFail($user, $request, 'telecom_bills', 'cable');

        $this->enforcePreDebitTelecomRoute('cable', (float)$wholesaleCost, (float)$amount);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'cable', $idempotencyKey !== '' ? $idempotencyKey : ($smartcard . '|' . $pkg['id']));
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'cable',
            $cableNetwork,
            $smartcard,
            $planLabel,
            $amount,
            $wholesaleCost,
            'cable_tv',
            'UD_CAB',
            "Cable TV renewal for {$provider} (IUC: {$smartcard})",
            ['package_id' => $pkg['id'], 'smartcard' => $smartcard],
            ['provider' => $provider, 'package_id' => $pkg['id'], 'smartcard' => $smartcard],
            $idempotencyKey,
            $lockKey,
            'An identical cable subscription for this smartcard was just submitted. Please check your Order History.',
            $planLabel,
            15
        );
        if (!$reserved) {
            return;
        }
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];

        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatch = $this->adapter->renewCable((string)($pkg['provider'] ?: $provider), $smartcard, (string)($pkg['code'] ?: $packageCode), false, $reference);
            } else {
                $dispatch = $this->adapter->renewCable((string)($pkg['provider'] ?: $provider), $smartcard, (string)($pkg['code'] ?: $packageCode));
            }
            $orderStatus = ($dispatch['status'] ?? 'successful') === 'pending' ? 'pending' : 'successful';
            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $wholesaleCost, $amount, null, 'initial_submit');
            $wholesaleCost = $extracted['cost_price'];
            $profit = $orderStatus === 'successful' ? $extracted['profit'] : 0.00;
            $normStatus = StatusNormalizationService::normalizeStatus('telecom', $orderStatus);
            $metaMerged = array_merge($extracted['sanitized_dispatch'], [
                'internal_reference' => $reference,
                'cost_breakdown' => $extracted['cost_breakdown'],
            ]);
            unset($metaMerged['raw'], $metaMerged['raw_response'], $metaMerged['provider_status']);

            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                $orderStatus,
                $normStatus,
                $profit,
                $metaMerged,
                (string)($dispatch['provider_reference'] ?? $reference),
                $wholesaleCost,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $reference,
                'service' => 'cable',
                'service_type' => 'cable',
                'recipient' => $smartcard,
                'phone' => $smartcard,
                'plan' => $planLabel,
                'amount' => $amount,
                'status' => $orderStatus,
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => $orderStatus, 'normalized_status' => $normStatus], false);

            $this->logFootprint($user, 'cable', $orderStatus === 'pending' ? 'CABLE_PENDING' : 'CABLE_RENEWED', $reference, $amount, $orderStatus, $this->activeProviderId);
            if ($orderStatus === 'successful') {
                $this->triggerReferralReward((string)$user['id'], 'cable', 'cable', 'TEL_' . $orderId, $amount, $wholesaleCost);
            }

            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'cable',
                "{$cableNetwork} {$planLabel}",
                (string)$smartcard,
                (float)$amount,
                $orderStatus === 'pending' ? 'pending' : 'successful'
            );

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'reference' => $reference,
                'status' => $orderStatus,
                'normalized_status' => $normStatus,
                'status_label' => StatusNormalizationService::getLabel($normStatus),
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'order' => $order,
            ], $orderStatus === 'pending' ? 'Cable TV subscription order is processing.' : 'Cable TV subscription renewed successfully!');
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomRenewCable', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            $this->availability()->recordProviderFailure('cable', (string)($pkg['id'] ?? $packageCode), "{$cableNetwork} {$planLabel}", $this->activeProviderId, $e->getMessage());
            if ($this->isAmbiguousUpstreamException($e)) {
                $this->holdOrderPendingForReconciliation($user, $orderId, $reference, 'cable', "{$cableNetwork} {$planLabel}", (string)$smartcard, (float)$amount, $lockKey, $e, ['smartcard' => $smartcard]);
                return;
            }
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'cable',
                    'amount' => (float)$amount,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed cable subscription {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );
            $this->logFootprint($user, 'cable', 'CABLE_FAILED', $reference, $amount, 'failed', $this->activeProviderId, $safeMetaErr);
            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'cable',
                "{$cableNetwork} {$planLabel}",
                (string)$smartcard,
                (float)$amount,
                'failed',
                !empty($refundCheck['confirmed']),
                (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? ''))
            );
            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    /**
     * 10. GET /api/telecom/electricity/validate & POST /api/telecom/verify-meter
     */
    public function validateMeter(Request $request): void
    {
        Auth::requireAuth($request);
        $disco = (string)($request->input('discoId') ?? $request->input('disco') ?? $request->query('discoId') ?? $request->query('disco', 'ikeja-electric'));
        $meterNumber = trim((string)($request->input('meterNumber') ?? $request->input('meter_number') ?? $request->query('meterNumber') ?? $request->query('meter_number', '')));
        $meterType = (string)($request->input('meterType') ?? $request->input('meter_type') ?? $request->query('meterType') ?? $request->query('meter_type', 'prepaid'));

        if (empty($meterNumber)) {
            Response::error('Meter number required.', 422);
        }

        try {
            $res = $this->adapter->validateMeter($disco, $meterNumber, $meterType);
            Response::success([
                'success' => true,
                'discoId' => $disco,
                'discoName' => strtoupper(str_replace('-', ' ', $disco)),
                'meterNumber' => $meterNumber,
                'meterType' => $meterType,
                'customerName' => $res['customer_name'] ?? 'Verified Customer',
                'address' => $res['address'] ?? 'Customer Address',
                'tariffClass' => 'R2 Residential',
                'data' => $res,
            ]);
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomValidateMeter', $e, [
                'disco' => $disco,
                'meter' => $meterNumber,
                'active_provider' => $this->activeProviderId,
            ]);
            $classified = Security::classifyProviderError($e);
            if ($classified['category'] === 'customer_validation') {
                Response::error('Unable to verify meter number right now. Please check and try again.', 404);
            }
            Response::error($classified['message'], $classified['http_status']);
        }
    }

    /**
     * 11. POST /api/telecom/electricity/pay & /api/telecom/purchase-electricity
     */
    public function vendElectricity(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'electricity', 'electricity');
        $discoCode = trim((string)($request->input('discoId') ?? $request->input('disco', 'ikeja-electric')));
        $meterNumber = trim((string)($request->input('meterNumber') ?? $request->input('meter_number', '')));
        $meterType = trim((string)($request->input('meterType') ?? $request->input('meter_type', 'prepaid')));
        $amount = (float)$request->input('amount', 0);
        $idempotencyKey = $this->extractIdempotencyKey($request);

        $discoRow = null;
        try {
            $discoRow = $this->db->fetchOne(
                'SELECT id, code, name, minimum_amount, max_amount, api_discount, is_active FROM electricity_discos WHERE (id = :id OR code = :code) AND is_active = 1 LIMIT 1',
                ['id' => $discoCode, 'code' => $discoCode]
            );
        } catch (Throwable) {
        }
        $minElectricityAmount = max(500.0, (float)($discoRow['minimum_amount'] ?? 500.0));
        $maxElectricityAmount = isset($discoRow['max_amount']) && is_numeric($discoRow['max_amount']) && (float)$discoRow['max_amount'] > 0
            ? (float)$discoRow['max_amount']
            : null;
        if ($meterNumber === '' || $amount < $minElectricityAmount) {
            Response::error('Meter number and minimum ₦' . number_format($minElectricityAmount, 0) . ' amount are required.', 422);
            return;
        }
        if ($maxElectricityAmount !== null && $amount > $maxElectricityAmount) {
            Response::error('Maximum electricity payment for ' . ($discoRow['name'] ?? strtoupper($discoCode)) . ' is ₦' . number_format($maxElectricityAmount, 0) . '.', 422);
            return;
        }

        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'electricity', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'electricity', $existingOrder, 'Duplicate request prevented; returning existing electricity token order.');
                return;
            }
        }

        $this->verifyTransactionPinOrFail($user, $request, 'telecom_bills', 'electricity');

        $discoApiDisc = isset($discoRow['api_discount']) && is_numeric($discoRow['api_discount'])
            ? max(0.0, min(20.0, (float)$discoRow['api_discount']))
            : $this->readSettingFloat('electricity_commission_percent', 0.0, 0.0, 20.0);
        $wholesaleCost = round($amount * (1 - ($discoApiDisc / 100)), 2);
        $planLabel = strtoupper((string)($discoRow['code'] ?? $discoCode)) . ' Token';

        $this->availability()->enforceOrRespond([
            'service_domain' => 'electricity',
            'service_key' => (string)($discoRow['id'] ?? $discoCode),
            'category_key' => 'category:electricity',
            'provider_id' => $this->activeProviderId,
            'is_active' => (bool)($discoRow['is_active'] ?? true),
            'customer_price' => (float)$amount,
        ], (string)$user['id']);

        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'electricity',
            'service_key' => (string)($discoRow['id'] ?? $discoCode),
            'service_name' => $planLabel,
            'provider_id' => $this->activeProviderId,
            'fulfilment_mode' => 'external',
            'customer_price' => $amount,
            'provider_cost' => $wholesaleCost,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $this->enforcePreDebitTelecomRoute('electricity', (float)$wholesaleCost, (float)$amount);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'electricity', $idempotencyKey !== '' ? $idempotencyKey : ($meterNumber . '|' . round($amount, 2)));
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'electricity',
            strtoupper((string)($discoRow['code'] ?? $discoCode)),
            $meterNumber,
            $planLabel,
            $amount,
            $wholesaleCost,
            'electricity',
            'UD_ELE',
            "Electricity payment for {$discoCode} (Meter: {$meterNumber})",
            ['disco' => $discoCode, 'meter_number' => $meterNumber, 'meter_type' => $meterType],
            ['disco' => $discoCode, 'meter_number' => $meterNumber, 'meter_type' => $meterType],
            $idempotencyKey,
            $lockKey,
            'An identical electricity payment for this meter was just submitted. Please check your Order History.',
            $planLabel,
            15
        );
        if (!$reserved) {
            return;
        }
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];

        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatch = $this->adapter->vendElectricity($discoCode, $meterNumber, $amount, $meterType, trim((string)($user['phone'] ?? '')), false, $reference);
            } else {
                $dispatch = $this->adapter->vendElectricity($discoCode, $meterNumber, $amount, $meterType);
            }
            $orderStatus = ($dispatch['status'] ?? 'successful') === 'pending' ? 'pending' : 'successful';
            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $wholesaleCost, $amount, null, 'initial_submit');
            $wholesaleCost = $extracted['cost_price'];
            $profit = $orderStatus === 'successful' ? $extracted['profit'] : 0.00;
            $normStatus = StatusNormalizationService::normalizeStatus('telecom', $orderStatus);
            $metaMerged = array_merge($extracted['sanitized_dispatch'], [
                'internal_reference' => $reference,
                'cost_breakdown' => $extracted['cost_breakdown'],
            ]);
            unset($metaMerged['raw'], $metaMerged['raw_response'], $metaMerged['provider_status']);

            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                $orderStatus,
                $normStatus,
                $profit,
                $metaMerged,
                (string)($dispatch['provider_reference'] ?? $reference),
                $wholesaleCost,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            $token = $dispatch['token'] ?? '';
            $units = $dispatch['units'] ?? 'Standard Units';

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $reference,
                'service' => 'electricity',
                'service_type' => 'electricity',
                'recipient' => $meterNumber,
                'phone' => $meterNumber,
                'plan' => strtoupper($discoCode) . ' Electricity',
                'amount' => $amount,
                'status' => $orderStatus,
                'created_at' => date('Y-m-d H:i:s'),
                'token' => $token,
                'units' => $units,
            ], 'telecom', ['status' => $orderStatus, 'normalized_status' => $normStatus], false);

            $this->logFootprint($user, 'electricity', $orderStatus === 'pending' ? 'ELECTRICITY_PENDING' : 'ELECTRICITY_VENDED', $reference, $amount, $orderStatus, $this->activeProviderId);
            if ($orderStatus === 'successful') {
                $this->triggerReferralReward((string)$user['id'], 'electricity', 'electricity', 'TEL_' . $orderId, $amount, $wholesaleCost);
            }

            $eleMeta = ['Meter Type' => ucfirst($meterType)];
            if ($orderStatus === 'successful') {
                if (trim((string)$token) !== '') {
                    $eleMeta['Meter Token'] = trim((string)$token);
                }
                if (trim((string)$units) !== '') {
                    $eleMeta['Units'] = trim((string)$units);
                }
            }
            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'electricity',
                "{$planLabel} Electricity",
                (string)$meterNumber,
                (float)$amount,
                $orderStatus === 'pending' ? 'pending' : 'successful',
                false,
                '',
                $eleMeta
            );

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'reference' => $reference,
                'token' => $token,
                'units' => $units,
                'status' => $orderStatus,
                'normalized_status' => $normStatus,
                'status_label' => StatusNormalizationService::getLabel($normStatus),
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'order' => $order,
            ], $orderStatus === 'pending' ? 'Electricity token order is processing.' : 'Prepaid token generated successfully!');
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomVendElectricity', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            $this->availability()->recordProviderFailure('electricity', (string)($discoRow['id'] ?? $discoCode), (string)($discoRow['name'] ?? $discoCode), $this->activeProviderId, $e->getMessage());
            if ($this->isAmbiguousUpstreamException($e)) {
                $this->holdOrderPendingForReconciliation($user, $orderId, $reference, 'electricity', (string)($discoRow['name'] ?? $discoCode), (string)$meterNumber, (float)$amount, $lockKey, $e, ['meter' => $meterNumber]);
                return;
            }
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'electricity',
                    'amount' => (float)$amount,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed electricity token {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );
            $this->logFootprint($user, 'electricity', 'ELECTRICITY_FAILED', $reference, $amount, 'failed', $this->activeProviderId, $safeMetaErr);
            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'electricity',
                "{$planLabel} Electricity",
                (string)$meterNumber,
                (float)$amount,
                'failed',
                !empty($refundCheck['confirmed']),
                (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? ''))
            );
            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    /**
     * 12. POST /api/telecom/exam/purchase & /api/telecom/purchase-exam-pin
     */
    public function vendExamPin(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'exam', 'exam');
        $examName = strtoupper(trim((string)($request->input('examId') ?? $request->input('exam_name', 'WAEC'))));
        $quantity = max(1, min(10, (int)$request->input('quantity', 1)));
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'exam', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'exam', $existingOrder, 'Duplicate request prevented; returning existing exam PIN order.');
                return;
            }
        }

        $exam = $this->db->fetchOne('SELECT * FROM exam_packages WHERE (UPPER(exam_name) = :name OR id = :id) AND is_active = 1 LIMIT 1', [
            'name' => $examName,
            'id' => strtolower($examName),
        ]);
        if (!$exam) {
            Response::error('Selected examination package is unavailable.', 404);
            return;
        }
        $examProviderId = strtolower(trim((string)($exam['provider_id'] ?? '')));
        if ($examProviderId !== '' && $examProviderId !== $this->activeProviderId) {
            Response::error('Selected examination package is not available on the currently active provider. Please refresh packages.', 409);
            return;
        }

        $unitExamPrice = round((float)($exam['price'] ?? 0), 2);
        if ($unitExamPrice <= 0) {
            Response::error('Examination package price is not configured. Contact support.', 422);
            return;
        }

        $this->verifyTransactionPinOrFail($user, $request, 'telecom_bills', 'exam_pin');

        $totalPrice = round($unitExamPrice * $quantity, 2);
        $wholesaleCost = round((float)$exam['wholesale_cost'] * $quantity, 2);
        $profit = round($totalPrice - $wholesaleCost, 2);
        $planLabel = "{$quantity}x {$exam['exam_name']} PINs";

        $this->availability()->enforceOrRespond([
            'service_domain' => 'exam',
            'service_key' => (string)$exam['id'],
            'category_key' => 'category:exam',
            'provider_id' => $this->activeProviderId,
            'is_active' => (bool)($exam['is_active'] ?? true),
            'customer_price' => (float)$totalPrice,
        ], (string)$user['id']);

        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'exam',
            'service_key' => (string)$exam['id'],
            'service_name' => $planLabel,
            'provider_id' => $this->activeProviderId,
            'fulfilment_mode' => 'external',
            'customer_price' => $totalPrice,
            'provider_cost' => $wholesaleCost,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $this->enforcePreDebitTelecomRoute('exam', (float)$wholesaleCost, (float)$totalPrice);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'exam', $idempotencyKey !== '' ? $idempotencyKey : ($exam['exam_name'] . '|' . $quantity));
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'exam',
            strtoupper((string)$exam['exam_name']),
            'CARD_PRINT',
            $planLabel,
            $totalPrice,
            $wholesaleCost,
            'exam_pin',
            'UD_EXM',
            "{$quantity}x {$exam['exam_name']} Result Checker Tokens",
            ['exam_id' => $exam['id'], 'quantity' => $quantity],
            ['exam_id' => $exam['id'], 'exam_name' => $exam['exam_name'], 'quantity' => $quantity],
            $idempotencyKey,
            $lockKey,
            'An identical examination PIN purchase was just submitted. Please check your Order History.',
            $planLabel,
            15
        );
        if (!$reserved) {
            return;
        }
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];

        try {
            $examPlanId = !empty($exam['provider_plan_id']) ? (int)$exam['provider_plan_id'] : null;
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatch = $this->adapter->vendExamPin($exam['exam_name'], $quantity, $examPlanId, $reference);
            } else {
                $dispatch = $this->adapter->vendExamPin($exam['exam_name'], $quantity);
            }
            $orderStatus = ($dispatch['status'] ?? 'successful') === 'pending' ? 'pending' : 'successful';
            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $wholesaleCost, $totalPrice, null, 'initial_submit');
            $wholesaleCost = $extracted['cost_price'];
            $profit = $orderStatus === 'successful' ? $extracted['profit'] : 0.00;
            $normStatus = StatusNormalizationService::normalizeStatus('telecom', $orderStatus);
            $metaMerged = array_merge($extracted['sanitized_dispatch'], [
                'internal_reference' => $reference,
                'cost_breakdown' => $extracted['cost_breakdown'],
            ]);
            unset($metaMerged['raw'], $metaMerged['raw_response'], $metaMerged['provider_status']);

            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                $orderStatus,
                $normStatus,
                $profit,
                $metaMerged,
                (string)($dispatch['provider_reference'] ?? $reference),
                $wholesaleCost,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $reference,
                'service' => 'exam',
                'service_type' => 'exam',
                'recipient' => 'CARD_PRINT',
                'plan' => $planLabel,
                'amount' => $totalPrice,
                'status' => $orderStatus,
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => $orderStatus, 'normalized_status' => $normStatus], false);

            $this->logFootprint($user, 'exam', $orderStatus === 'pending' ? 'EXAM_PIN_PENDING' : 'EXAM_PIN_VENDED', $reference, $totalPrice, $orderStatus, $this->activeProviderId);
            if ($orderStatus === 'successful') {
                $this->triggerReferralReward((string)$user['id'], 'exam_pin', 'exam_pin', 'TEL_' . $orderId, $totalPrice, $wholesaleCost);
            }

            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'exam',
                $planLabel,
                'CARD_PRINT',
                (float)$totalPrice,
                $orderStatus === 'pending' ? 'pending' : 'successful',
                false,
                '',
                ['Quantity' => "{$quantity} PIN(s)"]
            );

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'reference' => $reference,
                'pins' => $dispatch['cards'] ?? [],
                'quantity' => $quantity,
                'status' => $orderStatus,
                'normalized_status' => $normStatus,
                'status_label' => StatusNormalizationService::getLabel($normStatus),
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'order' => $order,
            ], "{$quantity} {$exam['exam_name']} PINs generated successfully!");
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomVendExamPin', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            $this->availability()->recordProviderFailure('exam', (string)($exam['id'] ?? $exam['exam_name']), (string)($exam['exam_name'] ?? 'Exam PIN'), $this->activeProviderId, $e->getMessage());
            if ($this->isAmbiguousUpstreamException($e)) {
                $this->holdOrderPendingForReconciliation($user, $orderId, $reference, 'exam', (string)($exam['exam_name'] ?? 'Exam PIN'), (string)$user['email'], (float)$totalPrice, $lockKey, $e, ['quantity' => $quantity]);
                return;
            }
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'exam',
                    'amount' => (float)$totalPrice,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed exam PIN {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );
            $this->logFootprint($user, 'exam', 'EXAM_PIN_FAILED', $reference, $totalPrice, 'failed', $this->activeProviderId, $safeMetaErr);
            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'exam',
                $planLabel,
                'CARD_PRINT',
                (float)$totalPrice,
                'failed',
                !empty($refundCheck['confirmed']),
                (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? ''))
            );
            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    /**
     * 13. POST /api/telecom/bulksms & /api/telecom/send-bulksms
     */
    public function sendBulkSms(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireVerifiedEmail($request);
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'telecom', 'bulksms', 'bulksms');
        $smsCfg = self::readBulkSmsSettings($this->db);
        if (!$smsCfg['enabled']) {
            Response::error('Bulk SMS service is currently disabled by administrator.', 403);
            return;
        }

        $senderIdRaw = trim((string)($request->input('senderId') ?? $request->input('sender_id', $smsCfg['default_sender'])));
        $senderId = substr(preg_replace('/[^A-Za-z0-9._ -]/', '', $senderIdRaw) ?: $smsCfg['default_sender'], 0, 11);
        $recipientsInput = $request->input('recipients', []);
        $rawList = is_string($recipientsInput) ? preg_split('/[\s,;]+/', $recipientsInput) : (array)$recipientsInput;
        $recipients = array_values(array_unique(array_filter(array_map('trim', $rawList ?: []), static fn ($r) => $r !== '')));
        $message = trim((string)$request->input('message', ''));
        $idempotencyKey = $this->extractIdempotencyKey($request);

        if (empty($recipients) || $message === '') {
            Response::error('Valid recipients and message content are required.', 422);
            return;
        }
        if (count($recipients) > (int)$smsCfg['max_recipients']) {
            Response::error('Maximum allowed recipients per dispatch is ' . (int)$smsCfg['max_recipients'] . '.', 422);
            return;
        }

        if ($idempotencyKey !== '') {
            $existingOrder = $this->findIdempotentOrder((string)$user['id'], 'bulksms', $idempotencyKey);
            if ($existingOrder) {
                $this->handleExistingIdempotentOrder((string)$user['id'], 'bulksms', $existingOrder, 'Duplicate request prevented; returning existing Bulk SMS dispatch.');
                return;
            }
        }

        $this->verifyTransactionPinOrFail($user, $request, 'telecom_bulksms', 'bulksms');

        $pages = max(1, (int)ceil(mb_strlen($message, 'UTF-8') / 160));
        $units = count($recipients) * $pages;
        $totalCost = round($units * (float)$smsCfg['unit_price'], 2);
        $wholesaleTotal = round($units * (float)$smsCfg['wholesale_unit_price'], 2);
        $profit = round($totalCost - $wholesaleTotal, 2);
        $recipientPreview = substr(implode(',', $recipients), 0, 100);
        $planLabel = "Bulk SMS ({$units} units)";

        $this->availability()->enforceOrRespond([
            'service_domain' => 'telecom_category',
            'service_key' => 'category:bulksms',
            'provider_id' => $this->activeProviderId,
            'customer_price' => (float)$totalCost,
        ], (string)$user['id']);

        $sgEval = $this->safeguard()->enforceOrRespond([
            'service_domain' => 'bulksms',
            'service_key' => 'bulksms:unit',
            'service_name' => $planLabel,
            'provider_id' => $this->activeProviderId,
            'fulfilment_mode' => 'external',
            'customer_price' => $totalCost,
            'provider_cost' => $wholesaleTotal,
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $this->enforcePreDebitTelecomRoute('bulksms', (float)$wholesaleTotal, (float)$totalCost);

        $lockKey = $this->acquireOrderLock((string)$user['id'], 'bulksms', $idempotencyKey !== '' ? $idempotencyKey : hash('sha256', $recipientPreview . '|' . $message));
        $reserved = $this->reserveOrderWithDebit(
            $user,
            'bulksms',
            null,
            $recipientPreview,
            $planLabel,
            $totalCost,
            $wholesaleTotal,
            'bulksms',
            'UD_SMS',
            'Bulk SMS to ' . count($recipients) . " recipients ({$units} units)",
            ['sender_id' => $senderId, 'recipients_count' => count($recipients), 'units' => $units],
            ['sender_id' => $senderId, 'recipients_count' => count($recipients), 'units' => $units],
            $idempotencyKey,
            $lockKey,
            'An identical Bulk SMS dispatch was just submitted. Please check your Order History.',
            $planLabel,
            15
        );
        if (!$reserved) {
            return;
        }
        $orderId = $reserved['order_id'];
        $reference = $reserved['reference'];
        $debitResult = $reserved['debit'];

        try {
            if ($this->adapter instanceof UlamaDataAdapter) {
                $dispatch = $this->adapter->sendBulkSms($senderId, $recipients, $message, $reference);
            } else {
                $dispatch = $this->adapter->sendBulkSms($senderId, $recipients, $message);
            }
            $orderStatus = ($dispatch['status'] ?? 'successful') === 'pending' ? 'pending' : 'successful';
            $extracted = $this->extractTelecomCostAndSanitize($this->activeProviderId, $dispatch, $wholesaleTotal, $totalCost, null, 'initial_submit');
            $wholesaleTotal = $extracted['cost_price'];
            $profit = $orderStatus === 'successful' ? $extracted['profit'] : 0.00;
            $normStatus = StatusNormalizationService::normalizeStatus('telecom', $orderStatus);
            $metaMerged = array_merge($extracted['sanitized_dispatch'], [
                'internal_reference' => $reference,
                'cost_breakdown' => $extracted['cost_breakdown'],
            ]);
            unset($metaMerged['raw'], $metaMerged['raw_response'], $metaMerged['provider_status']);

            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                $orderStatus,
                $normStatus,
                $profit,
                $metaMerged,
                (string)($dispatch['provider_reference'] ?? $reference),
                $wholesaleTotal,
                $extracted['provider_status'],
                $extracted['provider_response'],
                $extracted['cost_breakdown']
            );

            $order = StatusNormalizationService::attachStatusFields([
                'id' => $orderId,
                'reference' => $reference,
                'service' => 'bulksms',
                'service_type' => 'bulksms',
                'recipient' => $recipientPreview,
                'plan' => $planLabel,
                'amount' => $totalCost,
                'status' => $orderStatus,
                'created_at' => date('Y-m-d H:i:s'),
            ], 'telecom', ['status' => $orderStatus, 'normalized_status' => $normStatus], false);

            $this->logFootprint($user, 'bulksms', $orderStatus === 'pending' ? 'BULKSMS_PENDING' : 'BULKSMS_SENT', $reference, $totalCost, $orderStatus, $this->activeProviderId);
            if ($orderStatus === 'successful') {
                $this->triggerReferralReward((string)$user['id'], 'bulksms', 'bulksms', 'TEL_' . $orderId, $totalCost, $wholesaleTotal);
            }

            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'bulksms',
                $planLabel,
                $senderId,
                (float)$totalCost,
                $orderStatus === 'pending' ? 'pending' : 'successful',
                false,
                '',
                [
                    'Sender ID' => $senderId,
                    'Recipients' => (string)count($recipients),
                    'Units' => (string)$units,
                ]
            );

            $this->releaseOrderLock($lockKey);
            Response::success([
                'order_id' => $orderId,
                'messageId' => $orderId,
                'pages' => $pages,
                'recipientCount' => count($recipients),
                'recipients_count' => count($recipients),
                'units_charged' => $units,
                'status' => $orderStatus,
                'normalized_status' => $normStatus,
                'status_label' => StatusNormalizationService::getLabel($normStatus),
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'order' => $order,
            ], 'Bulk SMS dispatched successfully!');
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomSendBulkSms', $e, [
                'user_id' => $user['id'],
                'reference' => $reference,
                'provider' => $this->activeProviderId,
            ]);
            if ($this->isAmbiguousUpstreamException($e)) {
                $this->holdOrderPendingForReconciliation($user, $orderId, $reference, 'bulksms', $planLabel, $senderId, (float)$totalCost, $lockKey, $e, ['recipients_count' => count($recipients)]);
                return;
            }
            $refundCheck = $this->issueOrderRefund(
                [
                    'id' => $orderId,
                    'user_id' => $user['id'],
                    'service_type' => 'bulksms',
                    'amount' => (float)$totalCost,
                    'provider_ref' => $reference,
                    'metadata' => ['internal_reference' => $reference],
                ],
                'REFUND_',
                "Refund for failed Bulk SMS {$reference}",
                $reference
            );
            $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE);
            $failNorm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            $this->updateTelecomOrderOutcome(
                $this->db,
                $orderId,
                'failed',
                $failNorm,
                0.00,
                [
                    'internal_reference' => $reference,
                    'error' => $safeMetaErr,
                    'refund_confirmed' => !empty($refundCheck['confirmed']),
                    'refund_reference' => $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null),
                ],
                null,
                null,
                'failed'
            );
            $this->logFootprint($user, 'bulksms', 'BULKSMS_FAILED', $reference, $totalCost, 'failed', $this->activeProviderId, $safeMetaErr);
            $this->sendTelecomOrderNotification(
                (string)$user['id'],
                (string)$orderId,
                (string)$reference,
                'bulksms',
                $planLabel,
                $senderId,
                (float)$totalCost,
                'failed',
                !empty($refundCheck['confirmed']),
                (string)($refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? ''))
            );
            $this->releaseOrderLock($lockKey);
            $classified = Security::classifyProviderError($e);
            $userMsg = !empty($refundCheck['confirmed']) ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING;
            Response::error($userMsg, $classified['http_status'] >= 500 ? $classified['http_status'] : 502);
        }
    }

    /**
     * 14. POST /api/telecom/webhook (Ulamadata Webhook Handler)
     * Authenticated (HMAC/Bearer secret OR mandatory fail-closed upstream transaction requery) + atomic FOR UPDATE refund guard
     */
    public function webhook(Request $request): void
    {
        $this->ensureDataSchema();
        SchemaSync::syncSecurityAndReferralSchema($this->db);
        $raw = file_get_contents('php://input') ?: '';
        $auth = $this->verifyWebhookSecretHeader($request, $raw, 'ulamadata', 'ULAMADATA_WEBHOOK_SECRET');
        $allowRequeryFallback = trim((string)(getenv('ULAMADATA_ALLOW_REQUERY_WEBHOOK') ?: ($_ENV['ULAMADATA_ALLOW_REQUERY_WEBHOOK'] ?? ''))) === '1';

        if (!$auth['authenticated'] && ($auth['configured'] || !$allowRequeryFallback)) {
            $reason = $auth['configured']
                ? 'Invalid Ulamadata webhook signature.'
                : 'Ulamadata webhook secret is not configured.';
            Security::logPrivateError('UlamadataWebhookRejected', $reason, [
                'ip' => Security::resolveClientIp(),
                'configured' => $auth['configured'],
            ]);
            AdminAuditService::recordSecurityEvent(
                $this->db,
                $auth['configured'] ? 'ULAMADATA_WEBHOOK_INVALID_SIGNATURE' : 'ULAMADATA_WEBHOOK_SECRET_UNCONFIGURED',
                'webhook',
                'ulamadata',
                [
                    'provider' => 'ulamadata',
                    'configured' => (bool)$auth['configured'],
                    'allow_requery_fallback' => $allowRequeryFallback,
                ],
                'rejected',
                $request
            );
            Response::unauthorized($reason);
            return;
        }

        $payload = json_decode($raw ?: '{}', true) ?: [];
        $ref = $payload['request-id'] ?? ($payload['ident'] ?? ($payload['reference'] ?? ($payload['id'] ?? null)));
        if (!$ref) {
            Response::error('Missing transaction reference', 400);
            return;
        }

        $order = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE provider_ref = :ref OR id = :id LIMIT 1', [
            'ref' => (string)$ref,
            'id' => (string)$ref,
        ]);

        if (!$order) {
            if (!$auth['authenticated']) {
                AdminAuditService::recordSecurityEvent(
                    $this->db,
                    'ULAMADATA_WEBHOOK_UNMATCHED_REJECTED',
                    'webhook',
                    (string)$ref,
                    ['provider' => 'ulamadata', 'reference' => (string)$ref],
                    'rejected',
                    $request
                );
                Response::unauthorized('Webhook authentication failed.');
                return;
            }
            Response::success(['status' => 'ignored', 'message' => 'Reference not found in local orders']);
            return;
        }

        $upstreamPayload = $payload;
        if (!$auth['authenticated']) {
            // Explicit opt-in fallback: verify exact state directly from upstream provider API
            $queryRef = (string)($order['provider_ref'] ?: $ref);
            try {
                $ulama = $this->adapter instanceof UlamaDataAdapter ? $this->adapter : new UlamaDataAdapter();
                $verified = $ulama->queryTransaction($queryRef);
                $verifiedStatus = strtolower((string)($verified['status'] ?? ($verified['Status'] ?? '')));
                if ($verifiedStatus === '') {
                    AdminAuditService::recordSecurityEvent(
                        $this->db,
                        'ULAMADATA_WEBHOOK_REQUERY_EMPTY_REJECTED',
                        'telecom_order',
                        (string)$order['id'],
                        ['provider' => 'ulamadata', 'reference' => (string)$ref],
                        'rejected',
                        $request
                    );
                    Response::unauthorized('Webhook authentication failed: upstream transaction verification returned empty status.');
                    return;
                }
                $upstreamPayload = array_merge($payload, is_array($verified) ? $verified : [], ['status' => $verifiedStatus, 'upstream_reverified' => true]);
            } catch (Throwable $e) {
                AdminAuditService::recordSecurityEvent(
                    $this->db,
                    'ULAMADATA_WEBHOOK_REQUERY_FAILED_REJECTED',
                    'telecom_order',
                    (string)$order['id'],
                    ['provider' => 'ulamadata', 'reference' => (string)$ref, 'error' => $e->getMessage()],
                    'rejected',
                    $request
                );
                Response::unauthorized('Webhook authentication failed: unable to verify transaction with provider.');
                return;
            }
        }

        $upstreamStatus = strtolower((string)($upstreamPayload['status'] ?? ($upstreamPayload['Status'] ?? '')));
        $isSuccess = in_array($upstreamStatus, ['success', 'successful', 'delivered', 'completed'], true);
        $isFailed = in_array($upstreamStatus, ['failed', 'fail', 'error', 'reversed', 'refunded', 'rejected', 'declined', 'cancelled', 'canceled'], true);

        if (!$isSuccess && !$isFailed) {
            Response::success(['status' => 'ignored', 'reference' => $ref]);
            return;
        }

        $deliveryKey = trim((string)(
            $request->header('x-delivery-id')
            ?? $request->header('x-webhook-id')
            ?? $request->header('x-event-id')
            ?? $payload['delivery_id']
            ?? $payload['event_id']
            ?? ''
        ));
        if ($deliveryKey === '') {
            $deliveryKey = 'sha256_' . hash('sha256', $raw !== '' ? $raw : ((string)$ref . '|' . $upstreamStatus));
        }

        if (!$this->claimTelecomWebhookDelivery('ulamadata', $deliveryKey, (string)$ref, $upstreamStatus, $raw)) {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'ULAMADATA_WEBHOOK_REPLAY_IGNORED',
                'telecom_order',
                (string)$order['id'],
                ['provider' => 'ulamadata', 'delivery_key' => $deliveryKey, 'reference' => (string)$ref],
                'ignored',
                $request
            );
            Response::success(['status' => 'already_processed', 'duplicate_delivery' => true]);
            return;
        }

        $outcome = $this->db->withTransaction(function (Database $db) use ($order, $upstreamPayload, $upstreamStatus, $isSuccess, $isFailed, $ref) {
            $locked = $db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id FOR UPDATE', ['id' => $order['id']]);
            if (!$locked) {
                return ['state' => 'not_found', 'cost_price' => (float)($order['cost_price'] ?? 0)];
            }
            if ($locked['status'] === 'successful' && $isSuccess) {
                return ['state' => 'already_processed', 'cost_price' => (float)$locked['cost_price']];
            }
            if (in_array($locked['status'], ['failed', 'refunded'], true)) {
                return ['state' => 'already_terminal', 'cost_price' => (float)$locked['cost_price']];
            }

            $existingMeta = !empty($locked['metadata']) ? (json_decode((string)$locked['metadata'], true) ?: []) : [];
            $extracted = $this->extractTelecomCostAndSanitize(
                (string)($locked['provider_id'] ?? $this->activeProviderId),
                ['raw' => $upstreamPayload, 'provider_status' => $upstreamStatus],
                (float)$locked['cost_price'],
                (float)$locked['amount'],
                is_string($locked['provider_response'] ?? null) ? $locked['provider_response'] : null,
                'webhook'
            );
            $effectiveCost = $extracted['cost_price'];
            $effectiveProfit = $extracted['profit'];
            $existingMeta['cost_breakdown'] = $extracted['cost_breakdown'];
            $existingMeta['webhook_at'] = date('c');

            if ($isSuccess) {
                if (in_array((string)$locked['service_type'], ['airtime_pin', 'data_pin'], true)) {
                    $expectedQty = max(1, (int)($existingMeta['quantity'] ?? 1));
                    $faceVal = (float)($existingMeta['face_value'] ?? 0);
                    $ulama = $this->adapter instanceof UlamaDataAdapter ? $this->adapter : new UlamaDataAdapter();
                    $parsed = $ulama->parseAndVerifyVouchers($upstreamPayload, $expectedQty, (string)($locked['network'] ?? 'MTN'), $faceVal);
                    if ($parsed['valid']) {
                        try {
                            $denomLabel = (string)$locked['service_type'] === 'airtime_pin'
                                ? ('₦' . number_format($faceVal) . ' Airtime PIN')
                                : (((string)($existingMeta['size'] ?? 'Data')) . ' Data PIN');
                            $this->saveVerifiedVouchers(
                                (string)$locked['id'],
                                (string)$locked['user_id'],
                                (string)$locked['service_type'],
                                (string)($locked['network'] ?? 'MTN'),
                                $denomLabel,
                                $faceVal > 0 ? $faceVal : null,
                                $parsed['vouchers'],
                                (string)($locked['provider_ref'] ?? $ref)
                            );
                            $this->updateTelecomOrderOutcome(
                                $db,
                                (string)$locked['id'],
                                'successful',
                                StatusNormalizationService::STATUS_COMPLETED,
                                $effectiveProfit,
                                $existingMeta,
                                null,
                                $effectiveCost,
                                $extracted['provider_status'] ?? $upstreamStatus,
                                $extracted['provider_response'],
                                $extracted['cost_breakdown']
                            );
                            return ['state' => 'successful', 'cost_price' => $effectiveCost];
                        } catch (Throwable $vx) {
                            $existingMeta['incomplete_vouchers'] = true;
                            $existingMeta['integrity_error'] = Security::sanitizeCustomerError($vx->getMessage(), 'Incomplete vouchers returned.');
                            $this->updateTelecomOrderOutcome(
                                $db,
                                (string)$locked['id'],
                                'pending',
                                StatusNormalizationService::STATUS_PENDING,
                                0.00,
                                $existingMeta,
                                null,
                                $effectiveCost,
                                $extracted['provider_status'] ?? $upstreamStatus,
                                $extracted['provider_response'],
                                $extracted['cost_breakdown']
                            );
                            return ['state' => 'incomplete_vouchers', 'cost_price' => $effectiveCost];
                        }
                    }
                    $existingMeta['incomplete_vouchers'] = true;
                    $existingMeta['integrity_error'] = $parsed['error'];
                    $this->updateTelecomOrderOutcome(
                        $db,
                        (string)$locked['id'],
                        'pending',
                        StatusNormalizationService::STATUS_PENDING,
                        0.00,
                        $existingMeta,
                        null,
                        $effectiveCost,
                        $extracted['provider_status'] ?? $upstreamStatus,
                        $extracted['provider_response'],
                        $extracted['cost_breakdown']
                    );
                    return ['state' => 'incomplete_vouchers', 'cost_price' => $effectiveCost];
                }

                $this->updateTelecomOrderOutcome(
                    $db,
                    (string)$locked['id'],
                    'successful',
                    StatusNormalizationService::STATUS_COMPLETED,
                    $effectiveProfit,
                    $existingMeta,
                    null,
                    $effectiveCost,
                    $extracted['provider_status'] ?? $upstreamStatus,
                    $extracted['provider_response'],
                    $extracted['cost_breakdown']
                );
                return ['state' => 'successful', 'cost_price' => $effectiveCost];
            }

            if ($isFailed) {
                $refundCheck = $this->issueOrderRefund(
                    $locked,
                    'REFUND_WH_',
                    "Automated refund for failed telecom order {$locked['id']}",
                    (string)($existingMeta['internal_reference'] ?? $locked['provider_ref'] ?? $locked['id'])
                );
                if (!empty($refundCheck['blocked'])) {
                    $existingMeta['refund_blocked'] = true;
                    $existingMeta['refund_block_reason'] = $refundCheck['message'] ?? 'Original debit already reversed';
                } elseif (!empty($refundCheck['confirmed'])) {
                    $existingMeta['refund_confirmed'] = true;
                    $existingMeta['refund_reference'] = $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null);
                }
                $failNorm = !empty($refundCheck['confirmed'])
                    ? StatusNormalizationService::STATUS_REFUNDED
                    : StatusNormalizationService::STATUS_FAILED;
                $this->updateTelecomOrderOutcome(
                    $db,
                    (string)$locked['id'],
                    'failed',
                    $failNorm,
                    0.00,
                    $existingMeta,
                    null,
                    null,
                    $extracted['provider_status'] ?? $upstreamStatus,
                    $extracted['provider_response'],
                    $extracted['cost_breakdown']
                );
                return [
                    'state' => !empty($refundCheck['confirmed']) && empty($refundCheck['already_refunded']) ? 'failed_refunded' : 'failed',
                    'cost_price' => (float)$locked['cost_price'],
                ];
            }

            return ['state' => 'noop', 'cost_price' => (float)$locked['cost_price']];
        });

        $outcomeState = is_array($outcome) ? (string)($outcome['state'] ?? 'noop') : (string)$outcome;
        $finalCostPrice = is_array($outcome) ? (float)($outcome['cost_price'] ?? $order['cost_price']) : (float)$order['cost_price'];

        if ($outcomeState === 'successful') {
            $this->triggerReferralReward((string)$order['user_id'], $this->mapTelecomReferralCategory((string)$order['service_type']), (string)$order['service_type'], 'TEL_' . $order['id'], (float)$order['amount'], $finalCostPrice);
            $freshOrder = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $order['id']]) ?: $order;
            $this->notifyTelecomOutcomeFromOrderRow($freshOrder, 'successful', (string)$ref);
        } elseif ($outcomeState === 'failed_refunded' || $outcomeState === 'failed') {
            if ($outcomeState === 'failed_refunded') {
                try {
                    (new ReferralEngineService($this->db))->reverseRewardsForSource('TEL_' . $order['id'], 'Telecom webhook failure refund');
                } catch (Throwable) {
                }
            }
            $freshOrder = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $order['id']]) ?: $order;
            $this->notifyTelecomOutcomeFromOrderRow($freshOrder, 'failed', (string)$ref);
        }

        if ($outcomeState === 'already_processed') {
            Response::success(['status' => 'already_processed']);
            return;
        }

        Response::success(['status' => 'reconciled', 'outcome' => $outcomeState, 'reference' => $ref]);
    }

    /**
     * 15. GET /api/telecom/orders and /api/telecom/history
     */
    public function orders(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireAuth($request);
        $isAdmin = in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        $limit = min(100, max(1, (int)$request->query('limit', 50)));
        $service = (string)$request->query('service', '');
        $search = (string)$request->query('search', '');

        $selectCols = $isAdmin
            ? 'id, service_type, service_type as service, network, phone, phone as recipient, plan, amount, cost_price, profit, provider_id as provider, provider_id, provider_ref, status, normalized_status, provider_status, provider_response, cost_breakdown, metadata, created_at'
            : 'id, service_type, service_type as service, network, phone, phone as recipient, plan, amount, status, normalized_status, metadata, created_at';

        $sql = "SELECT {$selectCols} FROM telecom_orders WHERE user_id = :uid ";
        $params = ['uid' => $user['id']];

        if (!empty($service) && $service !== 'all') {
            $sql .= 'AND service_type = :srv ';
            $params['srv'] = $service;
        }
        if (!empty($search)) {
            $sql .= 'AND (phone LIKE :srch OR plan LIKE :srch2 OR id LIKE :srch3) ';
            $params['srch'] = "%{$search}%";
            $params['srch2'] = "%{$search}%";
            $params['srch3'] = "%{$search}%";
        }

        $sql .= 'ORDER BY created_at DESC LIMIT ' . (int)$limit;

        $rows = $this->db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['amount'] = (float)$r['amount'];
            $meta = !empty($r['metadata'])
                ? (is_string($r['metadata']) ? json_decode($r['metadata'], true) : $r['metadata'])
                : null;
            if (empty($r['normalized_status']) && strtolower((string)($r['status'] ?? '')) === 'failed' && is_array($meta) && !empty($meta['refund_confirmed'])) {
                $r['normalized_status'] = StatusNormalizationService::STATUS_REFUNDED;
            }
            if (!$isAdmin) {
                $safeRef = is_array($meta) && !empty($meta['internal_reference'])
                    ? (string)$meta['internal_reference']
                    : ('HT-' . strtoupper(substr(str_replace('-', '', (string)$r['id']), 0, 10)));
                $r['reference'] = $safeRef;
                $r['provider_ref'] = $safeRef;
                if (is_array($meta)) {
                    unset(
                        $meta['provider_reference'],
                        $meta['provider_ref'],
                        $meta['cost_price']
                    );
                    $meta = Security::sanitizeCustomerMetadata($this->sanitizeTelecomMetadata($meta));
                }
                unset($r['provider_status'], $r['provider_response'], $r['cost_breakdown'], $r['cost_price'], $r['profit'], $r['provider_id'], $r['provider']);
            } else {
                $r['cost_price'] = (float)($r['cost_price'] ?? 0);
                $r['profit'] = (float)($r['profit'] ?? 0);
                if (is_array($meta)) {
                    $meta = $this->sanitizeTelecomMetadata($meta);
                }
                if (!empty($r['provider_response']) && is_string($r['provider_response'])) {
                    $decResp = json_decode($r['provider_response'], true);
                    $r['provider_response'] = is_array($decResp) ? ProviderResponseSanitizer::sanitizePayload($decResp) : [];
                }
                $r['cost_breakdown'] = ProviderCostExtractor::buildOrderCostBreakdown($r, 'telecom');
            }
            $r['metadata'] = $meta;
            $r = StatusNormalizationService::attachStatusFields($r, 'telecom', $r, $isAdmin);
            if (in_array((string)$r['service_type'], ['airtime_pin', 'data_pin'], true) && $r['status'] === 'successful') {
                $vouchers = $this->fetchOrderVouchers((string)$r['id']);
                $r['vouchers'] = $vouchers;
                $r['voucher_count'] = count($vouchers);
            } else {
                $r['voucher_count'] = 0;
            }
        }

        Response::success([
            'count' => count($rows),
            'orders' => $rows,
        ]);
    }

    /**
     * 15b. GET /api/telecom/vouchers/:id
     * Protected voucher retrieval for the authenticated order owner (or admin).
     */
    public function orderVouchers(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireAuth($request);
        $isAdmin = in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        $orderId = trim((string)($request->param('id') ?? ''));
        if ($orderId === '') {
            Response::error('Order ID is required.', 400);
            return;
        }

        $order = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $orderId]);
        if (!$order) {
            Response::error('PIN order not found.', 404);
            return;
        }
        if (!$isAdmin && (string)$order['user_id'] !== (string)$user['id']) {
            Response::error('Forbidden: You do not have permission to access vouchers for this order.', 403);
            return;
        }

        $vouchers = $this->fetchOrderVouchers($orderId);
        $meta = !empty($order['metadata']) && is_string($order['metadata']) ? (json_decode($order['metadata'], true) ?: []) : [];
        $safeRef = !empty($meta['internal_reference'])
            ? (string)$meta['internal_reference']
            : ('HT-' . strtoupper(substr(str_replace('-', '', (string)$order['id']), 0, 10)));

        $orderPayload = [
            'id' => $order['id'],
            'service_type' => $order['service_type'],
            'service' => $order['service_type'],
            'network' => $order['network'],
            'phone' => $order['phone'],
            'plan' => $order['plan'],
            'amount' => (float)$order['amount'],
            'status' => $order['status'],
            'normalized_status' => $order['normalized_status'] ?? null,
            'reference' => $isAdmin ? ($order['provider_ref'] ?: $safeRef) : $safeRef,
            'provider_ref' => $isAdmin ? $order['provider_ref'] : $safeRef,
            'created_at' => $order['created_at'],
        ];
        if (empty($orderPayload['normalized_status']) && strtolower((string)$order['status']) === 'failed' && !empty($meta['refund_confirmed'])) {
            $orderPayload['normalized_status'] = StatusNormalizationService::STATUS_REFUNDED;
        }
        $orderPayload = StatusNormalizationService::attachStatusFields($orderPayload, 'telecom', $order, $isAdmin);

        Response::success([
            'order' => $orderPayload,
            'vouchers' => $vouchers,
            'voucher_count' => count($vouchers),
        ]);
    }

    /**
     * 16. GET /api/telecom/cable-packages
     */
    public function cablePackages(Request $request): void
    {
        $user = Auth::user($request);
        $isAdmin = $user && in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        if (!$isAdmin) {
            \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
        }

        $rows = $isAdmin
            ? $this->db->fetchAll('SELECT * FROM cable_packages WHERE is_active = 1 ORDER BY provider ASC, price ASC')
            : $this->db->fetchAll('SELECT * FROM cable_packages WHERE is_active = 1 AND price > 0 AND (wholesale_cost <= 0 OR price >= wholesale_cost) ORDER BY provider ASC, price ASC');
        $availSvc = $isAdmin ? null : $this->availability();
        $filtered = [];
        $grouped = [];
        foreach ($rows as $r) {
            $r['price'] = (float)$r['price'];
            if (!$isAdmin && $availSvc !== null) {
                $av = $availSvc->evaluate([
                    'service_domain' => 'cable',
                    'service_key' => (string)$r['id'],
                    'category_key' => 'category:cable',
                    'customer_price' => $r['price'],
                ]);
                if (!$av['allowed']) {
                    continue;
                }
            }
            if ($isAdmin) {
                $r['wholesale_cost'] = (float)($r['wholesale_cost'] ?? 0);
            } else {
                unset(
                    $r['wholesale_cost'],
                    $r['api_discount'],
                    $r['cost_price'],
                    $r['provider_cost'],
                    $r['markup_percent'],
                    $r['pricing_mode'],
                    $r['fixed_price'],
                    $r['admin_price_locked'],
                    $r['provider_plan_id'],
                    $r['provider_id']
                );
            }
            $prov = strtolower($r['provider']);
            if (!isset($grouped[$prov])) {
                $grouped[$prov] = [];
            }
            $grouped[$prov][] = $r;
            $filtered[] = $r;
        }

        Response::success([
            'packages' => $grouped,
            'rawList' => $filtered,
        ]);
    }

    /**
     * 17. GET /api/telecom/electricity-discos
     */
    public function electricityDiscos(Request $request): void
    {
        $user = Auth::user($request);
        $isAdmin = $user && in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        if (!$isAdmin) {
            \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
        }

        $rows = $this->db->fetchAll('SELECT * FROM electricity_discos WHERE is_active = 1 ORDER BY name ASC');
        $availSvc = $isAdmin ? null : $this->availability();
        $filtered = [];
        foreach ($rows as $r) {
            if (!$isAdmin && $availSvc !== null) {
                $av = $availSvc->evaluate([
                    'service_domain' => 'electricity',
                    'service_key' => (string)$r['id'],
                    'category_key' => 'category:electricity',
                ]);
                if (!$av['allowed']) {
                    continue;
                }
            }
            $r['minimum_amount'] = (float)$r['minimum_amount'];
            $r['min'] = $r['minimum_amount'];
            if (!$isAdmin) {
                unset(
                    $r['api_discount'],
                    $r['wholesale_cost'],
                    $r['cost_price'],
                    $r['provider_cost'],
                    $r['markup_percent'],
                    $r['pricing_mode'],
                    $r['admin_price_locked'],
                    $r['provider_disco_id'],
                    $r['provider_id']
                );
            }
            $filtered[] = $r;
        }

        Response::success([
            'discos' => $filtered,
        ]);
    }

    /**
     * 18. GET /api/telecom/exam-packages
     */
    public function examPackages(Request $request): void
    {
        $user = Auth::user($request);
        $isAdmin = $user && in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        if (!$isAdmin) {
            \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
        }

        $rows = $isAdmin
            ? $this->db->fetchAll('SELECT * FROM exam_packages WHERE is_active = 1 ORDER BY price ASC')
            : $this->db->fetchAll('SELECT * FROM exam_packages WHERE is_active = 1 AND price > 0 AND (wholesale_cost <= 0 OR price >= wholesale_cost) ORDER BY price ASC');
        $availSvc = $isAdmin ? null : $this->availability();
        $filtered = [];
        foreach ($rows as $r) {
            $r['price'] = (float)$r['price'];
            if (!$isAdmin && $availSvc !== null) {
                $av = $availSvc->evaluate([
                    'service_domain' => 'exam',
                    'service_key' => (string)$r['id'],
                    'category_key' => 'category:exam',
                    'customer_price' => $r['price'],
                ]);
                if (!$av['allowed']) {
                    continue;
                }
            }
            $r['code'] = strtoupper((string)($r['exam_name'] ?? ''));
            if ($isAdmin) {
                $r['wholesale_cost'] = (float)($r['wholesale_cost'] ?? 0);
            } else {
                unset(
                    $r['wholesale_cost'],
                    $r['api_discount'],
                    $r['cost_price'],
                    $r['provider_cost'],
                    $r['markup_percent'],
                    $r['pricing_mode'],
                    $r['fixed_price'],
                    $r['admin_price_locked'],
                    $r['provider_plan_id'],
                    $r['provider_id']
                );
            }
            $filtered[] = $r;
        }
        $rows = $filtered;

        Response::success([
            'packages' => $rows,
        ]);
    }

    private function readSyncMeta(string $catalogKey): array
    {
        $settingKey = 'ulamadata_sync_meta_' . preg_replace('/[^a-z0-9_]/', '_', strtolower($catalogKey));
        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = :sk LIMIT 1', ['sk' => $settingKey]);
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    return $decoded;
                }
            }
        } catch (Throwable) {
        }
        return [];
    }

    private function refreshAirtimePinsIfStale(bool $force = false, bool $allowBackgroundSync = false): void
    {
        if (!($this->adapter instanceof UlamaDataAdapter)) {
            return;
        }
        try {
            $liveRow = $this->db->fetchOne('SELECT COUNT(*) AS cnt, MAX(updated_at) AS latest_upd FROM airtime_pin_denominations WHERE id LIKE "apin_ud_%"');
            $cnt = (int)($liveRow['cnt'] ?? 0);
            if ($cnt > 0 && !$force && !$allowBackgroundSync) {
                return;
            }
            $meta = $this->readSyncMeta('airtime_pins');
            $lastAttemptStr = (string)($meta['last_attempt_at'] ?? ($meta['last_synced_at'] ?? ($liveRow['latest_upd'] ?? '')));
            $elapsed = $lastAttemptStr !== '' ? (time() - (int)strtotime($lastAttemptStr)) : 99999;
            $shouldSync = $cnt === 0 || ($force && $elapsed >= 45);
            if ($shouldSync) {
                $this->adapter->syncAirtimePinCatalogue(false);
            }
        } catch (Throwable) {
        }
    }

    /**
     * 19. GET /api/telecom/airtime-pins/denominations
     */
    public function airtimePinDenominations(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::user($request);
        $isAdmin = $user && in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        $forceRefresh = $isAdmin && filter_var($request->query('refresh', false), FILTER_VALIDATE_BOOLEAN);

        $this->refreshAirtimePinsIfStale($forceRefresh, $isAdmin);

        $rows = $this->db->fetchAll(
            'SELECT * FROM airtime_pin_denominations
             WHERE is_active = 1 AND id LIKE "apin_ud_%"
             ORDER BY FIELD(network, "MTN", "AIRTEL", "GLO", "9MOBILE"), value ASC'
        );

        $out = [];
        $hasInStock = false;
        $inStockCount = 0;
        foreach ($rows as $r) {
            $faceValue = (float)$r['value'];
            $selling = (float)$r['price'];
            $availStock = max(0, (int)($r['available_stock'] ?? 0));
            $inStock = $availStock > 0;
            if ($inStock) {
                $hasInStock = true;
                $inStockCount++;
            }
            $discountPct = $faceValue > 0 ? round((($faceValue - $selling) / $faceValue) * 100, 2) : 0.0;
            $item = [
                'id' => (string)$r['id'],
                'network' => strtoupper((string)$r['network']),
                'denomination' => $faceValue,
                'price' => $selling,
                'selling_price' => $selling,
                'discount_percent' => $discountPct,
                'discount_rate' => $discountPct,
                'available_stock' => $availStock,
                'in_stock' => $inStock,
                'max_quantity' => max(1, (int)($r['max_quantity'] ?? 50)),
                'enabled' => (bool)$r['is_active'],
            ];
            if ($isAdmin) {
                $item['provider_plan_id'] = (int)($r['provider_plan_id'] ?? 0);
                $item['wholesale_cost'] = (float)$r['wholesale_cost'];
                $item['api_discount'] = (float)($r['api_discount'] ?? 0);
                $item['pricing_mode'] = (string)($r['pricing_mode'] ?? 'default_markup');
                $item['fixed_price'] = $r['fixed_price'] !== null ? (float)$r['fixed_price'] : null;
                $item['markup_percent'] = $r['markup_percent'] !== null ? (float)$r['markup_percent'] : null;
                $item['admin_price_locked'] = (bool)($r['admin_price_locked'] ?? false);
                $item['disabled_reason'] = $r['disabled_reason'] ?? null;
            }
            $out[] = $item;
        }

        $syncMeta = $this->readSyncMeta('airtime_pins');
        $payload = [
            'denominations' => $out,
            'has_in_stock' => $hasInStock,
            'in_stock_count' => $inStockCount,
            'last_synced_at' => $syncMeta['last_synced_at'] ?? null,
            'catalogue_status' => count($out) === 0
                ? ($isAdmin ? 'Awaiting live Ulamadata Airtime PIN catalogue sync.' : 'Airtime PIN catalogue is currently unavailable.')
                : ($hasInStock ? 'available' : 'out_of_stock'),
        ];
        if ($isAdmin) {
            $payload['sync_meta'] = $syncMeta;
        }
        Response::success($payload);
    }

    private function refreshDataPlansIfStale(bool $force = false, bool $allowBackgroundSync = false): void
    {
        if (!($this->adapter instanceof UlamaDataAdapter)) {
            return;
        }
        try {
            $liveRow = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM telecom_plans WHERE id LIKE "plan_ud_%" AND is_active = 1');
            $cnt = (int)($liveRow['cnt'] ?? 0);
            if ($cnt > 0 && !$force && !$allowBackgroundSync) {
                return;
            }
            $meta = $this->readSyncMeta('data_plans');
            $lastAttemptStr = (string)($meta['last_attempt_at'] ?? ($meta['last_synced_at'] ?? ''));
            $elapsed = $lastAttemptStr !== '' ? (time() - (int)strtotime($lastAttemptStr)) : 999999;
            $shouldSync = $cnt === 0 || ($force && $elapsed >= 60);
            if ($shouldSync) {
                $this->adapter->syncLivePlans();
            }
        } catch (Throwable) {
        }
    }

    private function refreshDataPinsIfStale(bool $force = false): void
    {
        if (!($this->adapter instanceof UlamaDataAdapter)) {
            return;
        }
        if (!$force) {
            return;
        }
        try {
            $meta = $this->readSyncMeta('data_pins');
            $lastAttemptStr = (string)($meta['last_attempt_at'] ?? ($meta['last_synced_at'] ?? ''));
            $elapsed = $lastAttemptStr !== '' ? (time() - (int)strtotime($lastAttemptStr)) : 999999;
            if ($elapsed >= 60) {
                $this->adapter->syncDataPinCatalogue(false);
            }
        } catch (Throwable) {
        }
    }

    /**
     * 20. GET /api/telecom/data-pins/denominations
     */
    public function dataPinDenominations(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::user($request);
        $isAdmin = $user && in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        $forceRefresh = $isAdmin && filter_var($request->query('refresh', false), FILTER_VALIDATE_BOOLEAN);

        $this->refreshDataPinsIfStale($forceRefresh);

        $rows = $this->db->fetchAll(
            'SELECT * FROM data_pin_denominations
             WHERE is_active = 1 AND provider_plan_id IS NOT NULL AND provider_plan_id > 0
             ORDER BY FIELD(network, "MTN", "AIRTEL", "GLO", "9MOBILE"), price ASC'
        );

        $out = [];
        $hasInStock = false;
        $inStockCount = 0;
        foreach ($rows as $r) {
            $availStock = max(0, (int)($r['available_stock'] ?? 0));
            $inStock = $availStock > 0;
            if ($inStock) {
                $hasInStock = true;
                $inStockCount++;
            }
            $item = [
                'id' => (string)$r['id'],
                'network' => strtoupper((string)$r['network']),
                'size' => (string)$r['size'],
                'plan_name' => (string)$r['name'],
                'name' => (string)$r['name'],
                'validity' => (string)($r['validity'] ?? '30 Days'),
                'price' => (float)$r['price'],
                'available_stock' => $availStock,
                'in_stock' => $inStock,
                'max_quantity' => max(1, (int)($r['max_quantity'] ?? 50)),
                'enabled' => (bool)$r['is_active'],
            ];
            if ($isAdmin) {
                $item['provider_plan_id'] = (int)$r['provider_plan_id'];
                $item['wholesale_cost'] = (float)$r['wholesale_cost'];
                $item['pricing_mode'] = (string)($r['pricing_mode'] ?? 'default_markup');
                $item['fixed_price'] = $r['fixed_price'] !== null ? (float)$r['fixed_price'] : null;
                $item['markup_percent'] = $r['markup_percent'] !== null ? (float)$r['markup_percent'] : null;
                $item['discount_percent'] = $r['discount_percent'] !== null ? (float)$r['discount_percent'] : null;
                $item['admin_price_locked'] = (bool)($r['admin_price_locked'] ?? false);
                $item['disabled_reason'] = $r['disabled_reason'] ?? null;
            }
            $out[] = $item;
        }

        $syncMeta = $this->readSyncMeta('data_pins');
        $payload = [
            'denominations' => $out,
            'available_for_purchase' => count($out) > 0 && $hasInStock,
            'in_stock_count' => $inStockCount,
            'last_synced_at' => $syncMeta['last_synced_at'] ?? null,
            'catalogue_status' => count($out) === 0
                ? ($isAdmin ? 'Awaiting confirmed Ulamadata Data PIN plan IDs and pricing — Data PIN purchases are temporarily disabled.' : 'Data PIN service is temporarily unavailable.')
                : ($hasInStock ? 'available' : 'out_of_stock'),
        ];
        if ($isAdmin) {
            $payload['sync_meta'] = $syncMeta;
        }
        Response::success($payload);
    }

    /**
     * 21. GET /api/telecom/airtime-swap/config
     */
    public function airtimeSwapConfig(Request $request): void
    {
        $enabled = self::readAirtimeSwapEnabled($this->db);
        $publicAvail = $this->availability()->getPublicSummary();
        if (empty($publicAvail['telecom_categories']['airtime_swap'])) {
            $enabled = false;
        }
        $rows = $this->db->fetchAll('SELECT * FROM airtime_swap_configs WHERE is_active = 1');
        $validRows = [];
        foreach ($rows as $r) {
            $phone = trim((string)($r['merchant_phone'] ?? ($r['phone_number'] ?? ($r['recipient_phone'] ?? ($r['transfer_phone'] ?? '')))));
            if ($phone !== '' && str_contains($phone, '*')) {
                continue;
            }
            $ratePct = (float)$r['conversion_rate_percent'];
            $r['conversion_rate_percent'] = $ratePct;
            $r['conversion_rate'] = $ratePct;
            $r['rate'] = $ratePct;
            $r['min_amount'] = isset($r['min_amount']) ? (float)$r['min_amount'] : 500.0;
            $r['max_amount'] = isset($r['max_amount']) ? (float)$r['max_amount'] : 50000.0;
            $r['ussd_template'] = (string)($r['ussd_code'] ?? '');
            $r['enabled'] = (bool)($r['is_active'] ?? 1);
            $validRows[] = $r;
        }
        if (empty($validRows)) {
            $enabled = false;
        }
        Response::success([
            'configs' => $enabled ? $validRows : [],
            'enabled' => $enabled,
        ]);
    }

    /**
     * 22. GET /api/telecom/verify/:ref
     */
    public function verifyTransaction(Request $request): void
    {
        $this->ensureDataSchema();
        $user = Auth::requireAuth($request);
        $isAdmin = in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        $ref = (string)($request->param('ref') ?? $request->query('reference', ''));
        if (empty($ref)) {
            Response::error('Reference required', 400);
            return;
        }

        $order = $this->db->fetchOne(
            'SELECT * FROM telecom_orders WHERE provider_ref = :ref OR id = :id OR idempotency_key = :ikey LIMIT 1',
            [
                'ref' => $ref,
                'id' => $ref,
                'ikey' => $ref,
            ]
        );
        if (!$order && str_starts_with(strtoupper($ref), 'HT-')) {
            $hexPrefix = strtoupper(substr($ref, 3));
            if ($hexPrefix !== '' && ctype_xdigit($hexPrefix)) {
                $order = $this->db->fetchOne(
                    "SELECT * FROM telecom_orders WHERE REPLACE(UPPER(id), '-', '') LIKE :pfx ORDER BY created_at DESC LIMIT 1",
                    ['pfx' => $hexPrefix . '%']
                );
            }
        }
        if (!$order) {
            $order = $this->db->fetchOne(
                'SELECT * FROM telecom_orders WHERE metadata LIKE :iref ORDER BY created_at DESC LIMIT 1',
                ['iref' => '%"internal_reference":"' . $ref . '"%']
            );
        }

        if ($order && !$isAdmin && $order['user_id'] !== $user['id']) {
            Response::error('Order not found', 404);
            return;
        }

        if (!$order && (preg_match('/^TEL[A-Z]*_/i', $ref) === 1 || (!$isAdmin && preg_match('/^(HT[-_]|UD_)/i', $ref) === 1))) {
            Response::success([
                'success' => true,
                'found' => false,
                'order' => null,
                'vouchers' => [],
                'result' => [
                    'status' => 'not_found',
                    'normalized_status' => 'not_found',
                    'status_label' => 'Not Found',
                    'message' => 'No matching order record was created for this reference.',
                ],
            ]);
            return;
        }

        $queryRef = $order['provider_ref'] ?? $ref;

        try {
            $orderProviderId = strtolower(trim((string)($order['provider_id'] ?? $this->activeProviderId)));
            if ($orderProviderId === 'vtpass') {
                $queryAdapter = ($this->adapter instanceof VtpassAdapter) ? $this->adapter : new VtpassAdapter();
            } elseif ($orderProviderId === 'ulamadata') {
                $queryAdapter = ($this->adapter instanceof UlamaDataAdapter) ? $this->adapter : new UlamaDataAdapter();
            } else {
                $queryAdapter = $this->adapter;
            }
            $res = $queryAdapter->queryTransaction($queryRef);
            $upStatus = strtolower((string)($res['status'] ?? ($res['Status'] ?? ($res['content']['transactions']['status'] ?? ''))));
            if ($order && $order['status'] === 'pending') {
                $extracted = $this->extractTelecomCostAndSanitize(
                    (string)($order['provider_id'] ?? $this->activeProviderId),
                    is_array($res) ? ['raw' => $res, 'provider_status' => $upStatus] : ['raw' => ['response' => $res]],
                    (float)$order['cost_price'],
                    (float)$order['amount'],
                    is_string($order['provider_response'] ?? null) ? $order['provider_response'] : null,
                    'status_poll'
                );
                $existingMeta = !empty($order['metadata']) && is_string($order['metadata']) ? (json_decode($order['metadata'], true) ?: []) : [];
                $existingMeta['cost_breakdown'] = $extracted['cost_breakdown'];

                if (in_array($upStatus, ['success', 'successful', 'delivered', 'completed'], true)) {
                    if (in_array((string)$order['service_type'], ['airtime_pin', 'data_pin'], true)) {
                        $expectedQty = max(1, (int)($existingMeta['quantity'] ?? 1));
                        $faceVal = (float)($existingMeta['face_value'] ?? 0);
                        $ulama = $this->adapter instanceof UlamaDataAdapter ? $this->adapter : new UlamaDataAdapter();
                        $parsed = $ulama->parseAndVerifyVouchers(is_array($res) ? $res : [], $expectedQty, (string)($order['network'] ?? 'MTN'), $faceVal);
                        if ($parsed['valid']) {
                            $denomLabel = (string)$order['service_type'] === 'airtime_pin'
                                ? ('₦' . number_format($faceVal) . ' Airtime PIN')
                                : (((string)($existingMeta['size'] ?? 'Data')) . ' Data PIN');
                            $this->saveVerifiedVouchers(
                                (string)$order['id'],
                                (string)$order['user_id'],
                                (string)$order['service_type'],
                                (string)($order['network'] ?? 'MTN'),
                                $denomLabel,
                                $faceVal > 0 ? $faceVal : null,
                                $parsed['vouchers'],
                                (string)$queryRef
                            );
                            $this->updateTelecomOrderOutcome(
                                $this->db,
                                (string)$order['id'],
                                'successful',
                                StatusNormalizationService::STATUS_COMPLETED,
                                $extracted['profit'],
                                $existingMeta,
                                null,
                                $extracted['cost_price'],
                                $extracted['provider_status'] ?? $upStatus,
                                $extracted['provider_response'],
                                $extracted['cost_breakdown']
                            );
                            $order['status'] = 'successful';
                            $order['normalized_status'] = StatusNormalizationService::STATUS_COMPLETED;
                            $order['cost_price'] = $extracted['cost_price'];
                            $order['profit'] = $extracted['profit'];
                            $this->triggerReferralReward((string)$order['user_id'], $this->mapTelecomReferralCategory((string)$order['service_type']), (string)$order['service_type'], 'TEL_' . $order['id'], (float)$order['amount'], $extracted['cost_price']);
                            $freshOrder = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $order['id']]) ?: $order;
                            $this->notifyTelecomOutcomeFromOrderRow($freshOrder, 'successful', (string)$ref);
                        } else {
                            $existingMeta['incomplete_vouchers'] = true;
                            $existingMeta['integrity_error'] = $parsed['error'];
                            $this->updateTelecomOrderOutcome(
                                $this->db,
                                (string)$order['id'],
                                'pending',
                                StatusNormalizationService::STATUS_PENDING,
                                0.00,
                                $existingMeta,
                                null,
                                $extracted['cost_price'],
                                $extracted['provider_status'] ?? $upStatus,
                                $extracted['provider_response'],
                                $extracted['cost_breakdown']
                            );
                        }
                    } else {
                        $this->updateTelecomOrderOutcome(
                            $this->db,
                            (string)$order['id'],
                            'successful',
                            StatusNormalizationService::STATUS_COMPLETED,
                            $extracted['profit'],
                            $existingMeta,
                            null,
                            $extracted['cost_price'],
                            $extracted['provider_status'] ?? $upStatus,
                            $extracted['provider_response'],
                            $extracted['cost_breakdown']
                        );
                        $order['status'] = 'successful';
                        $order['normalized_status'] = StatusNormalizationService::STATUS_COMPLETED;
                        $order['cost_price'] = $extracted['cost_price'];
                        $order['profit'] = $extracted['profit'];
                        $this->triggerReferralReward((string)$order['user_id'], $this->mapTelecomReferralCategory((string)$order['service_type']), (string)$order['service_type'], 'TEL_' . $order['id'], (float)$order['amount'], $extracted['cost_price']);
                        $freshOrder = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $order['id']]) ?: $order;
                        $this->notifyTelecomOutcomeFromOrderRow($freshOrder, 'successful', (string)$ref);
                    }
                } elseif (in_array($upStatus, ['failed', 'fail', 'error', 'reversed', 'refunded', 'rejected', 'declined', 'cancelled', 'canceled'], true)) {
                    $txOut = $this->db->withTransaction(function (Database $db) use ($order, $extracted, $upStatus) {
                        $locked = $db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id FOR UPDATE', ['id' => $order['id']]);
                        if (!$locked || in_array($locked['status'], ['failed', 'refunded'], true)) {
                            return ['newly_refunded' => false, 'norm' => StatusNormalizationService::STATUS_FAILED];
                        }
                        $refundCheck = $this->issueOrderRefund(
                            $locked,
                            'REFUND_VQ_',
                            "Refund for failed telecom order {$locked['id']}"
                        );
                        $meta = !empty($locked['metadata']) && is_string($locked['metadata'])
                            ? (json_decode($locked['metadata'], true) ?: [])
                            : [];
                        $meta['cost_breakdown'] = $extracted['cost_breakdown'];
                        if (!empty($refundCheck['blocked'])) {
                            $meta['refund_blocked'] = true;
                            $meta['refund_block_reason'] = $refundCheck['message'] ?? 'Original debit already reversed';
                        } elseif (!empty($refundCheck['confirmed'])) {
                            $meta['refund_confirmed'] = true;
                            $meta['refund_reference'] = $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null);
                        }
                        $failNorm = !empty($refundCheck['confirmed'])
                            ? StatusNormalizationService::STATUS_REFUNDED
                            : StatusNormalizationService::STATUS_FAILED;
                        $this->updateTelecomOrderOutcome(
                            $db,
                            (string)$locked['id'],
                            'failed',
                            $failNorm,
                            0.00,
                            $meta,
                            null,
                            null,
                            $extracted['provider_status'] ?? $upStatus,
                            $extracted['provider_response'],
                            $extracted['cost_breakdown']
                        );
                        return [
                            'newly_refunded' => !empty($refundCheck['confirmed']) && empty($refundCheck['already_refunded']),
                            'norm' => $failNorm,
                        ];
                    });
                    if (!empty($txOut['newly_refunded'])) {
                        try {
                            (new ReferralEngineService($this->db))->reverseRewardsForSource('TEL_' . $order['id'], 'Telecom transaction verify refund');
                        } catch (Throwable) {
                        }
                    }
                    $order['status'] = 'failed';
                    $order['normalized_status'] = $txOut['norm'] ?? StatusNormalizationService::STATUS_FAILED;
                    $freshOrder = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $order['id']]) ?: $order;
                    $this->notifyTelecomOutcomeFromOrderRow($freshOrder, 'failed', (string)$ref);
                }
            }

            $vouchers = [];
            if ($order && in_array((string)$order['service_type'], ['airtime_pin', 'data_pin'], true) && $order['status'] === 'successful') {
                $vouchers = $this->fetchOrderVouchers((string)$order['id']);
                $order['vouchers'] = $vouchers;
                $order['voucher_count'] = count($vouchers);
            }

            if ($order) {
                if (!$isAdmin) {
                    $safeMeta = !empty($order['metadata']) && is_string($order['metadata']) ? (json_decode($order['metadata'], true) ?: []) : (is_array($order['metadata'] ?? null) ? $order['metadata'] : []);
                    if ((string)($order['service_type'] ?? '') === 'electricity') {
                        if (!empty($safeMeta['token'])) {
                            $order['token'] = $safeMeta['token'];
                        }
                        if (!empty($safeMeta['units'])) {
                            $order['units'] = $safeMeta['units'];
                        }
                    }
                    unset($order['provider_id'], $order['cost_price'], $order['profit'], $order['metadata'], $order['provider_ref'], $order['provider_status'], $order['provider_response'], $order['cost_breakdown']);
                } else {
                    if (!empty($order['metadata']) && is_string($order['metadata'])) {
                        $decMeta = json_decode($order['metadata'], true);
                        $order['metadata'] = is_array($decMeta) ? $this->sanitizeTelecomMetadata($decMeta) : [];
                    } elseif (is_array($order['metadata'] ?? null)) {
                        $order['metadata'] = $this->sanitizeTelecomMetadata($order['metadata']);
                    }
                    if (!empty($order['provider_response']) && is_string($order['provider_response'])) {
                        $dec = json_decode($order['provider_response'], true);
                        $order['provider_response'] = is_array($dec) ? ProviderResponseSanitizer::sanitizePayload($dec) : [];
                    }
                    $order['cost_breakdown'] = ProviderCostExtractor::buildOrderCostBreakdown($order, 'telecom');
                }
                $order = StatusNormalizationService::attachStatusFields($order, 'telecom', $order, $isAdmin);
            }

            if (!$isAdmin && is_array($res)) {
                $rawMsg = (string)($res['api_response'] ?? ($res['response'] ?? ($res['message'] ?? 'Status verified')));
                $res = [
                    'status' => $order['status'] ?? ($res['status'] ?? 'unknown'),
                    'normalized_status' => $order['normalized_status'] ?? StatusNormalizationService::normalizeStatus('telecom', (string)($order['status'] ?? 'pending')),
                    'status_label' => $order['status_label'] ?? StatusNormalizationService::getLabel((string)($order['normalized_status'] ?? 'pending')),
                    'message' => Security::sanitizeCustomerError($rawMsg, 'Status verified.'),
                ];
            } elseif ($isAdmin && is_array($res)) {
                $res = ProviderResponseSanitizer::sanitizePayload($res);
            }

            Response::success([
                'success' => true,
                'result' => $res,
                'order' => $order,
                'vouchers' => $vouchers,
            ]);
        } catch (Throwable $e) {
            Security::logPrivateError('TelecomVerifyTransaction', $e, [
                'user_id' => $user['id'],
                'reference' => $ref,
                'provider' => $this->activeProviderId,
            ]);
            $classified = Security::classifyProviderError($e);
            if ($order) {
                if (!$isAdmin) {
                    unset($order['provider_id'], $order['cost_price'], $order['profit'], $order['metadata'], $order['provider_ref'], $order['provider_status'], $order['provider_response'], $order['cost_breakdown']);
                }
                $order = StatusNormalizationService::attachStatusFields($order, 'telecom', $order, $isAdmin);
            }
            Response::success([
                'success' => true,
                'result' => [
                    'status' => $order['status'] ?? 'unknown',
                    'normalized_status' => $order['normalized_status'] ?? StatusNormalizationService::STATUS_PENDING,
                    'status_label' => $order['status_label'] ?? StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_PENDING),
                    'message' => $isAdmin ? $e->getMessage() : $classified['message'],
                ],
                'order' => $order,
            ]);
        }
    }

    /**
     * 23. GET /api/telecom/providers
     * Customers receive safe service/network availability; Admins receive live provider diagnostics.
     */
    public function providers(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $isAdmin = in_array($user['role'] ?? '', ['admin', 'superadmin'], true);
        $airtimeDiscount = $this->getAirtimeDiscountPercent();

        if (!$isAdmin) {
            Response::success([
                'status' => 'operational',
                'airtime_discount_percent' => $airtimeDiscount,
                'networks' => [
                    ['code' => 'MTN', 'name' => 'MTN Nigeria', 'status' => 'operational'],
                    ['code' => 'AIRTEL', 'name' => 'Airtel Nigeria', 'status' => 'operational'],
                    ['code' => 'GLO', 'name' => 'Globacom', 'status' => 'operational'],
                    ['code' => '9MOBILE', 'name' => '9mobile', 'status' => 'operational'],
                ],
                'services' => ['airtime', 'data', 'airtime_pin', 'data_pin', 'cable', 'electricity', 'exam', 'bulksms', 'airtime_swap'],
            ]);
            return;
        }

        $activeProvider = $this->resolveActiveProviderId();

        $ulamaAdapter = new UlamaDataAdapter();
        $ulamadataBal = 0.00;
        $ulamadataLatency = 0;
        $ulamadataStatus = 'error';
        $ulamadataMsg = '';
        try {
            $bal = $ulamaAdapter->checkBalance();
            $ulamadataBal = (float)($bal['balance'] ?? 0);
            $ulamadataLatency = (int)($bal['latency_ms'] ?? 0);
            $ulamadataStatus = 'operational';
            $ulamadataMsg = 'UlamaData gateway active and authenticated';
        } catch (Throwable $e) {
            $ulamadataStatus = str_contains(strtolower($e->getMessage()), 'not configured') ? 'unconfigured' : 'error';
            $ulamadataMsg = $e->getMessage();
        }

        $vtpassAdapter = new VtpassAdapter();
        $vtpassBal = 0.00;
        $vtpassLatency = 0;
        $vtpassStatus = 'error';
        $vtpassMsg = '';
        try {
            $vBal = $vtpassAdapter->checkBalance();
            $vtpassBal = (float)($vBal['balance'] ?? 0);
            $vtpassLatency = (int)($vBal['latency_ms'] ?? 0);
            $vtpassStatus = 'operational';
            $vtpassMsg = 'VTpass gateway active and authenticated';
        } catch (Throwable $e) {
            $vtpassStatus = str_contains(strtolower($e->getMessage()), 'not configured') ? 'unconfigured' : 'error';
            $vtpassMsg = $e->getMessage();
        }

        $providers = [
            [
                'id' => 'ulamadata',
                'name' => 'UlamaData Sovereign Gateway',
                'base_url' => 'https://www.ulamadata.ng',
                'is_primary' => ($activeProvider === 'ulamadata'),
                'balance' => $ulamadataBal,
                'currency' => 'NGN',
                'latency_ms' => $ulamadataLatency,
                'status' => $ulamadataStatus,
                'message' => $ulamadataMsg,
            ],
            [
                'id' => 'vtpass',
                'name' => 'VTpass Enterprise VTU',
                'base_url' => 'https://api-service.vtpass.com/api',
                'is_primary' => ($activeProvider === 'vtpass'),
                'balance' => $vtpassBal,
                'currency' => 'NGN',
                'latency_ms' => $vtpassLatency,
                'status' => $vtpassStatus,
                'message' => $vtpassMsg,
            ],
        ];

        $activeBal = ($activeProvider === 'vtpass') ? $vtpassBal : $ulamadataBal;
        $activeMsg = ($activeProvider === 'vtpass') ? $vtpassMsg : $ulamadataMsg;

        Response::success([
            'active_provider' => $activeProvider,
            'activeProvider' => $activeProvider,
            'airtime_discount_percent' => $airtimeDiscount,
            'wallet_balance' => $activeBal,
            'message' => $activeMsg,
            'providers' => $providers,
        ]);
    }

    // =========================================================================
    // ADMIN DATA BUNDLES PRICING, SYNC & ORDER MONITORING (STAGE 5 PHASE 1)
    // =========================================================================

    private function getDefaultDataMarkupPercent(): float
    {
        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "data_default_markup_percent"');
            if ($row && is_numeric($row['setting_value'])) {
                return max(0.0, (float)$row['setting_value']);
            }
        } catch (Throwable) {
        }
        return 15.0;
    }

    private function computeSellingPrice(float $wholesaleCost, string $mode, ?float $fixedPrice, ?float $markupPercent, ?float $discountPercent, float $defaultMarkup): float
    {
        if ($mode === 'fixed' && $fixedPrice !== null && $fixedPrice >= 0) {
            return round($fixedPrice, 2);
        }
        if ($mode === 'markup_percent' && $markupPercent !== null) {
            return round(max(0.0, $wholesaleCost * (1 + ($markupPercent / 100))), 2);
        }
        if ($mode === 'discount_percent' && $discountPercent !== null) {
            $base = ($fixedPrice !== null && $fixedPrice > 0)
                ? $fixedPrice
                : round($wholesaleCost * (1 + ($defaultMarkup / 100)), 2);
            return round(max(0.0, $base * (1 - ($discountPercent / 100))), 2);
        }
        return round(max(0.0, $wholesaleCost * (1 + ($defaultMarkup / 100))), 2);
    }

    /**
     * GET /api/admin/telecom/plans
     */
    public function adminPlans(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();

        try {
            $liveCount = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM telecom_plans WHERE id LIKE "plan_ud_%"');
            if ((int)($liveCount['cnt'] ?? 0) === 0 && $this->adapter instanceof UlamaDataAdapter) {
                $this->adapter->syncLivePlans();
            }
        } catch (Throwable) {
        }

        $network = strtoupper(trim((string)$request->query('network', '')));
        $category = trim((string)$request->query('category', ''));

        $sql = 'SELECT id, provider_plan_id, network, network_id, name, size, plan_type, plan_type as type, validity, wholesale_cost, price, pricing_mode, fixed_price, markup_percent, discount_percent, admin_price_locked, is_active, sync_disabled, disabled_reason, provider_id, updated_at
                FROM telecom_plans
                WHERE (id LIKE "plan_ud_%" OR is_active = 1) ';
        $params = [];
        if ($network !== '' && $network !== 'ALL') {
            $sql .= 'AND network = :net ';
            $params['net'] = $network;
        }
        if ($category !== '' && $category !== 'ALL') {
            $sql .= 'AND plan_type = :cat ';
            $params['cat'] = $category;
        }
        $sql .= 'ORDER BY network ASC, plan_type ASC, wholesale_cost ASC';

        $rows = $this->db->fetchAll($sql, $params);
        $categoriesByNetwork = [];
        foreach ($rows as &$r) {
            $r['wholesale_cost'] = (float)$r['wholesale_cost'];
            $r['price'] = (float)$r['price'];
            $r['fixed_price'] = $r['fixed_price'] !== null ? (float)$r['fixed_price'] : null;
            $r['markup_percent'] = $r['markup_percent'] !== null ? (float)$r['markup_percent'] : null;
            $r['discount_percent'] = $r['discount_percent'] !== null ? (float)$r['discount_percent'] : null;
            $r['admin_price_locked'] = (bool)($r['admin_price_locked'] ?? false);
            $r['is_active'] = (bool)$r['is_active'];
            $r['enabled'] = $r['is_active'];
            $r['sync_disabled'] = (bool)($r['sync_disabled'] ?? false);
            $r['disabled_reason'] = $r['disabled_reason'] ?? null;
            $r['price_anomaly'] = $r['wholesale_cost'] >= 100000.0;
            $r['margin'] = round($r['price'] - $r['wholesale_cost'], 2);
            $r['margin_percent'] = $r['price'] > 0 ? round(($r['margin'] / $r['price']) * 100, 1) : 0;

            $net = (string)$r['network'];
            $cat = (string)$r['plan_type'];
            if (!isset($categoriesByNetwork[$net])) {
                $categoriesByNetwork[$net] = [];
            }
            if (!in_array($cat, $categoriesByNetwork[$net], true)) {
                $categoriesByNetwork[$net][] = $cat;
            }
        }

        Response::success([
            'plans' => $rows,
            'categories_by_network' => $categoriesByNetwork,
            'data_default_markup_percent' => $this->getDefaultDataMarkupPercent(),
            'airtime_discount_percent' => $this->getAirtimeDiscountPercent(),
            'active_provider' => $this->activeProviderId,
            'sync_meta' => $this->readSyncMeta('data_plans'),
        ]);
    }

    /**
     * PUT /api/admin/telecom/plans/:id
     */
    public function adminUpdatePlan(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $id = (string)$request->param('id', '');
        $plan = $this->db->fetchOne('SELECT * FROM telecom_plans WHERE id = :id', ['id' => $id]);
        if (!$plan) {
            Response::error('Data plan not found.', 404);
            return;
        }

        $wholesale = (float)$plan['wholesale_cost'];
        $defaultMarkup = $this->getDefaultDataMarkupPercent();
        $mode = strtolower(trim((string)($request->input('pricing_mode') ?? $plan['pricing_mode'] ?? 'fixed')));
        if (!in_array($mode, ['fixed', 'markup_percent', 'discount_percent', 'default_markup'], true)) {
            $mode = 'fixed';
        }

        $fixedPrice = $request->input('fixed_price') !== null && $request->input('fixed_price') !== ''
            ? (float)$request->input('fixed_price')
            : ($request->input('price') !== null && $mode === 'fixed' ? (float)$request->input('price') : ($plan['fixed_price'] !== null ? (float)$plan['fixed_price'] : null));

        $markupPercent = $request->input('markup_percent') !== null && $request->input('markup_percent') !== ''
            ? (float)$request->input('markup_percent')
            : ($plan['markup_percent'] !== null ? (float)$plan['markup_percent'] : null);

        $discountPercent = $request->input('discount_percent') !== null && $request->input('discount_percent') !== ''
            ? (float)$request->input('discount_percent')
            : ($plan['discount_percent'] !== null ? (float)$plan['discount_percent'] : null);

        $isActive = $request->input('is_active') !== null
            ? (filter_var($request->input('is_active'), FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (int)$plan['is_active'];

        if ($mode === 'fixed' && ($fixedPrice === null || $fixedPrice <= 0)) {
            Response::error('Fixed selling price must be greater than ₦0.', 422);
            return;
        }
        if ($mode === 'markup_percent' && ($markupPercent === null || $markupPercent < -50 || $markupPercent > 500)) {
            Response::error('Markup percentage must be between -50% and 500%.', 422);
            return;
        }
        if ($mode === 'discount_percent' && ($discountPercent === null || $discountPercent < 0 || $discountPercent > 90)) {
            Response::error('Discount percentage must be between 0% and 90%.', 422);
            return;
        }

        $computedPrice = $this->computeSellingPrice($wholesale, $mode, $fixedPrice, $markupPercent, $discountPercent, $defaultMarkup);
        if ($isActive && $wholesale > 0 && $computedPrice < $wholesale) {
            $loss = round($wholesale - $computedPrice, 2);
            if ($this->safeguard()->findActiveException('telecom_plan', $id, $computedPrice, $loss) === null) {
                Response::error(
                    sprintf(
                        'Cannot save active selling price ₦%.2f below wholesale cost ₦%.2f (loss ₦%.2f). Approve a promotional subsidy exception first or adjust pricing.',
                        $computedPrice,
                        $wholesale,
                        $loss
                    ),
                    409
                );
                return;
            }
        }
        $locked = ($mode !== 'default_markup') ? 1 : 0;
        $disabledReason = $isActive ? ($wholesale >= 100000.0 ? 'admin_override' : null) : 'admin_disabled';

        $this->db->execute(
            'UPDATE telecom_plans
             SET price = :price,
                 pricing_mode = :mode,
                 fixed_price = :fp,
                 markup_percent = :mp,
                 discount_percent = :dp,
                 admin_price_locked = :locked,
                 is_active = :active,
                 sync_disabled = 0,
                 disabled_reason = :dres,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'price' => $computedPrice,
                'mode' => $mode,
                'fp' => $fixedPrice,
                'mp' => $markupPercent,
                'dp' => $discountPercent,
                'locked' => $locked,
                'active' => $isActive,
                'dres' => $disabledReason,
                'id' => $id,
            ]
        );

        $updated = $this->db->fetchOne('SELECT * FROM telecom_plans WHERE id = :id', ['id' => $id]);
        $updated['wholesale_cost'] = (float)$updated['wholesale_cost'];
        $updated['price'] = (float)$updated['price'];
        $updated['fixed_price'] = $updated['fixed_price'] !== null ? (float)$updated['fixed_price'] : null;
        $updated['markup_percent'] = $updated['markup_percent'] !== null ? (float)$updated['markup_percent'] : null;
        $updated['discount_percent'] = $updated['discount_percent'] !== null ? (float)$updated['discount_percent'] : null;
        $updated['admin_price_locked'] = (bool)$updated['admin_price_locked'];
        $updated['is_active'] = (bool)$updated['is_active'];
        $updated['margin'] = round($updated['price'] - $updated['wholesale_cost'], 2);

        $diff = AdminAuditService::buildDiff($plan, $updated, ['price', 'pricing_mode', 'fixed_price', 'markup_percent', 'discount_percent', 'admin_price_locked', 'is_active']);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_TELECOM_PLAN_UPDATED',
            'telecom_plan',
            $id,
            [
                'network' => $plan['network'] ?? null,
                'name' => $plan['name'] ?? null,
                'wholesale_cost' => $wholesale,
                'previous_value' => $diff['previous_value'],
                'new_value' => $diff['new_value'],
                'changed_fields' => $diff['changed_fields'],
            ],
            'success',
            $request
        );

        Response::success(['plan' => $updated], 'Data plan pricing updated successfully.');
    }

    /**
     * POST /api/admin/telecom/plans/bulk-pricing
     */
    public function adminBulkPlanPricing(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();

        $network = strtoupper(trim((string)$request->input('network', 'ALL')));
        $category = trim((string)$request->input('category', 'ALL'));
        $mode = strtolower(trim((string)$request->input('pricing_mode', 'markup_percent')));
        $value = (float)$request->input('value', 0);
        $skipFixedOverrides = filter_var($request->input('skip_fixed_overrides', true), FILTER_VALIDATE_BOOLEAN);
        $prevDefaultMarkup = $this->getDefaultDataMarkupPercent();

        if ($request->input('data_default_markup_percent') !== null) {
            $defVal = max(0.0, min(500.0, (float)$request->input('data_default_markup_percent')));
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                 VALUES ("set_data_default_markup", "data_default_markup_percent", :v, "pricing", "Default data plan markup percentage")
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                ['v' => (string)$defVal, 'v2' => (string)$defVal]
            );
        }

        $sql = 'SELECT * FROM telecom_plans WHERE id LIKE "plan_ud_%" ';
        $params = [];
        if ($network !== '' && $network !== 'ALL') {
            $sql .= 'AND network = :net ';
            $params['net'] = $network;
        }
        if ($category !== '' && $category !== 'ALL') {
            $sql .= 'AND plan_type = :cat ';
            $params['cat'] = $category;
        }

        $plans = $this->db->fetchAll($sql, $params);
        $defaultMarkup = $this->getDefaultDataMarkupPercent();
        $updatedCount = 0;
        $skippedFixed = 0;

        foreach ($plans as $plan) {
            if ($skipFixedOverrides && ($plan['pricing_mode'] ?? '') === 'fixed') {
                $skippedFixed++;
                continue;
            }
            $wholesale = (float)$plan['wholesale_cost'];
            if ($mode === 'markup_percent') {
                $newPrice = $this->computeSellingPrice($wholesale, 'markup_percent', null, $value, null, $defaultMarkup);
                $this->db->execute(
                    'UPDATE telecom_plans SET price = :p, pricing_mode = "markup_percent", markup_percent = :mp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'mp' => $value, 'id' => $plan['id']]
                );
            } elseif ($mode === 'discount_percent') {
                $base = ($plan['fixed_price'] !== null && (float)$plan['fixed_price'] > 0) ? (float)$plan['fixed_price'] : null;
                $newPrice = $this->computeSellingPrice($wholesale, 'discount_percent', $base, null, $value, $defaultMarkup);
                $this->db->execute(
                    'UPDATE telecom_plans SET price = :p, pricing_mode = "discount_percent", discount_percent = :dp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'dp' => $value, 'id' => $plan['id']]
                );
            } elseif ($mode === 'default_markup') {
                $newPrice = $this->computeSellingPrice($wholesale, 'default_markup', null, null, null, $defaultMarkup);
                $this->db->execute(
                    'UPDATE telecom_plans SET price = :p, pricing_mode = "default_markup", fixed_price = NULL, markup_percent = NULL, discount_percent = NULL, admin_price_locked = 0, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'id' => $plan['id']]
                );
            }
            $updatedCount++;
        }

        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_TELECOM_PLANS_BULK_PRICING',
            'telecom_plans',
            $network . ':' . $category,
            [
                'network' => $network,
                'category' => $category,
                'pricing_mode' => $mode,
                'value' => $value,
                'skip_fixed_overrides' => $skipFixedOverrides,
                'updated_count' => $updatedCount,
                'skipped_fixed' => $skippedFixed,
                'previous_value' => ['data_default_markup_percent' => $prevDefaultMarkup],
                'new_value' => ['data_default_markup_percent' => $defaultMarkup, 'pricing_mode' => $mode, 'value' => $value],
            ],
            'success',
            $request
        );

        Response::success([
            'updated_count' => $updatedCount,
            'skipped_fixed' => $skippedFixed,
            'data_default_markup_percent' => $defaultMarkup,
        ], "Updated pricing for {$updatedCount} data plans" . ($skippedFixed > 0 ? " (preserved {$skippedFixed} fixed-price overrides)." : '.'));
    }

    /**
     * PUT /api/admin/telecom/category-status
     */
    public function adminToggleCategory(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $network = strtoupper(trim((string)$request->input('network', '')));
        $category = trim((string)$request->input('category', ''));
        $isActive = filter_var($request->input('is_active', true), FILTER_VALIDATE_BOOLEAN) ? 1 : 0;

        if ($network === '' || $category === '') {
            Response::error('Network and category are required.', 422);
            return;
        }

        $this->db->execute(
            'UPDATE telecom_plans SET is_active = :active, sync_disabled = 0, disabled_reason = :dres, updated_at = NOW() WHERE network = :net AND plan_type = :cat AND id LIKE "plan_ud_%"',
            ['active' => $isActive, 'dres' => $isActive ? null : 'admin_disabled', 'net' => $network, 'cat' => $category]
        );

        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_TELECOM_CATEGORY_TOGGLED',
            'telecom_category',
            $network . ':' . $category,
            ['network' => $network, 'category' => $category, 'new_value' => ['is_active' => (bool)$isActive]],
            'success',
            $request
        );

        Response::success(['network' => $network, 'category' => $category, 'is_active' => (bool)$isActive], "Category {$category} ({$network}) updated.");
    }

    /**
     * GET /api/admin/telecom/orders
     */
    public function adminOrders(Request $request): void
    {
        $this->ensureDataSchema();
        Auth::requirePermission($request, 'services');
        $limit = min(200, max(1, (int)$request->query('limit', 50)));
        $service = trim((string)$request->query('service', ''));
        $status = trim((string)$request->query('status', ''));

        $sql = 'SELECT o.id, o.user_id, u.full_name as customer_name, u.email as customer_email, o.service_type, o.network, o.phone, o.plan, o.amount, o.cost_price, o.profit, o.provider_id, o.provider_ref, o.status, o.normalized_status, o.provider_status, o.provider_response, o.cost_breakdown, o.metadata, o.created_at, o.updated_at
                FROM telecom_orders o
                LEFT JOIN users u ON u.id = o.user_id
                WHERE 1=1 ';
        $params = [];
        if ($service !== '' && $service !== 'all') {
            $sql .= 'AND o.service_type = :srv ';
            $params['srv'] = $service;
        } else {
            $sql .= 'AND o.service_type IN ("data", "airtime", "airtime_pin", "data_pin", "airtime_swap", "cable", "electricity", "exam", "bulksms") ';
        }
        if ($status !== '' && $status !== 'all') {
            $sql .= 'AND o.status = :st ';
            $params['st'] = $status;
        }
        $sql .= 'ORDER BY o.created_at DESC LIMIT ' . (int)$limit;

        $rows = $this->db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['amount'] = (float)$r['amount'];
            $r['cost_price'] = (float)$r['cost_price'];
            $r['profit'] = (float)$r['profit'];
            if (!empty($r['metadata']) && is_string($r['metadata'])) {
                $r['metadata'] = json_decode($r['metadata'], true);
            }
            if (is_array($r['metadata'])) {
                $r['metadata'] = $this->sanitizeTelecomMetadata($r['metadata']);
            }
            if (empty($r['normalized_status']) && strtolower((string)($r['status'] ?? '')) === 'failed' && is_array($r['metadata'] ?? null) && !empty($r['metadata']['refund_confirmed'])) {
                $r['normalized_status'] = StatusNormalizationService::STATUS_REFUNDED;
            }
            if (!empty($r['provider_response']) && is_string($r['provider_response'])) {
                $dec = json_decode($r['provider_response'], true);
                $r['provider_response'] = is_array($dec) ? ProviderResponseSanitizer::sanitizePayload($dec) : [];
            }
            $r['cost_breakdown'] = ProviderCostExtractor::buildOrderCostBreakdown($r, 'telecom');
            $r = StatusNormalizationService::attachStatusFields($r, 'telecom', $r, true);
            if (in_array((string)$r['service_type'], ['airtime_pin', 'data_pin'], true) && $r['status'] === 'successful') {
                $vCountRow = $this->db->fetchOne('SELECT COUNT(*) AS cnt FROM telecom_vouchers WHERE order_id = :oid', ['oid' => $r['id']]);
                $r['voucher_count'] = (int)($vCountRow['cnt'] ?? 0);
            } else {
                $r['voucher_count'] = 0;
            }
        }

        Response::success([
            'count' => count($rows),
            'orders' => $rows,
        ]);
    }

    // =========================================================================
    // STAGE 5 PHASE 2: ADMIN AIRTIME PIN & DATA PIN CATALOGUE & PRICING MANAGER
    // =========================================================================

    private function getDefaultPinMarkupPercent(): float
    {
        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "pin_default_markup_percent"');
            if ($row && is_numeric($row['setting_value'])) {
                return max(0.0, (float)$row['setting_value']);
            }
        } catch (Throwable) {
        }
        return 1.0;
    }

    /**
     * GET /api/admin/telecom/airtime-pins
     */
    public function adminAirtimePins(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();

        $forceRefresh = filter_var($request->query('refresh', false), FILTER_VALIDATE_BOOLEAN);
        $this->refreshAirtimePinsIfStale($forceRefresh);

        $network = strtoupper(trim((string)$request->query('network', '')));
        $sql = 'SELECT * FROM airtime_pin_denominations WHERE id LIKE "apin_ud_%" ';
        $params = [];
        if ($network !== '' && $network !== 'ALL') {
            $sql .= 'AND network = :net ';
            $params['net'] = $network;
        }
        $sql .= 'ORDER BY FIELD(network, "MTN", "AIRTEL", "GLO", "9MOBILE"), value ASC';

        $rows = $this->db->fetchAll($sql, $params);
        $out = [];
        $inStockCount = 0;
        foreach ($rows as $r) {
            $denomination = (float)$r['value'];
            $wholesale = (float)$r['wholesale_cost'];
            $selling = (float)$r['price'];
            $profit = round($selling - $wholesale, 2);
            $priceAnomaly = $denomination > 0 && $wholesale > 0 && $wholesale < ($denomination * 0.70);
            $availStock = max(0, (int)($r['available_stock'] ?? 0));
            if ($availStock > 0 && !empty($r['is_active'])) {
                $inStockCount++;
            }
            $out[] = [
                'id' => (string)$r['id'],
                'provider_plan_id' => (int)($r['provider_plan_id'] ?? 0),
                'network' => strtoupper((string)$r['network']),
                'network_id' => (int)($r['network_id'] ?? 0),
                'denomination' => $denomination,
                'wholesale_cost' => $wholesale,
                'api_discount' => (float)($r['api_discount'] ?? 0),
                'available_stock' => $availStock,
                'in_stock' => $availStock > 0,
                'max_quantity' => max(1, (int)($r['max_quantity'] ?? 50)),
                'price' => $selling,
                'selling_price' => $selling,
                'pricing_mode' => (string)($r['pricing_mode'] ?? 'default_markup'),
                'fixed_price' => $r['fixed_price'] !== null ? (float)$r['fixed_price'] : null,
                'markup_percent' => $r['markup_percent'] !== null ? (float)$r['markup_percent'] : null,
                'discount_percent' => $r['discount_percent'] !== null ? (float)$r['discount_percent'] : null,
                'admin_price_locked' => (bool)($r['admin_price_locked'] ?? false),
                'profit' => $profit,
                'margin_percent' => $selling > 0 ? round(($profit / $selling) * 100, 2) : 0.0,
                'price_anomaly' => $priceAnomaly,
                'is_active' => (bool)$r['is_active'],
                'enabled' => (bool)$r['is_active'],
                'sync_disabled' => (bool)($r['sync_disabled'] ?? false),
                'disabled_reason' => $r['disabled_reason'] ?? null,
                'updated_at' => $r['updated_at'] ?? null,
            ];
        }

        Response::success([
            'denominations' => $out,
            'in_stock_count' => $inStockCount,
            'pin_default_markup_percent' => $this->getDefaultPinMarkupPercent(),
            'active_provider' => $this->activeProviderId,
            'sync_meta' => $this->readSyncMeta('airtime_pins'),
        ]);
    }

    /**
     * POST /api/admin/telecom/airtime-pins/sync
     */
    public function adminSyncAirtimePins(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $recalculateUnlocked = filter_var($request->input('recalculate_unlocked', false), FILTER_VALIDATE_BOOLEAN);

        $adapter = $this->adapter instanceof UlamaDataAdapter ? $this->adapter : new UlamaDataAdapter();
        try {
            $syncRes = $adapter->syncAirtimePinCatalogue($recalculateUnlocked);
            AdminAuditService::record(
                $this->db,
                $admin,
                'ADMIN_AIRTIME_PINS_SYNCED',
                'airtime_pin_denominations',
                'ulamadata',
                [
                    'recalculate_unlocked' => $recalculateUnlocked,
                    'synced_count' => (int)($syncRes['synced_count'] ?? 0),
                    'preserved_overrides' => (int)($syncRes['preserved_overrides'] ?? 0),
                ],
                'success',
                $request
            );
            Response::success($syncRes, "Synced {$syncRes['synced_count']} Airtime PIN denominations from Ulamadata (preserved {$syncRes['preserved_overrides']} admin-locked prices).");
        } catch (Throwable $e) {
            Security::logPrivateError('AdminSyncAirtimePins', $e);
            AdminAuditService::record(
                $this->db,
                $admin,
                'ADMIN_AIRTIME_PINS_SYNC_FAILED',
                'airtime_pin_denominations',
                'ulamadata',
                ['error' => $e->getMessage()],
                'failed',
                $request
            );
            Response::error('Failed to sync Airtime PIN catalogue: ' . Security::sanitizeCustomerError($e->getMessage(), 'Provider unavailable.'), 502);
        }
    }

    /**
     * PUT /api/admin/telecom/airtime-pins/:id
     */
    public function adminUpdateAirtimePin(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $id = (string)$request->param('id', '');
        $row = $this->db->fetchOne('SELECT * FROM airtime_pin_denominations WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::error('Airtime PIN denomination not found.', 404);
            return;
        }

        $wholesale = (float)$row['wholesale_cost'];
        $defaultMarkup = $this->getDefaultPinMarkupPercent();
        $mode = strtolower(trim((string)($request->input('pricing_mode') ?? $row['pricing_mode'] ?? 'fixed')));
        if (!in_array($mode, ['fixed', 'markup_percent', 'discount_percent', 'default_markup'], true)) {
            $mode = 'fixed';
        }

        $fixedPrice = $request->input('fixed_price') !== null && $request->input('fixed_price') !== ''
            ? (float)$request->input('fixed_price')
            : ($request->input('price') !== null && $mode === 'fixed' ? (float)$request->input('price') : ($row['fixed_price'] !== null ? (float)$row['fixed_price'] : null));

        $markupPercent = $request->input('markup_percent') !== null && $request->input('markup_percent') !== ''
            ? (float)$request->input('markup_percent')
            : ($row['markup_percent'] !== null ? (float)$row['markup_percent'] : null);

        $discountPercent = $request->input('discount_percent') !== null && $request->input('discount_percent') !== ''
            ? (float)$request->input('discount_percent')
            : ($row['discount_percent'] !== null ? (float)$row['discount_percent'] : null);

        $maxQty = $request->input('max_quantity') !== null && $request->input('max_quantity') !== ''
            ? max(1, min(500, (int)$request->input('max_quantity')))
            : max(1, (int)($row['max_quantity'] ?? 50));

        $isActive = $request->input('is_active') !== null
            ? (filter_var($request->input('is_active'), FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (int)$row['is_active'];

        if ($mode === 'fixed' && ($fixedPrice === null || $fixedPrice <= 0)) {
            Response::error('Fixed selling price must be greater than ₦0.', 422);
            return;
        }
        if ($mode === 'markup_percent' && ($markupPercent === null || $markupPercent < -50 || $markupPercent > 500)) {
            Response::error('Markup percentage must be between -50% and 500%.', 422);
            return;
        }
        if ($mode === 'discount_percent' && ($discountPercent === null || $discountPercent < 0 || $discountPercent > 90)) {
            Response::error('Discount percentage must be between 0% and 90%.', 422);
            return;
        }

        $computedPrice = $this->computeSellingPrice($wholesale, $mode, $fixedPrice, $markupPercent, $discountPercent, $defaultMarkup);
        $allowBelowCost = filter_var($request->input('allow_below_cost', false), FILTER_VALIDATE_BOOLEAN);
        $reason = trim((string)$request->input('reason', ''));
        if ($isActive === 1 && $computedPrice <= 0) {
            Response::error('Cannot activate an Airtime PIN denomination with selling price ₦0.00.', 422);
            return;
        }
        if ($isActive === 1 && $wholesale > 0 && $computedPrice < $wholesale) {
            $loss = round($wholesale - $computedPrice, 2);
            if ($this->safeguard()->findActiveException('airtime_pin', $id, $computedPrice, $loss) === null) {
                if (($admin['role'] ?? '') !== 'superadmin' || !$allowBelowCost || mb_strlen($reason) < 5) {
                    Response::error(
                        'Selling price (₦' . number_format($computedPrice, 2) . ') is below wholesale cost (₦' . number_format($wholesale, 2) . '). Super Admin override requires allow_below_cost=true and a reason (min 5 chars).',
                        422
                    );
                    return;
                }
            }
        }
        $locked = ($mode !== 'default_markup') ? 1 : 0;
        $denomVal = (float)$row['value'];
        $hasAnomaly = $denomVal > 0 && $wholesale > 0 && $wholesale < ($denomVal * 0.70);
        $disabledReason = $isActive ? ($hasAnomaly ? 'admin_override' : null) : 'admin_disabled';

        $this->db->execute(
            'UPDATE airtime_pin_denominations
             SET price = :price,
                 pricing_mode = :mode,
                 fixed_price = :fp,
                 markup_percent = :mp,
                 discount_percent = :dp,
                 admin_price_locked = :locked,
                 max_quantity = :mq,
                 is_active = :active,
                 sync_disabled = 0,
                 disabled_reason = :dres,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'price' => $computedPrice,
                'mode' => $mode,
                'fp' => $fixedPrice,
                'mp' => $markupPercent,
                'dp' => $discountPercent,
                'locked' => $locked,
                'mq' => $maxQty,
                'active' => $isActive,
                'dres' => $disabledReason,
                'id' => $id,
            ]
        );

        $updated = $this->db->fetchOne('SELECT * FROM airtime_pin_denominations WHERE id = :id', ['id' => $id]);
        $denomination = (float)$updated['value'];
        $wcost = (float)$updated['wholesale_cost'];
        $selling = (float)$updated['price'];
        $profit = round($selling - $wcost, 2);

        $diff = AdminAuditService::buildDiff($row, $updated, ['price', 'pricing_mode', 'fixed_price', 'markup_percent', 'discount_percent', 'max_quantity', 'is_active']);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_AIRTIME_PIN_UPDATED',
            'airtime_pin_denomination',
            $id,
            [
                'network' => $updated['network'] ?? null,
                'denomination' => $denomination,
                'previous_value' => $diff['previous_value'],
                'new_value' => $diff['new_value'],
                'changed_fields' => $diff['changed_fields'],
            ],
            'success',
            $request
        );

        Response::success([
            'denomination' => [
                'id' => (string)$updated['id'],
                'provider_plan_id' => (int)($updated['provider_plan_id'] ?? 0),
                'network' => strtoupper((string)$updated['network']),
                'denomination' => $denomination,
                'wholesale_cost' => $wcost,
                'api_discount' => (float)($updated['api_discount'] ?? 0),
                'available_stock' => max(0, (int)($updated['available_stock'] ?? 0)),
                'in_stock' => ((int)($updated['available_stock'] ?? 0)) > 0,
                'max_quantity' => max(1, (int)($updated['max_quantity'] ?? 50)),
                'price' => $selling,
                'selling_price' => $selling,
                'pricing_mode' => (string)$updated['pricing_mode'],
                'fixed_price' => $updated['fixed_price'] !== null ? (float)$updated['fixed_price'] : null,
                'markup_percent' => $updated['markup_percent'] !== null ? (float)$updated['markup_percent'] : null,
                'discount_percent' => $updated['discount_percent'] !== null ? (float)$updated['discount_percent'] : null,
                'admin_price_locked' => (bool)$updated['admin_price_locked'],
                'profit' => $profit,
                'margin_percent' => $selling > 0 ? round(($profit / $selling) * 100, 2) : 0.0,
                'price_anomaly' => $denomination > 0 && $wcost > 0 && $wcost < ($denomination * 0.70),
                'is_active' => (bool)$updated['is_active'],
                'enabled' => (bool)$updated['is_active'],
            ],
        ], 'Airtime PIN denomination updated successfully.');
    }

    /**
     * POST /api/admin/telecom/airtime-pins/bulk-pricing
     */
    public function adminBulkAirtimePinPricing(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();

        $network = strtoupper(trim((string)$request->input('network', 'ALL')));
        $mode = strtolower(trim((string)$request->input('pricing_mode', 'markup_percent')));
        $value = (float)$request->input('value', 1.0);
        $skipFixedOverrides = filter_var($request->input('skip_fixed_overrides', true), FILTER_VALIDATE_BOOLEAN);
        $prevPinMarkup = $this->getDefaultPinMarkupPercent();

        if ($request->input('pin_default_markup_percent') !== null) {
            $defVal = max(0.0, min(500.0, (float)$request->input('pin_default_markup_percent')));
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                 VALUES ("set_pin_default_markup", "pin_default_markup_percent", :v, "pricing", "Default PIN markup percentage")
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                ['v' => (string)$defVal, 'v2' => (string)$defVal]
            );
        }

        $sql = 'SELECT * FROM airtime_pin_denominations WHERE id LIKE "apin_ud_%" ';
        $params = [];
        if ($network !== '' && $network !== 'ALL') {
            $sql .= 'AND network = :net ';
            $params['net'] = $network;
        }

        $rows = $this->db->fetchAll($sql, $params);
        $defaultMarkup = $this->getDefaultPinMarkupPercent();
        $updatedCount = 0;
        $skippedFixed = 0;

        foreach ($rows as $row) {
            if ($skipFixedOverrides && ($row['pricing_mode'] ?? '') === 'fixed') {
                $skippedFixed++;
                continue;
            }
            $wholesale = (float)$row['wholesale_cost'];
            if ($mode === 'markup_percent') {
                $newPrice = $this->computeSellingPrice($wholesale, 'markup_percent', null, $value, null, $defaultMarkup);
                $this->db->execute(
                    'UPDATE airtime_pin_denominations SET price = :p, pricing_mode = "markup_percent", markup_percent = :mp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'mp' => $value, 'id' => $row['id']]
                );
            } elseif ($mode === 'discount_percent') {
                $base = ($row['fixed_price'] !== null && (float)$row['fixed_price'] > 0) ? (float)$row['fixed_price'] : null;
                $newPrice = $this->computeSellingPrice($wholesale, 'discount_percent', $base, null, $value, $defaultMarkup);
                $this->db->execute(
                    'UPDATE airtime_pin_denominations SET price = :p, pricing_mode = "discount_percent", discount_percent = :dp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'dp' => $value, 'id' => $row['id']]
                );
            } elseif ($mode === 'default_markup') {
                $newPrice = $this->computeSellingPrice($wholesale, 'default_markup', null, null, null, $defaultMarkup);
                $this->db->execute(
                    'UPDATE airtime_pin_denominations SET price = :p, pricing_mode = "default_markup", fixed_price = NULL, markup_percent = NULL, discount_percent = NULL, admin_price_locked = 0, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'id' => $row['id']]
                );
            }
            $updatedCount++;
        }

        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_AIRTIME_PINS_BULK_PRICING',
            'airtime_pin_denominations',
            $network,
            [
                'network' => $network,
                'pricing_mode' => $mode,
                'value' => $value,
                'updated_count' => $updatedCount,
                'skipped_fixed' => $skippedFixed,
                'previous_value' => ['pin_default_markup_percent' => $prevPinMarkup],
                'new_value' => ['pin_default_markup_percent' => $defaultMarkup, 'pricing_mode' => $mode, 'value' => $value],
            ],
            'success',
            $request
        );

        Response::success([
            'updated_count' => $updatedCount,
            'skipped_fixed' => $skippedFixed,
            'pin_default_markup_percent' => $defaultMarkup,
        ], "Updated pricing for {$updatedCount} Airtime PIN denominations" . ($skippedFixed > 0 ? " (preserved {$skippedFixed} fixed-price overrides)." : '.'));
    }

    /**
     * GET /api/admin/telecom/data-pins
     */
    public function adminDataPins(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();

        $network = strtoupper(trim((string)$request->query('network', '')));
        $sql = 'SELECT * FROM data_pin_denominations WHERE provider_plan_id IS NOT NULL AND provider_plan_id > 0 ';
        $params = [];
        if ($network !== '' && $network !== 'ALL') {
            $sql .= 'AND network = :net ';
            $params['net'] = $network;
        }
        $sql .= 'ORDER BY FIELD(network, "MTN", "AIRTEL", "GLO", "9MOBILE"), wholesale_cost ASC';

        $rows = $this->db->fetchAll($sql, $params);
        $out = [];
        foreach ($rows as $r) {
            $wholesale = (float)$r['wholesale_cost'];
            $selling = (float)$r['price'];
            $profit = round($selling - $wholesale, 2);
            $out[] = [
                'id' => (string)$r['id'],
                'provider_plan_id' => (int)$r['provider_plan_id'],
                'network' => strtoupper((string)$r['network']),
                'network_id' => (int)($r['network_id'] ?? 0),
                'size' => (string)$r['size'],
                'plan_name' => (string)$r['name'],
                'name' => (string)$r['name'],
                'validity' => (string)($r['validity'] ?? '30 Days'),
                'wholesale_cost' => $wholesale,
                'available_stock' => max(0, (int)($r['available_stock'] ?? 0)),
                'in_stock' => ((int)($r['available_stock'] ?? 0)) > 0,
                'max_quantity' => max(1, (int)($r['max_quantity'] ?? 50)),
                'price' => $selling,
                'selling_price' => $selling,
                'pricing_mode' => (string)($r['pricing_mode'] ?? 'default_markup'),
                'fixed_price' => $r['fixed_price'] !== null ? (float)$r['fixed_price'] : null,
                'markup_percent' => $r['markup_percent'] !== null ? (float)$r['markup_percent'] : null,
                'discount_percent' => $r['discount_percent'] !== null ? (float)$r['discount_percent'] : null,
                'admin_price_locked' => (bool)($r['admin_price_locked'] ?? false),
                'profit' => $profit,
                'margin_percent' => $selling > 0 ? round(($profit / $selling) * 100, 2) : 0.0,
                'is_active' => (bool)$r['is_active'],
                'enabled' => (bool)$r['is_active'],
                'sync_disabled' => (bool)($r['sync_disabled'] ?? false),
                'disabled_reason' => $r['disabled_reason'] ?? null,
                'updated_at' => $r['updated_at'] ?? null,
            ];
        }

        Response::success([
            'denominations' => $out,
            'pin_default_markup_percent' => $this->getDefaultPinMarkupPercent(),
            'active_provider' => $this->activeProviderId,
            'sync_meta' => $this->readSyncMeta('data_pins'),
            'catalogue_status' => count($out) === 0
                ? 'Awaiting confirmed Ulamadata Data PIN plan IDs and pricing (Data PIN endpoint /api/data_card uses separate confirmed data_plan IDs, never /api/data_plans).'
                : 'available',
        ]);
    }

    /**
     * POST /api/admin/telecom/data-pins/sync
     */
    public function adminSyncDataPins(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $recalc = filter_var($request->input('recalculate_unlocked', false), FILTER_VALIDATE_BOOLEAN);
        $adapter = $this->adapter instanceof UlamaDataAdapter ? $this->adapter : new UlamaDataAdapter();
        try {
            $syncRes = $adapter->syncDataPinCatalogue($recalc);
            AdminAuditService::record(
                $this->db,
                $admin,
                !empty($syncRes['catalogue_supported']) ? 'ADMIN_DATA_PINS_SYNCED' : 'ADMIN_DATA_PINS_SYNC_UNSUPPORTED',
                'data_pin_denominations',
                'ulamadata',
                [
                    'catalogue_supported' => (bool)($syncRes['catalogue_supported'] ?? false),
                    'synced_count' => (int)($syncRes['synced_count'] ?? 0),
                    'confirmed_count' => (int)($syncRes['confirmed_count'] ?? 0),
                    'error_detail' => $syncRes['error_detail'] ?? null,
                ],
                'success',
                $request
            );
            $msg = !empty($syncRes['catalogue_supported'])
                ? "Synced {$syncRes['synced_count']} Data PIN plans from Ulamadata."
                : 'Ulamadata Data PIN GET catalogue endpoint is not exposed upstream; existing confirmed plans preserved. Add confirmed Ulamadata data_plan IDs below.';
            Response::success($syncRes, $msg);
        } catch (Throwable $e) {
            Security::logPrivateError('AdminSyncDataPins', $e);
            Response::error('Failed to probe Ulamadata Data PIN catalogue: ' . Security::sanitizeCustomerError($e->getMessage(), 'Provider unavailable.'), 502);
        }
    }

    /**
     * PUT /api/admin/telecom/data-pins/:id
     */
    public function adminUpdateDataPin(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $id = (string)$request->param('id', '');
        $row = $this->db->fetchOne('SELECT * FROM data_pin_denominations WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::error('Data PIN plan not found.', 404);
            return;
        }

        $wholesale = ($request->input('wholesale_cost') !== null && $request->input('wholesale_cost') !== '' && is_numeric($request->input('wholesale_cost')))
            ? max(0.0, round((float)$request->input('wholesale_cost'), 2))
            : (float)$row['wholesale_cost'];
        $defaultMarkup = $this->getDefaultPinMarkupPercent();
        $mode = strtolower(trim((string)($request->input('pricing_mode') ?? $row['pricing_mode'] ?? 'fixed')));
        if (!in_array($mode, ['fixed', 'markup_percent', 'discount_percent', 'default_markup'], true)) {
            $mode = 'fixed';
        }

        $fixedPrice = $request->input('fixed_price') !== null && $request->input('fixed_price') !== ''
            ? (float)$request->input('fixed_price')
            : ($request->input('price') !== null && $mode === 'fixed' ? (float)$request->input('price') : ($row['fixed_price'] !== null ? (float)$row['fixed_price'] : null));

        $markupPercent = $request->input('markup_percent') !== null && $request->input('markup_percent') !== ''
            ? (float)$request->input('markup_percent')
            : ($row['markup_percent'] !== null ? (float)$row['markup_percent'] : null);

        $discountPercent = $request->input('discount_percent') !== null && $request->input('discount_percent') !== ''
            ? (float)$request->input('discount_percent')
            : ($row['discount_percent'] !== null ? (float)$row['discount_percent'] : null);

        $maxQty = $request->input('max_quantity') !== null && $request->input('max_quantity') !== ''
            ? max(1, min(500, (int)$request->input('max_quantity')))
            : max(1, (int)($row['max_quantity'] ?? 50));

        $availStock = $request->input('available_stock') !== null && $request->input('available_stock') !== ''
            ? max(0, (int)$request->input('available_stock'))
            : max(0, (int)($row['available_stock'] ?? 0));

        $name = $request->input('name') !== null && trim((string)$request->input('name')) !== ''
            ? mb_substr(trim((string)$request->input('name')), 0, 145)
            : (string)$row['name'];
        $size = $request->input('size') !== null && trim((string)$request->input('size')) !== ''
            ? mb_substr(trim((string)$request->input('size')), 0, 48)
            : (string)$row['size'];
        $validity = $request->input('validity') !== null && trim((string)$request->input('validity')) !== ''
            ? mb_substr(trim((string)$request->input('validity')), 0, 48)
            : (string)($row['validity'] ?? '30 Days');

        $isActive = $request->input('is_active') !== null
            ? (filter_var($request->input('is_active'), FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : (int)$row['is_active'];

        $computedPrice = $this->computeSellingPrice($wholesale, $mode, $fixedPrice, $markupPercent, $discountPercent, $defaultMarkup);
        $locked = ($mode !== 'default_markup') ? 1 : 0;
        $disabledReason = $isActive ? null : 'admin_disabled';

        $this->db->execute(
            'UPDATE data_pin_denominations
             SET name = :name,
                 size = :size,
                 validity = :val,
                 wholesale_cost = :wc,
                 available_stock = :avail,
                 price = :price,
                 pricing_mode = :mode,
                 fixed_price = :fp,
                 markup_percent = :mp,
                 discount_percent = :dp,
                 admin_price_locked = :locked,
                 max_quantity = :mq,
                 is_active = :active,
                 sync_disabled = 0,
                 disabled_reason = :dres,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'name' => $name,
                'size' => $size,
                'val' => $validity,
                'wc' => $wholesale,
                'avail' => $availStock,
                'price' => $computedPrice,
                'mode' => $mode,
                'fp' => $fixedPrice,
                'mp' => $markupPercent,
                'dp' => $discountPercent,
                'locked' => $locked,
                'mq' => $maxQty,
                'active' => $isActive,
                'dres' => $disabledReason,
                'id' => $id,
            ]
        );

        $updated = $this->db->fetchOne('SELECT * FROM data_pin_denominations WHERE id = :id', ['id' => $id]);
        $diff = AdminAuditService::buildDiff($row, $updated ?: [], ['wholesale_cost', 'available_stock', 'price', 'pricing_mode', 'fixed_price', 'markup_percent', 'discount_percent', 'max_quantity', 'is_active']);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_DATA_PIN_UPDATED',
            'data_pin_denomination',
            $id,
            [
                'network' => $row['network'] ?? null,
                'previous_value' => $diff['previous_value'],
                'new_value' => $diff['new_value'],
                'changed_fields' => $diff['changed_fields'],
            ],
            'success',
            $request
        );
        Response::success(['denomination' => $updated], 'Data PIN plan updated successfully.');
    }

    /**
     * POST /api/admin/telecom/data-pins/bulk-pricing
     */
    public function adminBulkDataPinPricing(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();

        $network = strtoupper(trim((string)$request->input('network', 'ALL')));
        $mode = strtolower(trim((string)$request->input('pricing_mode', 'markup_percent')));
        $value = (float)$request->input('value', 1.0);
        $skipFixedOverrides = filter_var($request->input('skip_fixed_overrides', true), FILTER_VALIDATE_BOOLEAN);

        $sql = 'SELECT * FROM data_pin_denominations WHERE provider_plan_id IS NOT NULL AND provider_plan_id > 0 ';
        $params = [];
        if ($network !== '' && $network !== 'ALL') {
            $sql .= 'AND network = :net ';
            $params['net'] = $network;
        }

        $rows = $this->db->fetchAll($sql, $params);
        $defaultMarkup = $this->getDefaultPinMarkupPercent();
        $updatedCount = 0;
        $skippedFixed = 0;

        foreach ($rows as $row) {
            if ($skipFixedOverrides && ($row['pricing_mode'] ?? '') === 'fixed') {
                $skippedFixed++;
                continue;
            }
            $wholesale = (float)$row['wholesale_cost'];
            if ($mode === 'markup_percent') {
                $newPrice = $this->computeSellingPrice($wholesale, 'markup_percent', null, $value, null, $defaultMarkup);
                $this->db->execute(
                    'UPDATE data_pin_denominations SET price = :p, pricing_mode = "markup_percent", markup_percent = :mp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'mp' => $value, 'id' => $row['id']]
                );
            } elseif ($mode === 'discount_percent') {
                $base = ($row['fixed_price'] !== null && (float)$row['fixed_price'] > 0) ? (float)$row['fixed_price'] : null;
                $newPrice = $this->computeSellingPrice($wholesale, 'discount_percent', $base, null, $value, $defaultMarkup);
                $this->db->execute(
                    'UPDATE data_pin_denominations SET price = :p, pricing_mode = "discount_percent", discount_percent = :dp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'dp' => $value, 'id' => $row['id']]
                );
            } elseif ($mode === 'default_markup') {
                $newPrice = $this->computeSellingPrice($wholesale, 'default_markup', null, null, null, $defaultMarkup);
                $this->db->execute(
                    'UPDATE data_pin_denominations SET price = :p, pricing_mode = "default_markup", fixed_price = NULL, markup_percent = NULL, discount_percent = NULL, admin_price_locked = 0, updated_at = NOW() WHERE id = :id',
                    ['p' => $newPrice, 'id' => $row['id']]
                );
            }
            $updatedCount++;
        }

        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_DATA_PINS_BULK_PRICING',
            'data_pin_denominations',
            $network,
            [
                'network' => $network,
                'pricing_mode' => $mode,
                'value' => $value,
                'updated_count' => $updatedCount,
                'skipped_fixed' => $skippedFixed,
            ],
            'success',
            $request
        );

        Response::success([
            'updated_count' => $updatedCount,
            'skipped_fixed' => $skippedFixed,
        ], "Updated pricing for {$updatedCount} Data PIN plans.");
    }

    /**
     * 24. POST /api/telecom/providers/switch (Admin only)
     */
    public function switchProvider(Request $request): void
    {
        $admin = Auth::requireRole($request, ['admin', 'superadmin']);
        $providerId = strtolower(trim((string)($request->input('providerId') ?? $request->input('provider_id', ''))));
        $prevProviderId = $this->activeProviderId;

        if (!in_array($providerId, ['ulamadata', 'vtpass'], true)) {
            AdminAuditService::record(
                $this->db,
                $admin,
                'ADMIN_TELECOM_PROVIDER_SWITCH_FAILED',
                'telecom_provider',
                $providerId ?: 'empty',
                ['previous_value' => $prevProviderId, 'new_value' => $providerId, 'reason' => 'Unsupported provider ID'],
                'rejected',
                $request
            );
            Response::error('Invalid telecom provider ID. Supported: ulamadata, vtpass.', 422);
            return;
        }

        $this->db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES ("set_active_telecom_provider", "active_telecom_provider", :pv, "telecom", "Active telecom provider")
             ON DUPLICATE KEY UPDATE setting_value = :pv2',
            ['pv' => $providerId, 'pv2' => $providerId]
        );

        try {
            $this->db->execute('UPDATE providers SET is_default = 0 WHERE provider_type = "telecom"');
            $this->db->execute('UPDATE providers SET is_default = 1, is_active = 1 WHERE id = :id', ['id' => $providerId]);
        } catch (Throwable) {
        }

        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_TELECOM_PROVIDER_SWITCHED',
            'telecom_provider',
            $providerId,
            [
                'previous_value' => ['active_telecom_provider' => $prevProviderId],
                'new_value' => ['active_telecom_provider' => $providerId],
            ],
            'success',
            $request
        );

        Response::success([
            'activeProvider' => $providerId,
            'active_provider' => $providerId,
        ], "Active telecom provider switched to {$providerId}.");
    }

    /**
     * 25. POST /api/telecom/webhook/vtpass
     */
    public function vtpassWebhook(Request $request): void
    {
        $this->ensureDataSchema();
        SchemaSync::syncSecurityAndReferralSchema($this->db);
        $raw = file_get_contents('php://input') ?: '';
        $auth = $this->verifyWebhookSecretHeader($request, $raw, 'vtpass', 'VTPASS_WEBHOOK_SECRET');
        $allowRequeryFallback = trim((string)(getenv('VTPASS_ALLOW_REQUERY_WEBHOOK') ?: ($_ENV['VTPASS_ALLOW_REQUERY_WEBHOOK'] ?? ''))) === '1';

        if (!$auth['authenticated'] && ($auth['configured'] || !$allowRequeryFallback)) {
            $reason = $auth['configured']
                ? 'Invalid VTpass webhook signature.'
                : 'VTpass webhook secret is not configured.';
            Security::logPrivateError('VtpassWebhookRejected', $reason, [
                'ip' => Security::resolveClientIp(),
                'configured' => $auth['configured'],
            ]);
            AdminAuditService::recordSecurityEvent(
                $this->db,
                $auth['configured'] ? 'VTPASS_WEBHOOK_INVALID_SIGNATURE' : 'VTPASS_WEBHOOK_SECRET_UNCONFIGURED',
                'webhook',
                'vtpass',
                [
                    'provider' => 'vtpass',
                    'configured' => (bool)$auth['configured'],
                    'allow_requery_fallback' => $allowRequeryFallback,
                ],
                'rejected',
                $request
            );
            Response::unauthorized($reason);
            return;
        }

        $payload = json_decode($raw ?: '{}', true) ?: [];
        $data = $payload['data'] ?? $payload;
        $tx = $data['content']['transactions'] ?? [];
        $ref = trim((string)($data['requestId'] ?? $tx['transactionId'] ?? $payload['request_id'] ?? ''));
        if ($ref === '') {
            Response::error('Missing transaction reference', 400);
            return;
        }

        $order = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE provider_ref = :ref OR id = :id LIMIT 1', ['ref' => $ref, 'id' => $ref]);
        if (!$order) {
            if (!$auth['authenticated']) {
                AdminAuditService::recordSecurityEvent(
                    $this->db,
                    'VTPASS_WEBHOOK_UNMATCHED_REJECTED',
                    'webhook',
                    $ref,
                    ['provider' => 'vtpass', 'reference' => $ref],
                    'rejected',
                    $request
                );
                Response::unauthorized('Webhook authentication failed.');
                return;
            }
            Response::success(['response' => 'success', 'status' => 'ignored', 'message' => 'Reference not found in local orders']);
            return;
        }

        // Unconditionally re-query VTpass /requery API for authoritative transaction state (prevents forged webhook refunds)
        $queryRef = (string)($order['provider_ref'] ?: $ref);
        try {
            $vtpass = new VtpassAdapter();
            $verified = $vtpass->queryTransaction($queryRef);
            $verifiedTx = $verified['content']['transactions'] ?? [];
            $st = strtolower((string)($verifiedTx['status'] ?? $verified['status'] ?? ''));
            if ($st === '') {
                AdminAuditService::recordSecurityEvent(
                    $this->db,
                    'VTPASS_WEBHOOK_REQUERY_EMPTY_REJECTED',
                    'telecom_order',
                    (string)$order['id'],
                    ['provider' => 'vtpass', 'reference' => $ref],
                    'rejected',
                    $request
                );
                Response::unauthorized('VTpass webhook verification failed: empty upstream status.');
                return;
            }
        } catch (Throwable $e) {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'VTPASS_WEBHOOK_REQUERY_FAILED_REJECTED',
                'telecom_order',
                (string)$order['id'],
                ['provider' => 'vtpass', 'reference' => $ref, 'error' => $e->getMessage()],
                'rejected',
                $request
            );
            Response::unauthorized('VTpass webhook verification failed: unable to verify transaction with VTpass.');
            return;
        }

        $isSuccess = in_array($st, ['delivered', 'successful', 'success'], true);
        $isFailed = in_array($st, ['failed', 'fail', 'error', 'reversed', 'refunded', 'rejected', 'declined', 'cancelled', 'canceled'], true);

        if (!$isSuccess && !$isFailed) {
            Response::success(['response' => 'success', 'status' => 'ignored', 'reference' => $ref]);
            return;
        }

        $deliveryKey = trim((string)(
            $request->header('x-delivery-id')
            ?? $request->header('x-webhook-id')
            ?? $request->header('x-event-id')
            ?? $payload['delivery_id']
            ?? $payload['event_id']
            ?? ''
        ));
        if ($deliveryKey === '') {
            $deliveryKey = 'sha256_' . hash('sha256', $raw !== '' ? $raw : ($ref . '|' . $st));
        }

        if (!$this->claimTelecomWebhookDelivery('vtpass', $deliveryKey, $ref, $st, $raw)) {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'VTPASS_WEBHOOK_REPLAY_IGNORED',
                'telecom_order',
                (string)$order['id'],
                ['provider' => 'vtpass', 'delivery_key' => $deliveryKey, 'reference' => $ref],
                'ignored',
                $request
            );
            Response::success(['response' => 'success', 'status' => 'already_processed', 'duplicate_delivery' => true]);
            return;
        }

        $outcome = $this->db->withTransaction(function (Database $db) use ($order, $verified, $st, $isSuccess, $isFailed) {
            $locked = $db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id FOR UPDATE', ['id' => $order['id']]);
            if (!$locked) {
                return ['state' => 'not_found', 'cost_price' => (float)($order['cost_price'] ?? 0)];
            }
            if ($locked['status'] === 'successful' && $isSuccess) {
                return ['state' => 'already_processed', 'cost_price' => (float)$locked['cost_price']];
            }
            if (in_array($locked['status'], ['failed', 'refunded'], true)) {
                return ['state' => 'already_terminal', 'cost_price' => (float)$locked['cost_price']];
            }

            $meta = !empty($locked['metadata']) && is_string($locked['metadata'])
                ? (json_decode($locked['metadata'], true) ?: [])
                : [];
            $extracted = $this->extractTelecomCostAndSanitize(
                'vtpass',
                ['raw' => $verified, 'provider_status' => $st],
                (float)$locked['cost_price'],
                (float)$locked['amount'],
                is_string($locked['provider_response'] ?? null) ? $locked['provider_response'] : null,
                'webhook'
            );
            $meta['cost_breakdown'] = $extracted['cost_breakdown'];
            $meta['webhook_at'] = date('c');

            if ($isSuccess) {
                $this->updateTelecomOrderOutcome(
                    $db,
                    (string)$locked['id'],
                    'successful',
                    StatusNormalizationService::STATUS_COMPLETED,
                    $extracted['profit'],
                    $meta,
                    null,
                    $extracted['cost_price'],
                    $extracted['provider_status'] ?? $st,
                    $extracted['provider_response'],
                    $extracted['cost_breakdown']
                );
                return ['state' => 'successful', 'cost_price' => $extracted['cost_price']];
            }

            if ($isFailed) {
                $refundCheck = $this->issueOrderRefund(
                    $locked,
                    'REFUND_VT_',
                    "Automated VTpass refund for {$locked['provider_ref']}"
                );
                if (!empty($refundCheck['blocked'])) {
                    $meta['refund_blocked'] = true;
                    $meta['refund_block_reason'] = $refundCheck['message'] ?? 'Original debit already reversed';
                } elseif (!empty($refundCheck['confirmed'])) {
                    $meta['refund_confirmed'] = true;
                    $meta['refund_reference'] = $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null);
                }
                $failNorm = !empty($refundCheck['confirmed'])
                    ? StatusNormalizationService::STATUS_REFUNDED
                    : StatusNormalizationService::STATUS_FAILED;
                $this->updateTelecomOrderOutcome(
                    $db,
                    (string)$locked['id'],
                    'failed',
                    $failNorm,
                    0.00,
                    $meta,
                    null,
                    null,
                    $extracted['provider_status'] ?? $st,
                    $extracted['provider_response'],
                    $extracted['cost_breakdown']
                );
                return [
                    'state' => !empty($refundCheck['confirmed']) && empty($refundCheck['already_refunded']) ? 'failed_refunded' : 'failed',
                    'cost_price' => (float)$locked['cost_price'],
                ];
            }

            return ['state' => 'noop', 'cost_price' => (float)$locked['cost_price']];
        });

        $outcomeState = is_array($outcome) ? (string)($outcome['state'] ?? 'noop') : (string)$outcome;
        $finalCostPrice = is_array($outcome) ? (float)($outcome['cost_price'] ?? $order['cost_price']) : (float)$order['cost_price'];

        if ($outcomeState === 'successful') {
            $this->triggerReferralReward((string)$order['user_id'], $this->mapTelecomReferralCategory((string)$order['service_type']), (string)$order['service_type'], 'TEL_' . $order['id'], (float)$order['amount'], $finalCostPrice);
            $freshOrder = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $order['id']]) ?: $order;
            $this->notifyTelecomOutcomeFromOrderRow($freshOrder, 'successful', (string)$ref);
        } elseif ($outcomeState === 'failed_refunded' || $outcomeState === 'failed') {
            if ($outcomeState === 'failed_refunded') {
                try {
                    (new ReferralEngineService($this->db))->reverseRewardsForSource('TEL_' . $order['id'], 'VTpass webhook failure refund');
                } catch (Throwable) {
                }
            }
            $freshOrder = $this->db->fetchOne('SELECT * FROM telecom_orders WHERE id = :id LIMIT 1', ['id' => $order['id']]) ?: $order;
            $this->notifyTelecomOutcomeFromOrderRow($freshOrder, 'failed', (string)$ref);
        }

        Response::success(['response' => 'success', 'status' => 'reconciled', 'outcome' => $outcomeState, 'reference' => $ref]);
    }

    // =========================================================================
    // TELECOM CONFIG, BILL CATALOG SYNC & ADMIN TELECOM MANAGEMENT ENDPOINTS
    // =========================================================================

    public function telecomConfig(Request $request): void
    {
        $this->ensureDataSchema();
        $bulkSms = self::readBulkSmsSettings($this->db);
        Response::success([
            'airtime_discount_percent' => $this->getAirtimeDiscountPercent(),
            'airtime_swap_enabled' => self::readAirtimeSwapEnabled($this->db),
            'bulksms' => [
                'enabled' => (bool)$bulkSms['enabled'],
                'unit_price' => (float)$bulkSms['unit_price'],
                'max_recipients' => (int)$bulkSms['max_recipients'],
                'default_sender' => (string)$bulkSms['default_sender'],
            ],
            'bulksms_unit_price' => (float)$bulkSms['unit_price'],
            'bulksms_sender_id' => (string)$bulkSms['default_sender'],
        ]);
    }

    public function smsReport(Request $request): void
    {
        Auth::requireAuth($request);
        $smsId = trim((string)($request->query('sms_id') ?? $request->query('reference', '')));
        if ($smsId === '') {
            Response::error('sms_id query parameter is required.', 422);
            return;
        }
        if ($this->adapter instanceof UlamaDataAdapter) {
            Response::success($this->adapter->getSmsReport($smsId));
            return;
        }
        Response::success(['available' => false, 'sms_id' => $smsId, 'status' => 'unavailable']);
    }

    public function adminCablePackages(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $rows = $this->db->fetchAll('SELECT * FROM cable_packages ORDER BY provider ASC, price ASC');
        foreach ($rows as &$r) {
            $r['price'] = (float)$r['price'];
            $r['wholesale_cost'] = (float)$r['wholesale_cost'];
            $r['is_active'] = (bool)$r['is_active'];
            $r['admin_price_locked'] = (bool)($r['admin_price_locked'] ?? false);
        }
        Response::success(['count' => count($rows), 'packages' => $rows]);
    }

    public function adminSyncCablePackages(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $recalc = filter_var($request->input('recalculate_unlocked', false), FILTER_VALIDATE_BOOLEAN);
        if (!($this->adapter instanceof UlamaDataAdapter) && !($this->adapter instanceof VtpassAdapter)) {
            Response::error('Active provider does not support live cable package sync.', 422);
            return;
        }
        $res = $this->adapter->syncCablePackages($recalc);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_CABLE_PACKAGES_SYNCED',
            'cable_packages',
            $this->activeProviderId,
            ['recalculate_unlocked' => $recalc, 'synced_count' => (int)($res['synced_count'] ?? 0), 'provider' => $this->activeProviderId],
            'success',
            $request
        );
        Response::success($res, 'Cable TV packages synced from ' . strtoupper($this->activeProviderId) . '.');
    }

    public function adminUpdateCablePackage(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $id = (string)$request->param('id', '');
        $row = $this->db->fetchOne('SELECT * FROM cable_packages WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::error('Cable package not found.', 404);
            return;
        }
        $price = $request->input('price');
        $isActive = $request->input('is_active');
        $reason = trim((string)$request->input('reason', ''));
        $allowBelowCost = filter_var($request->input('allow_below_cost', false), FILTER_VALIDATE_BOOLEAN);
        $wholesale = (float)($row['wholesale_cost'] ?? 0);
        $targetActive = $isActive !== null ? (filter_var($isActive, FILTER_VALIDATE_BOOLEAN) ? 1 : 0) : (int)$row['is_active'];
        $belowCostOverride = false;

        if ($price !== null && $price !== '') {
            if (($admin['role'] ?? '') !== 'superadmin') {
                Response::forbidden('Restricted action. Only Super Admin can modify cable package pricing.');
            }
            if (!is_numeric($price) || !is_finite((float)$price) || (float)$price < 0) {
                Response::error('Cable package price must be a finite non-negative amount.', 422);
                return;
            }
            $roundedPrice = round((float)$price, 2);
            if ($targetActive === 1 && $roundedPrice <= 0) {
                Response::error('Cannot activate or price an active cable package at ₦0.00.', 422);
                return;
            }
            if ($targetActive === 1 && $wholesale > 0 && $roundedPrice < $wholesale) {
                $loss = round($wholesale - $roundedPrice, 2);
                if ($this->safeguard()->findActiveException('cable_package', $id, $roundedPrice, $loss) === null) {
                    if (($admin['role'] ?? '') !== 'superadmin' || !$allowBelowCost || mb_strlen($reason) < 5) {
                        Response::error(
                            sprintf('Cannot save active selling price ₦%.2f below wholesale cost ₦%.2f (loss ₦%.2f). Approve a subsidy exception or supply Super Admin override with reason.', $roundedPrice, $wholesale, $loss),
                            409
                        );
                        return;
                    }
                    $belowCostOverride = true;
                }
            }
            $this->db->execute(
                'UPDATE cable_packages SET price = :p, pricing_mode = "fixed", fixed_price = :fp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                ['p' => $roundedPrice, 'fp' => $roundedPrice, 'id' => $id]
            );
        } elseif ($targetActive === 1) {
            $existingPrice = (float)($row['price'] ?? 0);
            if ($existingPrice <= 0) {
                Response::error('Cannot activate a cable package with unconfigured/zero selling price.', 422);
                return;
            }
            if ($wholesale > 0 && $existingPrice < $wholesale) {
                $loss = round($wholesale - $existingPrice, 2);
                if ($this->safeguard()->findActiveException('cable_package', $id, $existingPrice, $loss) === null) {
                    if (($admin['role'] ?? '') !== 'superadmin' || !$allowBelowCost || mb_strlen($reason) < 5) {
                        Response::error(
                            sprintf('Cannot activate cable package priced at ₦%.2f below wholesale cost ₦%.2f (loss ₦%.2f). Approve a subsidy exception or supply Super Admin override with reason.', $existingPrice, $wholesale, $loss),
                            409
                        );
                        return;
                    }
                    $belowCostOverride = true;
                }
            }
        }
        if ($isActive !== null) {
            $this->db->execute('UPDATE cable_packages SET is_active = :act, updated_at = NOW() WHERE id = :id', ['act' => $targetActive, 'id' => $id]);
        }
        $updated = $this->db->fetchOne('SELECT * FROM cable_packages WHERE id = :id', ['id' => $id]);
        $diff = AdminAuditService::buildDiff($row, $updated ?: [], ['price', 'pricing_mode', 'fixed_price', 'admin_price_locked', 'is_active']);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_CABLE_PACKAGE_UPDATED',
            'cable_package',
            $id,
            ['previous_value' => $diff['previous_value'], 'new_value' => $diff['new_value'], 'changed_fields' => $diff['changed_fields'], 'reason' => $reason !== '' ? $reason : null, 'below_cost_override' => $belowCostOverride],
            'success',
            $request
        );
        Response::success(['package' => $updated], 'Cable package updated.');
    }

    public function adminBulkCablePricing(Request $request): void
    {
        $admin = Auth::requireSuperAdmin($request);
        $this->ensureDataSchema();
        $rawMarkup = $request->input('markup_percent', 2.0);
        if (!is_numeric($rawMarkup) || !is_finite((float)$rawMarkup) || (float)$rawMarkup < -50.0 || (float)$rawMarkup > 500.0) {
            Response::error('Markup percentage must be between -50% and 500%.', 422);
            return;
        }
        $markup = round((float)$rawMarkup, 2);
        $reason = trim((string)$request->input('reason', ''));
        $allowBelowCost = filter_var($request->input('allow_below_cost', false), FILTER_VALIDATE_BOOLEAN);
        if ($markup < 0 && (!$allowBelowCost || mb_strlen($reason) < 5)) {
            Response::error('Negative cable markup requires explicit Super Admin confirmation and a reason (minimum 5 characters).', 422);
            return;
        }
        $rows = $this->db->fetchAll('SELECT id, wholesale_cost, admin_price_locked FROM cable_packages');
        $count = 0;
        foreach ($rows as $r) {
            if (!empty($r['admin_price_locked'])) {
                continue;
            }
            $wc = (float)$r['wholesale_cost'];
            if ($wc <= 0) {
                continue;
            }
            $newPrice = round($wc * (1 + ($markup / 100)), 2);
            $this->db->execute('UPDATE cable_packages SET price = :p, pricing_mode = "markup_percent", markup_percent = :mp, updated_at = NOW() WHERE id = :id', [
                'p' => $newPrice, 'mp' => $markup, 'id' => $r['id']
            ]);
            $count++;
        }
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_CABLE_PACKAGES_BULK_PRICING',
            'cable_packages',
            'all',
            ['markup_percent' => $markup, 'updated_count' => $count, 'reason' => $reason !== '' ? $reason : null, 'below_cost_override' => $markup < 0],
            'success',
            $request
        );
        Response::success(['updated_count' => $count], "Updated pricing for {$count} cable packages.");
    }

    public function adminElectricityDiscos(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $rows = $this->db->fetchAll('SELECT * FROM electricity_discos ORDER BY name ASC');
        foreach ($rows as &$r) {
            $r['minimum_amount'] = (float)$r['minimum_amount'];
            $r['is_active'] = (bool)$r['is_active'];
        }
        Response::success(['count' => count($rows), 'discos' => $rows]);
    }

    public function adminSyncElectricityDiscos(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        if (!($this->adapter instanceof UlamaDataAdapter) && !($this->adapter instanceof VtpassAdapter)) {
            Response::error('Active provider does not support live electricity DISCO sync.', 422);
            return;
        }
        $res = $this->adapter->syncElectricityDiscos();
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_ELECTRICITY_DISCOS_SYNCED',
            'electricity_discos',
            $this->activeProviderId,
            ['synced_count' => (int)($res['synced_count'] ?? 0), 'provider' => $this->activeProviderId],
            'success',
            $request
        );
        Response::success($res, 'Electricity DISCOs synced from ' . strtoupper($this->activeProviderId) . '.');
    }

    public function adminUpdateElectricityDisco(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $id = (string)$request->param('id', '');
        $row = $this->db->fetchOne('SELECT * FROM electricity_discos WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::error('Electricity DISCO not found.', 404);
            return;
        }
        $minAmt = $request->input('minimum_amount');
        $isActive = $request->input('is_active');
        $reason = trim((string)$request->input('reason', ''));
        if ($minAmt !== null && $minAmt !== '') {
            if (($admin['role'] ?? '') !== 'superadmin') {
                Response::forbidden('Restricted action. Only Super Admin can modify electricity DISCO pricing/minimums.');
            }
            if (!is_numeric($minAmt) || !is_finite((float)$minAmt) || (float)$minAmt < 100) {
                Response::error('Minimum amount must be at least ₦100.00.', 422);
                return;
            }
            $this->db->execute('UPDATE electricity_discos SET minimum_amount = :m, updated_at = NOW() WHERE id = :id', ['m' => round((float)$minAmt, 2), 'id' => $id]);
        }
        if ($isActive !== null) {
            $this->db->execute('UPDATE electricity_discos SET is_active = :act, updated_at = NOW() WHERE id = :id', ['act' => $isActive ? 1 : 0, 'id' => $id]);
        }
        $updated = $this->db->fetchOne('SELECT * FROM electricity_discos WHERE id = :id', ['id' => $id]);
        $diff = AdminAuditService::buildDiff($row, $updated ?: [], ['minimum_amount', 'is_active']);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_ELECTRICITY_DISCO_UPDATED',
            'electricity_disco',
            $id,
            ['previous_value' => $diff['previous_value'], 'new_value' => $diff['new_value'], 'changed_fields' => $diff['changed_fields'], 'reason' => $reason !== '' ? $reason : null],
            'success',
            $request
        );
        Response::success(['disco' => $updated], 'Electricity DISCO updated.');
    }

    public function adminExamPackages(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $rows = $this->db->fetchAll('SELECT * FROM exam_packages ORDER BY price ASC');
        foreach ($rows as &$r) {
            $r['price'] = (float)$r['price'];
            $r['wholesale_cost'] = (float)$r['wholesale_cost'];
            $r['is_active'] = (bool)$r['is_active'];
        }
        Response::success(['count' => count($rows), 'packages' => $rows]);
    }

    public function adminSyncExamPackages(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $recalc = filter_var($request->input('recalculate_unlocked', false), FILTER_VALIDATE_BOOLEAN);
        if (!($this->adapter instanceof UlamaDataAdapter)) {
            Response::error('Active provider does not support live exam package sync.', 422);
            return;
        }
        $res = $this->adapter->syncExamPackages($recalc);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_EXAM_PACKAGES_SYNCED',
            'exam_packages',
            'ulamadata',
            ['recalculate_unlocked' => $recalc, 'synced_count' => (int)($res['synced_count'] ?? 0)],
            'success',
            $request
        );
        Response::success($res, 'Exam packages synced from provider.');
    }

    public function adminUpdateExamPackage(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $id = (string)$request->param('id', '');
        $row = $this->db->fetchOne('SELECT * FROM exam_packages WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::error('Exam package not found.', 404);
            return;
        }
        $price = $request->input('price');
        $isActive = $request->input('is_active');
        $reason = trim((string)$request->input('reason', ''));
        $allowBelowCost = filter_var($request->input('allow_below_cost', false), FILTER_VALIDATE_BOOLEAN);
        $wholesale = (float)($row['wholesale_cost'] ?? 0);
        $targetActive = $isActive !== null ? (filter_var($isActive, FILTER_VALIDATE_BOOLEAN) ? 1 : 0) : (int)$row['is_active'];
        $belowCostOverride = false;

        if ($price !== null && $price !== '') {
            if (($admin['role'] ?? '') !== 'superadmin') {
                Response::forbidden('Restricted action. Only Super Admin can modify exam package pricing.');
            }
            if (!is_numeric($price) || !is_finite((float)$price) || (float)$price <= 0) {
                Response::error('Exam package price must be a finite amount greater than ₦0.00.', 422);
                return;
            }
            $roundedPrice = round((float)$price, 2);
            if ($targetActive === 1 && $wholesale > 0 && $roundedPrice < $wholesale) {
                $loss = round($wholesale - $roundedPrice, 2);
                if ($this->safeguard()->findActiveException('exam_package', $id, $roundedPrice, $loss) === null) {
                    if (($admin['role'] ?? '') !== 'superadmin' || !$allowBelowCost || mb_strlen($reason) < 5) {
                        Response::error(
                            sprintf('Cannot save active exam price ₦%.2f below wholesale cost ₦%.2f (loss ₦%.2f). Approve a subsidy exception or provide Super Admin override with reason.', $roundedPrice, $wholesale, $loss),
                            409
                        );
                        return;
                    }
                    $belowCostOverride = true;
                }
            }
            $this->db->execute(
                'UPDATE exam_packages SET price = :p, pricing_mode = "fixed", fixed_price = :fp, admin_price_locked = 1, updated_at = NOW() WHERE id = :id',
                ['p' => $roundedPrice, 'fp' => $roundedPrice, 'id' => $id]
            );
        } elseif ($targetActive === 1) {
            $existingPrice = (float)($row['price'] ?? 0);
            if ($existingPrice <= 0) {
                Response::error('Cannot activate an exam package without a configured selling price.', 422);
                return;
            }
            if ($wholesale > 0 && $existingPrice < $wholesale) {
                $loss = round($wholesale - $existingPrice, 2);
                if ($this->safeguard()->findActiveException('exam_package', $id, $existingPrice, $loss) === null) {
                    if (($admin['role'] ?? '') !== 'superadmin' || !$allowBelowCost || mb_strlen($reason) < 5) {
                        Response::error(
                            sprintf('Cannot activate exam package priced at ₦%.2f below wholesale cost ₦%.2f (loss ₦%.2f). Approve a subsidy exception or provide Super Admin override with reason.', $existingPrice, $wholesale, $loss),
                            409
                        );
                        return;
                    }
                    $belowCostOverride = true;
                }
            }
        }
        if ($isActive !== null) {
            $this->db->execute('UPDATE exam_packages SET is_active = :act, updated_at = NOW() WHERE id = :id', ['act' => $targetActive, 'id' => $id]);
        }
        $updated = $this->db->fetchOne('SELECT * FROM exam_packages WHERE id = :id', ['id' => $id]);
        $diff = AdminAuditService::buildDiff($row, $updated ?: [], ['price', 'pricing_mode', 'fixed_price', 'admin_price_locked', 'is_active']);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_EXAM_PACKAGE_UPDATED',
            'exam_package',
            $id,
            ['previous_value' => $diff['previous_value'], 'new_value' => $diff['new_value'], 'changed_fields' => $diff['changed_fields'], 'reason' => $reason !== '' ? $reason : null, 'below_cost_override' => $belowCostOverride],
            'success',
            $request
        );
        Response::success(['package' => $updated], 'Exam package updated.');
    }

    public function adminBulkSmsConfig(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        Response::success(['config' => self::readBulkSmsSettings($this->db)]);
    }

    public function adminUpdateBulkSmsConfig(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $prevConfig = self::readBulkSmsSettings($this->db);
        $reason = trim((string)$request->input('reason', ''));
        $allowBelowCost = filter_var($request->input('allow_below_cost', false), FILTER_VALIDATE_BOOLEAN);

        $priceChangeRequested = $request->input('unit_price') !== null || $request->input('wholesale_unit_price') !== null;
        if ($priceChangeRequested && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Restricted action. Only Super Admin can modify Bulk SMS pricing.');
        }

        $nextUnit = $request->input('unit_price') !== null ? $request->input('unit_price') : ($prevConfig['unit_price'] ?? 0);
        $nextWholesale = $request->input('wholesale_unit_price') !== null ? $request->input('wholesale_unit_price') : ($prevConfig['wholesale_unit_price'] ?? 0);
        $nextEnabled = $request->input('enabled') !== null ? filter_var($request->input('enabled'), FILTER_VALIDATE_BOOLEAN) : !empty($prevConfig['enabled']);

        if ($priceChangeRequested) {
            if (!is_numeric($nextUnit) || !is_finite((float)$nextUnit) || (float)$nextUnit < 0 || !is_numeric($nextWholesale) || !is_finite((float)$nextWholesale) || (float)$nextWholesale < 0) {
                Response::error('Bulk SMS unit price and wholesale cost must be finite non-negative numbers.', 422);
                return;
            }
        }
        $maxRecipientsInput = $request->input('max_recipients');
        if ($maxRecipientsInput !== null) {
            if (!is_numeric($maxRecipientsInput) || (int)$maxRecipientsInput < 1 || (int)$maxRecipientsInput > 100000) {
                Response::error('Bulk SMS max recipients must be an integer between 1 and 100,000.', 422);
                return;
            }
        }
        $defaultSenderInput = $request->input('default_sender');
        if ($defaultSenderInput !== null) {
            $senderClean = trim((string)$defaultSenderInput);
            if ($senderClean !== '' && !preg_match('/^[A-Za-z0-9._ -]{1,11}$/', $senderClean)) {
                Response::error('Default sender ID must be 1 to 11 alphanumeric characters.', 422);
                return;
            }
        }

        $belowCostOverride = false;
        if ($nextEnabled && (float)$nextWholesale > 0 && (float)$nextUnit < (float)$nextWholesale) {
            if (($admin['role'] ?? '') !== 'superadmin' || !$allowBelowCost || mb_strlen($reason) < 5) {
                Response::error(
                    sprintf('Cannot set Bulk SMS selling price ₦%.2f below wholesale cost ₦%.2f without Super Admin override and reason (min 5 characters).', (float)$nextUnit, (float)$nextWholesale),
                    409
                );
                return;
            }
            $belowCostOverride = true;
        }

        $map = [
            'enabled' => ['key' => 'bulksms_enabled', 'desc' => 'Bulk SMS enabled flag'],
            'unit_price' => ['key' => 'bulksms_unit_price', 'desc' => 'Bulk SMS customer selling price per unit'],
            'wholesale_unit_price' => ['key' => 'bulksms_wholesale_unit_price', 'desc' => 'Bulk SMS wholesale cost per unit'],
            'max_recipients' => ['key' => 'bulksms_max_recipients', 'desc' => 'Bulk SMS maximum recipients'],
            'default_sender' => ['key' => 'bulksms_default_sender', 'desc' => 'Bulk SMS default sender ID'],
        ];
        foreach ($map as $inputField => $meta) {
            $val = $request->input($inputField);
            if ($val === null) {
                continue;
            }
            $strVal = is_bool($val) ? ($val ? '1' : '0') : (string)$val;
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, :sk, :sv, "telecom", :desc, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :sv2, updated_at = NOW()',
                ['id' => 'set_' . $meta['key'], 'sk' => $meta['key'], 'sv' => $strVal, 'desc' => $meta['desc'], 'sv2' => $strVal]
            );
        }
        $newConfig = self::readBulkSmsSettings($this->db);
        $diff = AdminAuditService::buildDiff($prevConfig, $newConfig);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_BULKSMS_CONFIG_UPDATED',
            'telecom_bulksms_config',
            'bulksms',
            ['previous_value' => $diff['previous_value'], 'new_value' => $diff['new_value'], 'changed_fields' => $diff['changed_fields'], 'reason' => $reason !== '' ? $reason : null, 'below_cost_override' => $belowCostOverride],
            'success',
            $request
        );
        Response::success(['config' => $newConfig], 'Bulk SMS configuration updated.');
    }

    public function adminTelecomSettings(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        Response::success([
            'settings' => [
                'active_provider' => $this->activeProviderId,
                'airtime_discount_percent' => $this->getAirtimeDiscountPercent(),
                'airtime_swap_enabled' => self::readAirtimeSwapEnabled($this->db),
                'bulksms' => self::readBulkSmsSettings($this->db),
            ],
        ]);
    }

    public function adminUpdateTelecomSettings(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $prevState = [
            'airtime_discount_percent' => $this->getAirtimeDiscountPercent(),
            'airtime_swap_enabled' => self::readAirtimeSwapEnabled($this->db),
            'data_default_markup_percent' => $this->getDefaultDataMarkupPercent(),
        ];
        $rawAirDisc = $request->input('airtime_discount_percent');
        if ($rawAirDisc !== null && (!is_numeric($rawAirDisc) || !is_finite((float)$rawAirDisc) || (float)$rawAirDisc < 0 || (float)$rawAirDisc > 50)) {
            Response::error('Airtime discount percent must be between 0% and 50%.', 422);
            return;
        }
        $rawDataMarkup = $request->input('data_default_markup_percent');
        if ($rawDataMarkup !== null && (!is_numeric($rawDataMarkup) || !is_finite((float)$rawDataMarkup) || (float)$rawDataMarkup < 0 || (float)$rawDataMarkup > 500)) {
            Response::error('Data default markup percent must be between 0% and 500%.', 422);
            return;
        }
        $updates = [
            'airtime_discount_percent' => $rawAirDisc,
            'airtime_swap_enabled' => $request->input('airtime_swap_enabled'),
            'data_default_markup_percent' => $rawDataMarkup,
        ];
        foreach ($updates as $key => $val) {
            if ($val === null) {
                continue;
            }
            $strVal = is_bool($val) ? ($val ? '1' : '0') : (string)$val;
            $this->db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, :sk, :sv, "telecom", :desc, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :sv2, updated_at = NOW()',
                ['id' => 'set_' . $key, 'sk' => $key, 'sv' => $strVal, 'desc' => $key, 'sv2' => $strVal]
            );
        }
        $newState = [
            'airtime_discount_percent' => $this->getAirtimeDiscountPercent(),
            'airtime_swap_enabled' => self::readAirtimeSwapEnabled($this->db),
            'data_default_markup_percent' => $this->getDefaultDataMarkupPercent(),
        ];
        $diff = AdminAuditService::buildDiff($prevState, $newState);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_TELECOM_SETTINGS_UPDATED',
            'telecom_settings',
            'telecom',
            ['previous_value' => $diff['previous_value'], 'new_value' => $diff['new_value'], 'changed_fields' => $diff['changed_fields']],
            'success',
            $request
        );
        Response::success([
            'airtime_discount_percent' => $newState['airtime_discount_percent'],
            'airtime_swap_enabled' => $newState['airtime_swap_enabled'],
        ], 'Telecom settings saved.');
    }

    public function adminCreateDataPin(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureDataSchema();
        $network = strtoupper(trim((string)$request->input('network', 'MTN')));
        if ($network === 'ETISALAT') {
            $network = '9MOBILE';
        }
        if (!in_array($network, ['MTN', 'AIRTEL', 'GLO', '9MOBILE'], true)) {
            Response::error('Network must be MTN, AIRTEL, GLO, or 9MOBILE.', 422);
            return;
        }
        $name = mb_substr(trim((string)$request->input('name', '')), 0, 145);
        $size = mb_substr(trim((string)$request->input('size', '')), 0, 48);
        $validity = mb_substr(trim((string)$request->input('validity', '30 Days')), 0, 48) ?: '30 Days';
        $providerPlanId = (int)$request->input('provider_plan_id', 0);
        $wholesale = round((float)$request->input('wholesale_cost', 0), 2);
        $price = round((float)$request->input('price', 0), 2);
        $availStock = max(0, (int)$request->input('available_stock', 0));
        $maxQty = max(1, min(500, (int)$request->input('max_quantity', 50)));
        $isActive = $request->input('is_active') !== null
            ? (filter_var($request->input('is_active'), FILTER_VALIDATE_BOOLEAN) ? 1 : 0)
            : 1;

        if ($name === '' || $size === '' || $price <= 0 || $providerPlanId <= 0) {
            Response::error('name, size, selling price (> 0), and confirmed Ulamadata data_plan ID (> 0) are required.', 422);
            return;
        }
        if ($wholesale <= 0) {
            $wholesale = $price;
        }

        $networkId = match ($network) {
            'AIRTEL' => 2,
            'GLO' => 3,
            '9MOBILE' => 4,
            default => 1,
        };
        $id = 'dpin_' . $providerPlanId . '_' . strtolower($network);
        $prevRow = $this->db->fetchOne('SELECT * FROM data_pin_denominations WHERE id = :id LIMIT 1', ['id' => $id]) ?: [];
        $this->db->execute(
            'INSERT INTO data_pin_denominations
             (id, provider_plan_id, network, network_id, name, size, validity, wholesale_cost, available_stock, max_quantity, price, pricing_mode, fixed_price, admin_price_locked, provider_id, is_active, sync_disabled, disabled_reason, updated_at)
             VALUES
             (:id, :ppid, :net, :nid, :name, :size, :val, :wc, :avail, :mq, :pr, "fixed", :fp, 1, "ulamadata", :act, 0, :dres, NOW())
             ON DUPLICATE KEY UPDATE
                name = :name2,
                size = :size2,
                validity = :val2,
                wholesale_cost = :wc2,
                available_stock = :avail2,
                max_quantity = :mq2,
                price = :pr2,
                pricing_mode = "fixed",
                fixed_price = :fp2,
                admin_price_locked = 1,
                is_active = :act2,
                sync_disabled = 0,
                disabled_reason = :dres2,
                updated_at = NOW()',
            [
                'id' => $id, 'ppid' => $providerPlanId, 'net' => $network, 'nid' => $networkId,
                'name' => $name, 'size' => $size, 'val' => $validity, 'wc' => $wholesale,
                'avail' => $availStock, 'mq' => $maxQty, 'pr' => $price, 'fp' => $price,
                'act' => $isActive, 'dres' => $isActive ? null : 'admin_disabled',
                'name2' => $name, 'size2' => $size, 'val2' => $validity, 'wc2' => $wholesale,
                'avail2' => $availStock, 'mq2' => $maxQty, 'pr2' => $price, 'fp2' => $price,
                'act2' => $isActive, 'dres2' => $isActive ? null : 'admin_disabled',
            ]
        );
        $savedRow = $this->db->fetchOne('SELECT * FROM data_pin_denominations WHERE id = :id LIMIT 1', ['id' => $id]);
        AdminAuditService::record(
            $this->db,
            $admin,
            'ADMIN_DATA_PIN_SAVED',
            'data_pin_denomination',
            $id,
            [
                'previous_value' => $prevRow ?: null,
                'new_value' => $savedRow ?: ['id' => $id, 'provider_plan_id' => $providerPlanId, 'network' => $network, 'name' => $name, 'size' => $size, 'wholesale_cost' => $wholesale, 'available_stock' => $availStock, 'price' => $price],
            ],
            'success',
            $request
        );
        Response::success(['id' => $id, 'denomination' => $savedRow], 'Confirmed Data PIN package saved.');
    }

    private function sendTelecomOrderNotification(
        string $userId,
        string $orderId,
        string $reference,
        string $serviceType,
        string $serviceName,
        string $recipient,
        float $amount,
        string $outcome,
        bool $refundConfirmed = false,
        string $refundReference = '',
        array $extraMeta = []
    ): void {
        try {
            (new \HambakTech\Services\AvailabilityNotificationService($this->db))->notifyTelecomTransaction([
                'user_id' => $userId,
                'order_id' => $orderId,
                'reference' => $reference,
                'service_type' => $serviceType,
                'service_name' => $serviceName,
                'recipient' => $recipient,
                'amount' => $amount,
                'outcome' => $outcome,
                'refund_confirmed' => $refundConfirmed,
                'refund_reference' => $refundReference,
                'extra_meta' => $extraMeta,
            ]);
        } catch (Throwable) {
        }
    }

    private function notifyTelecomOutcomeFromOrderRow(array $orderRow, string $outcome, string $fallbackRef = ''): void
    {
        $orderId = (string)($orderRow['id'] ?? '');
        $userId = (string)($orderRow['user_id'] ?? '');
        $serviceType = (string)($orderRow['service_type'] ?? 'telecom');
        if ($orderId === '' || $userId === '') {
            return;
        }
        $meta = [];
        if (!empty($orderRow['metadata']) && is_string($orderRow['metadata'])) {
            $dec = json_decode($orderRow['metadata'], true);
            if (is_array($dec)) {
                $meta = $dec;
            }
        } elseif (is_array($orderRow['metadata'] ?? null)) {
            $meta = $orderRow['metadata'];
        }

        if (in_array($serviceType, ['data', 'airtime_pin', 'data_pin'], true)) {
            $displayRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));
        } else {
            $displayRef = trim((string)($meta['internal_reference'] ?? $orderRow['provider_ref'] ?? $fallbackRef));
            if ($displayRef === '') {
                $displayRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));
            }
        }

        $net = trim((string)($orderRow['network'] ?? ''));
        $plan = trim((string)($orderRow['plan'] ?? ''));
        if ($plan !== '' && $net !== '' && stripos($plan, $net) === false) {
            $serviceName = "{$net} {$plan}";
        } else {
            $serviceName = $plan !== '' ? $plan : ucwords(str_replace('_', ' ', $serviceType));
        }

        $extraMeta = [];
        if ($outcome === 'successful') {
            if ($serviceType === 'electricity') {
                if (!empty($meta['token'])) {
                    $extraMeta['Meter Token'] = (string)$meta['token'];
                }
                if (!empty($meta['units'])) {
                    $extraMeta['Units'] = (string)$meta['units'];
                }
            }
            if (!empty($meta['quantity'])) {
                $extraMeta['Quantity'] = (string)$meta['quantity'];
            }
        }

        $this->sendTelecomOrderNotification(
            $userId,
            $orderId,
            $displayRef,
            $serviceType,
            $serviceName,
            (string)($orderRow['phone'] ?? ''),
            (float)($orderRow['amount'] ?? 0),
            $outcome,
            !empty($meta['refund_confirmed']),
            (string)($meta['refund_reference'] ?? ''),
            $extraMeta
        );
    }

    /**
     * Identifies timeout, transport, gateway, or ambiguous non-JSON upstream errors
     * where the provider MAY have processed the transaction. Such orders MUST stay
     * pending until verified via provider status query or webhook — never blind-refunded.
     */
    private function isAmbiguousUpstreamException(Throwable $e): bool
    {
        $code = (int)$e->getCode();
        if (in_array($code, [408, 502, 503, 504, 520, 521, 522, 523, 524], true)) {
            return true;
        }
        $msg = strtolower($e->getMessage());
        if (
            str_contains($msg, 'insufficient')
            || str_contains($msg, 'balance is low')
            || str_contains($msg, 'not available at the moment')
            || str_contains($msg, 'invalid plan')
            || str_contains($msg, 'plan not found')
            || str_contains($msg, 'invalid number')
            || str_contains($msg, 'wrong number')
        ) {
            return false;
        }
        return (
            str_contains($msg, 'network communication error')
            || str_contains($msg, 'timed out')
            || str_contains($msg, 'timeout')
            || str_contains($msg, 'connection reset')
            || str_contains($msg, 'empty reply')
            || str_contains($msg, 'recv failure')
            || str_contains($msg, 'could not resolve')
            || str_contains($msg, 'gateway timeout')
            || str_contains($msg, 'bad gateway')
            || str_contains($msg, 'http 502')
            || str_contains($msg, 'http 504')
            || str_contains($msg, 'http 522')
            || str_contains($msg, 'http 524')
        );
    }

    /**
     * Transitions an ambiguous/timed-out order to pending reconciliation WITHOUT issuing a refund.
     */
    private function holdOrderPendingForReconciliation(
        array $user,
        string $orderId,
        string $reference,
        string $serviceType,
        string $planLabel,
        string $recipient,
        float $amount,
        ?string $lockKey,
        Throwable $e,
        array $extraLog = []
    ): void {
        $safeMetaErr = Security::sanitizeCustomerError($e->getMessage(), 'Awaiting upstream status confirmation.');
        $this->updateTelecomOrderOutcome(
            $this->db,
            $orderId,
            'pending',
            StatusNormalizationService::STATUS_PENDING,
            0.00,
            [
                'internal_reference' => $reference,
                'ambiguous_hold' => true,
                'awaiting_reconciliation' => true,
                'hold_reason' => $safeMetaErr,
                'held_at' => date('c'),
            ],
            $reference,
            null,
            'pending'
        );
        $this->logFootprint($user, $serviceType, strtoupper($serviceType) . '_PENDING_RECONCILIATION', $reference, $amount, 'pending', $this->activeProviderId, $safeMetaErr, $extraLog);
        $customerSafeRef = 'HT-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 10));
        try {
            (new \HambakTech\Services\AvailabilityNotificationService($this->db))->notifyTelecomTransaction([
                'user_id' => (string)$user['id'],
                'order_id' => (string)$orderId,
                'reference' => (string)$customerSafeRef,
                'service_type' => $serviceType,
                'service_name' => $planLabel,
                'recipient' => $recipient,
                'amount' => $amount,
                'outcome' => 'pending',
            ]);
        } catch (Throwable) {
        }
        $this->releaseOrderLock($lockKey);
        Response::success([
            'order_id' => $orderId,
            'reference' => $customerSafeRef,
            'status' => 'pending',
            'normalized_status' => StatusNormalizationService::STATUS_PENDING,
            'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_PENDING),
            'awaiting_reconciliation' => true,
        ], 'Your order is awaiting provider confirmation. Your wallet has not been refunded yet — we will verify the final status automatically before retrying or refunding.', 202);
    }

    /**
     * Scheduled cron reconciliation for pending Ulamadata telecom orders.
     * Confirms success OR refunds ONLY when upstream explicitly confirms failure.
     */
    public function cronPollAndReconcileTelecomOrders(int $limit = 50, int $days = 7): array
    {
        $limit = max(1, min(200, $limit));
        $days = max(1, min(30, $days));
        $summary = ['checked' => 0, 'settled_success' => 0, 'refunded_confirmed_failure' => 0, 'still_pending' => 0, 'errors' => 0];
        if (!($this->adapter instanceof UlamaDataAdapter)) {
            return $summary;
        }
        $rows = $this->db->fetchAll(
            "SELECT * FROM telecom_orders
             WHERE status = 'pending'
               AND (provider_id = 'ulamadata' OR provider_id IS NULL OR provider_id = '')
               AND created_at >= DATE_SUB(NOW(), INTERVAL {$days} DAY)
             ORDER BY created_at ASC
             LIMIT {$limit}"
        );
        foreach ($rows as $row) {
            $summary['checked']++;
            $meta = !empty($row['metadata']) ? (json_decode((string)$row['metadata'], true) ?: []) : [];
            $ref = trim((string)($row['provider_ref'] ?: ($meta['internal_reference'] ?? $row['id'])));
            if ($ref === '') {
                $summary['still_pending']++;
                continue;
            }
            try {
                $tx = $this->adapter->queryTransaction($ref);
                $st = strtolower(trim((string)($tx['status'] ?? ($tx['Status'] ?? ''))));
                if (in_array($st, ['success', 'successful', 'delivered', 'completed'], true)) {
                    $extracted = $this->extractTelecomCostAndSanitize('ulamadata', ['raw' => $tx, 'provider_status' => $st], (float)$row['cost_price'], (float)$row['amount'], null, 'cron_reconcile');
                    $meta['reconciled_at'] = date('c');
                    $meta['reconcile_source'] = 'ulamadata_cron';
                    $this->updateTelecomOrderOutcome($this->db, (string)$row['id'], 'successful', StatusNormalizationService::STATUS_SUCCESSFUL, $extracted['profit'], $meta, (string)($tx['request-id'] ?? $ref), $extracted['cost_price'], $extracted['provider_status'], $extracted['provider_response'], $extracted['cost_breakdown']);
                    $summary['settled_success']++;
                } elseif (in_array($st, ['failed', 'fail', 'error', 'reversed', 'refunded', 'declined', 'rejected'], true)) {
                    $refundCheck = $this->issueOrderRefund($row, 'REFUND_', "Refund for verified failed {$row['service_type']} order {$ref}", $ref);
                    $meta['reconciled_at'] = date('c');
                    $meta['reconcile_source'] = 'ulamadata_cron';
                    $meta['refund_confirmed'] = !empty($refundCheck['confirmed']);
                    $meta['refund_reference'] = $refundCheck['refund_reference'] ?? ($refundCheck['reference'] ?? null);
                    $norm = !empty($refundCheck['confirmed']) ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
                    $this->updateTelecomOrderOutcome($this->db, (string)$row['id'], 'failed', $norm, 0.00, $meta, $ref, null, 'failed');
                    $summary['refunded_confirmed_failure']++;
                } else {
                    $summary['still_pending']++;
                }
            } catch (Throwable) {
                $summary['errors']++;
                $summary['still_pending']++;
            }
        }
        return $summary;
    }

}
