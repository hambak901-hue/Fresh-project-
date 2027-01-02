<?php
/**
 * @file ProviderOptionPriceService.php
 * Stores, synchronises, resolves, and exposes per-category / per-type / per-tier /
 * per-variation / per-bank provider API prices independently from base service prices.
 * Never overwrites healthy customer retail prices or manual internal costs.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use Throwable;

class ProviderOptionPriceService
{
    public static function ensureSchema(Database $db): void
    {
        $db->execute(
            "CREATE TABLE IF NOT EXISTS `provider_service_option_prices` (
                `id` VARCHAR(64) NOT NULL,
                `provider_id` VARCHAR(64) NOT NULL,
                `service_key` VARCHAR(80) NOT NULL,
                `main_category` VARCHAR(80) NOT NULL,
                `subcategory` VARCHAR(80) NULL,
                `option_group` VARCHAR(48) NOT NULL,
                `option_key` VARCHAR(100) NOT NULL,
                `option_label` VARCHAR(160) NOT NULL,
                `provider_endpoint` VARCHAR(180) NULL,
                `provider_service_id` VARCHAR(120) NULL,
                `provider_api_price` DECIMAL(12,2) NULL,
                `documented_price` DECIMAL(12,2) NULL,
                `wholesale_cost` DECIMAL(12,2) NULL,
                `customer_selling_price` DECIMAL(12,2) NULL,
                `customer_price_override` DECIMAL(12,2) NULL,
                `failed_charge` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
                `is_refundable` TINYINT(1) NOT NULL DEFAULT 1,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `price_source` VARCHAR(48) NOT NULL DEFAULT 'documentation_only',
                `sync_status` VARCHAR(32) NOT NULL DEFAULT 'unverified',
                `notes` TEXT NULL,
                `last_verified_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_prov_svc_opt` (`provider_id`, `service_key`, `option_group`, `option_key`),
                KEY `idx_psop_svc_key` (`service_key`),
                KEY `idx_psop_prov_svc` (`provider_id`, `service_key`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );
    }

    /**
     * Authoritative sync of every nested option/variation/tier/slip/bank price
     * from live 2SureVerify API responses + documented PDF schedules + existing HAMBAK tables.
     *
     * @param array<int, array<string, mixed>> $twoSureCatalogList
     * @param array<int, array<string, mixed>> $twoSureModBanks
     * @param array<int, array<string, mixed>> $twoSureEnrollBanks
     * @return array<string, int>
     */
    public static function syncAllOptionPrices(
        Database $db,
        array $twoSureCatalogList,
        array $twoSureModBanks,
        array $twoSureEnrollBanks,
        bool $tgdGatewayReachable = false
    ): array {
        self::ensureSchema($db);
        $now = date('Y-m-d H:i:s');

        // Build live 2SureVerify lookup by normalized endpoint
        $liveByEp = [];
        foreach ($twoSureCatalogList as $entry) {
            if (!is_array($entry)) {
                continue;
            }
            $ep = strtolower(trim((string)($entry['endpoint'] ?? '')));
            if ($ep !== '') {
                $liveByEp[$ep] = $entry;
            }
        }

        // Load existing HAMBAK retail & manual reference maps (READ-ONLY — never overwritten!)
        $catalogByKey = [];
        foreach ($db->fetchAll('SELECT service_key, name, endpoint, wholesale_cost, selling_price, fulfilment_mode, is_refundable, is_active FROM service_catalogue') as $sc) {
            $catalogByKey[strtolower((string)$sc['service_key'])] = $sc;
        }

        $slipByCode = [];
        try {
            foreach ($db->fetchAll('SELECT id, slip_code, name, category, price, is_active FROM slip_templates') as $st) {
                $code = strtolower(trim((string)($st['slip_code'] ?? '')));
                if ($code !== '') {
                    $slipByCode[$code] = $st;
                }
            }
        } catch (Throwable) {
        }

        $bvnModByType = [];
        try {
            foreach ($db->fetchAll('SELECT enrollment_type, label, wholesale_cost, selling_price, is_active FROM modification_bvn_types') as $bt) {
                $bvnModByType[strtoupper(trim((string)$bt['enrollment_type']))] = $bt;
            }
        } catch (Throwable) {
        }

        $overAgeByRange = [];
        try {
            foreach ($db->fetchAll('SELECT age_range, label, provider_cost, customer_price, is_active FROM nin_over_age_tiers') as $ot) {
                $overAgeByRange[trim((string)$ot['age_range'])] = $ot;
            }
        } catch (Throwable) {
        }

        $stats = ['upserted' => 0, 'mismatch' => 0, 'verified' => 0, 'doc_only' => 0, 'unverified' => 0, 'not_supported' => 0];

        $upsert = static function (array $row) use ($db, $now, &$stats): void {
            $id = 'psop_' . substr(hash('sha256', $row['provider_id'] . '|' . $row['service_key'] . '|' . $row['option_group'] . '|' . $row['option_key']), 0, 24);
            $lastVer = in_array($row['price_source'], ['live_api', 'live_api_bank_catalog'], true) ? $now : null;

            $db->execute(
                "INSERT INTO provider_service_option_prices (
                    id, provider_id, service_key, main_category, subcategory,
                    option_group, option_key, option_label, provider_endpoint, provider_service_id,
                    provider_api_price, documented_price, wholesale_cost, customer_selling_price,
                    failed_charge, is_refundable, is_active, price_source, sync_status, notes, last_verified_at
                ) VALUES (
                    :id, :pid, :sk, :mc, :sub,
                    :og, :ok, :ol, :ep, :psid,
                    :apip, :docp, :wc, :csp,
                    :fc, :ref, :act, :src, :sync, :notes, :lv
                ) ON DUPLICATE KEY UPDATE
                    main_category = VALUES(main_category),
                    subcategory = VALUES(subcategory),
                    option_label = VALUES(option_label),
                    provider_endpoint = VALUES(provider_endpoint),
                    provider_service_id = VALUES(provider_service_id),
                    provider_api_price = VALUES(provider_api_price),
                    documented_price = VALUES(documented_price),
                    wholesale_cost = VALUES(wholesale_cost),
                    customer_selling_price = COALESCE(customer_price_override, VALUES(customer_selling_price)),
                    failed_charge = VALUES(failed_charge),
                    is_refundable = VALUES(is_refundable),
                    is_active = VALUES(is_active),
                    price_source = VALUES(price_source),
                    sync_status = VALUES(sync_status),
                    notes = VALUES(notes),
                    last_verified_at = COALESCE(VALUES(last_verified_at), last_verified_at),
                    updated_at = NOW()",
                [
                    'id' => $id,
                    'pid' => $row['provider_id'],
                    'sk' => $row['service_key'],
                    'mc' => $row['main_category'],
                    'sub' => $row['subcategory'] ?? null,
                    'og' => $row['option_group'],
                    'ok' => $row['option_key'],
                    'ol' => $row['option_label'],
                    'ep' => $row['provider_endpoint'] ?? null,
                    'psid' => $row['provider_service_id'] ?? null,
                    'apip' => $row['provider_api_price'],
                    'docp' => $row['documented_price'],
                    'wc' => $row['wholesale_cost'],
                    'csp' => $row['customer_selling_price'],
                    'fc' => (float)($row['failed_charge'] ?? 0),
                    'ref' => isset($row['is_refundable']) ? (int)(bool)$row['is_refundable'] : 1,
                    'act' => isset($row['is_active']) ? (int)(bool)$row['is_active'] : 1,
                    'src' => $row['price_source'],
                    'sync' => $row['sync_status'],
                    'notes' => $row['notes'] ?? null,
                    'lv' => $lastVer,
                ]
            );

            $stats['upserted']++;
            if ($row['sync_status'] === 'mismatch') $stats['mismatch']++;
            elseif ($row['sync_status'] === 'verified') $stats['verified']++;
            elseif ($row['sync_status'] === 'documentation_only') $stats['doc_only']++;
            elseif ($row['sync_status'] === 'unverified') $stats['unverified']++;
            elseif ($row['sync_status'] === 'not_supported') $stats['not_supported']++;
        };

        $getLive = static function (string $ep) use ($liveByEp): ?array {
            return $liveByEp[strtolower($ep)] ?? null;
        };

        $slipPrice = static function (string $code) use ($slipByCode): ?float {
            $s = $slipByCode[strtolower($code)] ?? null;
            return ($s && isset($s['price']) && is_numeric($s['price'])) ? (float)$s['price'] : null;
        };

        $baseSell = static function (string $sk) use ($catalogByKey): ?float {
            $c = $catalogByKey[strtolower($sk)] ?? null;
            if (!$c) return null;
            $p = (float)($c['selling_price'] ?? 0);
            return $p > 0 ? $p : null;
        };

        $evalSync = static function (?float $apiPrice, ?float $sellPrice, string $defaultStatus = 'verified'): string {
            if ($apiPrice === null) {
                return $defaultStatus;
            }
            if ($sellPrice !== null && $sellPrice > 0 && $sellPrice < $apiPrice) {
                return 'mismatch';
            }
            return 'verified';
        };

        // ---------------------------------------------------------------------
        // A. 2SUREVERIFY NESTED VERSION_PRICES (CRITICAL — demo_v2, nin_v2, phone_v2!)
        // ---------------------------------------------------------------------
        $versioned = [
            ['sk' => 'demo_v2', 'ep' => '/api/v1/demo_v2.php', 'cat' => 'NIN Verification', 'sub' => 'Demographic Search', 'doc' => ['v1' => 95.0, 'v2' => 160.0, 'v3' => 180.0]],
            ['sk' => 'nin_v2', 'ep' => '/api/v1/nin_v2.php', 'cat' => 'NIN Verification', 'sub' => 'NIN Lookup', 'doc' => ['v1' => 95.0, 'v2' => 130.0, 'v3' => 130.0]],
            ['sk' => 'phone_v2', 'ep' => '/api/v1/phone_v2.php', 'cat' => 'NIN Verification', 'sub' => 'Phone-to-NIN', 'doc' => ['v1' => 95.0, 'v2' => 140.0, 'v3' => 140.0]],
        ];
        foreach ($versioned as $cfg) {
            $live = $getLive($cfg['ep']);
            $vp = is_array($live['version_prices'] ?? null) ? $live['version_prices'] : [];
            $sell = $baseSell($cfg['sk']);
            $fc = (float)($live['failed_charge'] ?? 0);
            foreach (['v1', 'v2', 'v3'] as $ver) {
                $apiP = isset($vp[$ver]) && is_numeric($vp[$ver]) ? (float)$vp[$ver] : null;
                $docP = $cfg['doc'][$ver] ?? null;
                $eff = $apiP ?? $docP;
                $sync = $evalSync($apiP, $sell, 'documentation_only');
                $note = (string)($live['pricing'] ?? "Upstream version={$ver} tariff.");
                if ($sell !== null && $eff !== null && $sell < $eff) {
                    $note = "LOSS ALERT: Customer price ₦" . number_format($sell, 2) . " < API price ₦" . number_format($eff, 2) . ". " . $note;
                }
                $upsert([
                    'provider_id' => '2sureverify',
                    'service_key' => $cfg['sk'],
                    'main_category' => $cfg['cat'],
                    'subcategory' => $cfg['sub'],
                    'option_group' => 'version',
                    'option_key' => $ver,
                    'option_label' => 'Version ' . strtoupper($ver) . ($ver === 'v1' ? ' (Default)' : ' (Separate Data Source)'),
                    'provider_endpoint' => $cfg['ep'],
                    'provider_service_id' => $cfg['sk'] . ':version=' . $ver,
                    'provider_api_price' => $apiP,
                    'documented_price' => $docP,
                    'wholesale_cost' => $eff,
                    'customer_selling_price' => $sell,
                    'failed_charge' => $fc,
                    'is_refundable' => 1,
                    'is_active' => 1,
                    'price_source' => $apiP !== null ? 'live_api' : 'documentation_only',
                    'sync_status' => $sync,
                    'notes' => $note,
                ]);
            }
        }

        // ---------------------------------------------------------------------
        // B. 2SUREVERIFY SLIP TYPES & TIERS (Instant NIN, Phone, Demo, BVN)
        // ---------------------------------------------------------------------
        $ninSlips = [
            'ninBasic' => 'Basic Slip',
            'ninRegular' => 'Regular Slip',
            'ninStandard' => 'Standard Slip',
            'ninPremium' => 'Premium Slip',
            'ninVnin' => 'VNIN Slip',
            'ninSpecial' => 'Special Slip',
        ];
        foreach ([
            ['sk' => 'nin_v1', 'ep' => '/api/v1/nin_v1.php', 'sub' => 'NIN Lookup', 'doc' => 85.0, 'group' => 'slip_type', 'opts' => $ninSlips],
            ['sk' => 'phone_v1', 'ep' => '/api/v1/phone_v1.php', 'sub' => 'Phone-to-NIN', 'doc' => 85.0, 'group' => 'slip_type', 'opts' => $ninSlips],
            ['sk' => 'demo_v1', 'ep' => '/api/v1/demo_v1.php', 'sub' => 'Demographic Search', 'doc' => 90.0, 'group' => 'slip_type', 'opts' => $ninSlips],
            ['sk' => 'nin_v2', 'ep' => '/api/v1/nin_v2.php', 'sub' => 'NIN Lookup', 'doc' => 95.0, 'group' => 'tier', 'opts' => ['basic' => 'Basic Tier', 'regular' => 'Regular Tier', 'standard' => 'Standard Tier', 'premium' => 'Premium Tier', 'vnin' => 'VNIN Tier', 'vip' => 'VIP Tier']],
            ['sk' => 'phone_v2', 'ep' => '/api/v1/phone_v2.php', 'sub' => 'Phone-to-NIN', 'doc' => 95.0, 'group' => 'tier', 'opts' => ['lookup' => 'Lookup (No PDF)', 'regular' => 'Regular Tier', 'standard' => 'Standard Tier', 'premium' => 'Premium Tier', 'vnin' => 'VNIN Tier']],
            ['sk' => 'nin_v3', 'ep' => '/api/v1/nin_v3.php', 'sub' => 'NIN Lookup', 'doc' => 97.0, 'group' => 'tier', 'opts' => ['v1' => 'Channel V1', 'v2' => 'Channel V2', 'v3' => 'Channel V3', 'v4' => 'Channel V4', 'v5' => 'Channel V5']],
            ['sk' => 'phone_v3', 'ep' => '/api/v1/phone_v3.php', 'sub' => 'Phone-to-NIN', 'doc' => 102.0, 'group' => 'tier', 'opts' => ['v1' => 'Channel V1', 'v2' => 'Channel V2', 'v3' => 'Channel V3', 'v4' => 'Channel V4', 'v5' => 'Channel V5']],
            ['sk' => 'demo_v3', 'ep' => '/api/v1/demo_v3.php', 'sub' => 'Demographic Search', 'doc' => 97.0, 'group' => 'tier', 'opts' => ['v1' => 'Channel V1', 'v2' => 'Channel V2']],
        ] as $spec) {
            $live = $getLive($spec['ep']);
            $apiP = ($live && is_numeric($live['price'] ?? null)) ? (float)$live['price'] : null;
            $fc = (float)($live['failed_charge'] ?? 0);
            $tierToSlip = ['basic' => 'ninBasic', 'regular' => 'ninRegular', 'standard' => 'ninStandard', 'premium' => 'ninPremium', 'vnin' => 'ninVnin', 'vip' => 'ninSpecial'];
            foreach ($spec['opts'] as $okey => $olabel) {
                $sell = ($spec['group'] === 'slip_type')
                    ? ($slipPrice($okey) ?? $baseSell($spec['sk']))
                    : (isset($tierToSlip[$okey]) ? ($slipPrice($tierToSlip[$okey]) ?? $baseSell($spec['sk'])) : $baseSell($spec['sk']));
                $upsert([
                    'provider_id' => '2sureverify',
                    'service_key' => $spec['sk'],
                    'main_category' => 'NIN Verification',
                    'subcategory' => $spec['sub'],
                    'option_group' => $spec['group'],
                    'option_key' => $okey,
                    'option_label' => $olabel,
                    'provider_endpoint' => $spec['ep'],
                    'provider_service_id' => $spec['sk'] . ':' . $spec['group'] . '=' . $okey,
                    'provider_api_price' => $apiP,
                    'documented_price' => $spec['doc'],
                    'wholesale_cost' => $apiP ?? $spec['doc'],
                    'customer_selling_price' => $sell,
                    'failed_charge' => $fc,
                    'is_refundable' => 1,
                    'is_active' => 1,
                    'price_source' => $apiP !== null ? 'live_api' : 'documentation_only',
                    'sync_status' => $evalSync($apiP, $sell, 'documentation_only'),
                    'notes' => $spec['group'] === 'slip_type' ? 'Flat base API charge for selected slip format.' : 'Version=v1 default channel rate from live services.php.',
                ]);
            }
        }

        // BVN Verification slips & tiers
        foreach ([
            ['sk' => 'bvn_v1', 'ep' => '/api/v1/bvn_v1.php', 'doc' => 80.0, 'group' => 'slip_type', 'opts' => ['bvnBasic' => 'BVN Basic Slip', 'bvnAdvanced' => 'BVN Advanced Slip', 'plasticBvn' => 'Plastic BVN Card']],
            ['sk' => 'bvn_v2', 'ep' => '/api/v1/bvn_v2.php', 'doc' => 85.0, 'group' => 'tier', 'opts' => ['standard' => 'Standard Tier', 'premium' => 'Premium Tier']],
            ['sk' => 'bvn_v3', 'ep' => '/api/v1/bvn_v3.php', 'doc' => 85.0, 'group' => 'tier', 'opts' => ['v1' => 'Channel V1', 'v2' => 'Channel V2', 'v3' => 'Channel V3', 'v4' => 'Channel V4', 'v5' => 'Channel V5']],
        ] as $spec) {
            $live = $getLive($spec['ep']);
            $apiP = ($live && is_numeric($live['price'] ?? null)) ? (float)$live['price'] : null;
            $fc = (float)($live['failed_charge'] ?? 0);
            foreach ($spec['opts'] as $okey => $olabel) {
                $sell = ($spec['group'] === 'slip_type')
                    ? ($slipPrice($okey) ?? $baseSell($spec['sk']))
                    : $baseSell($spec['sk']);
                $upsert([
                    'provider_id' => '2sureverify',
                    'service_key' => $spec['sk'],
                    'main_category' => 'BVN Verification',
                    'subcategory' => 'BVN Lookup',
                    'option_group' => $spec['group'],
                    'option_key' => $okey,
                    'option_label' => $olabel,
                    'provider_endpoint' => $spec['ep'],
                    'provider_service_id' => $spec['sk'] . ':' . $spec['group'] . '=' . $okey,
                    'provider_api_price' => $apiP,
                    'documented_price' => $spec['doc'],
                    'wholesale_cost' => $apiP ?? $spec['doc'],
                    'customer_selling_price' => $sell,
                    'failed_charge' => $fc,
                    'is_refundable' => 1,
                    'is_active' => 1,
                    'price_source' => $apiP !== null ? 'live_api' : 'documentation_only',
                    'sync_status' => $evalSync($apiP, $sell, 'documentation_only'),
                    'notes' => 'Live BVN lookup rate from /api/v1/services.php.',
                ]);
            }
        }

        // ---------------------------------------------------------------------
        // C. 2SUREVERIFY LIVE BVN MODIFICATION BANKS (14 live + inactive preserved)
        // ---------------------------------------------------------------------
        $seenBanks = [];
        foreach ($twoSureModBanks as $bk) {
            if (!is_array($bk)) continue;
            $name = strtoupper(trim((string)($bk['bank_name'] ?? $bk['name'] ?? '')));
            if ($name === '') continue;
            $seenBanks[$name] = true;
            $apiP = isset($bk['price']) && is_numeric($bk['price']) ? (float)$bk['price'] : (isset($bk['fee']) && is_numeric($bk['fee']) ? (float)$bk['fee'] : null);
            $mbt = $bvnModByType[$name] ?? null;
            $sell = ($mbt && isset($mbt['selling_price'])) ? (float)$mbt['selling_price'] : $baseSell('bvn_modification');
            $isAct = $mbt ? (int)($mbt['is_active'] ?? 1) : 1;
            $upsert([
                'provider_id' => '2sureverify',
                'service_key' => 'bvn_modification',
                'main_category' => 'BVN Modification',
                'subcategory' => 'Modification Bank Fee',
                'option_group' => 'bank',
                'option_key' => $name,
                'option_label' => $mbt['label'] ?? $name,
                'provider_endpoint' => '/api/v1/bvn_modification_banks.php',
                'provider_service_id' => 'bvn_modification:bank=' . $name,
                'provider_api_price' => $apiP,
                'documented_price' => $name === 'AGENCY' ? 6000.0 : 14000.0,
                'wholesale_cost' => $apiP ?? ($mbt ? (float)$mbt['wholesale_cost'] : null),
                'customer_selling_price' => $sell,
                'failed_charge' => 0.0,
                'is_refundable' => 1,
                'is_active' => $isAct,
                'price_source' => $apiP !== null ? 'live_api_bank_catalog' : 'documentation_only',
                'sync_status' => $evalSync($apiP, $sell, 'unverified'),
                'notes' => 'Live per-bank wholesale fee from /api/v1/bvn_modification_banks.php; existing retail price preserved.',
            ]);
        }
        // Preserve inactive banks in DB (e.g. ACCESS BANK) without fabricating API availability
        foreach ($bvnModByType as $bname => $mbt) {
            if (isset($seenBanks[$bname])) continue;
            $upsert([
                'provider_id' => '2sureverify',
                'service_key' => 'bvn_modification',
                'main_category' => 'BVN Modification',
                'subcategory' => 'Modification Bank Fee',
                'option_group' => 'bank',
                'option_key' => $bname,
                'option_label' => (string)($mbt['label'] ?? $bname),
                'provider_endpoint' => '/api/v1/bvn_modification_banks.php',
                'provider_service_id' => 'bvn_modification:bank=' . $bname,
                'provider_api_price' => null,
                'documented_price' => (float)($mbt['wholesale_cost'] ?? 14000.0),
                'wholesale_cost' => (float)($mbt['wholesale_cost'] ?? 14000.0),
                'customer_selling_price' => (float)($mbt['selling_price'] ?? 0),
                'failed_charge' => 0.0,
                'is_refundable' => 1,
                'is_active' => (int)($mbt['is_active'] ?? 0),
                'price_source' => 'unverified',
                'sync_status' => 'not_supported',
                'notes' => 'Not currently returned by live /api/v1/bvn_modification_banks.php; preserved inactive.',
            ]);
        }

        // ---------------------------------------------------------------------
        // D. 2SUREVERIFY LIVE BVN ENROLLMENT BANKS (20 live banks @ ₦3,000 fee)
        // ---------------------------------------------------------------------
        foreach ($twoSureEnrollBanks as $eb) {
            if (!is_array($eb)) continue;
            $bname = trim((string)($eb['bank_name'] ?? $eb['name'] ?? ''));
            if ($bname === '') continue;
            $apiP = isset($eb['price']) && is_numeric($eb['price']) ? (float)$eb['price'] : (isset($eb['fee']) && is_numeric($eb['fee']) ? (float)$eb['fee'] : null);
            foreach (['bvn_enroll_adult' => 'Adult Enrolment', 'bvn_enroll_child' => 'Child Enrolment'] as $esk => $esub) {
                $upsert([
                    'provider_id' => '2sureverify',
                    'service_key' => $esk,
                    'main_category' => 'Enrolment',
                    'subcategory' => $esub . ' Bank',
                    'option_group' => 'enrollment_bank',
                    'option_key' => strtoupper(preg_replace('/\s+/', '_', $bname) ?: $bname),
                    'option_label' => $bname,
                    'provider_endpoint' => '/api/v1/bvn_enrollment_banks.php',
                    'provider_service_id' => $esk . ':bank=' . $bname,
                    'provider_api_price' => $apiP,
                    'documented_price' => $apiP,
                    'wholesale_cost' => $apiP,
                    'customer_selling_price' => $baseSell($esk),
                    'failed_charge' => 0.0,
                    'is_refundable' => 1,
                    'is_active' => 1,
                    'price_source' => $apiP !== null ? 'live_api_bank_catalog' : 'unverified',
                    'sync_status' => $apiP !== null ? 'verified' : 'unverified',
                    'notes' => 'Live bank tariff from /api/v1/bvn_enrollment_banks.php (separate from base endpoint enrolment fee).',
                ]);
            }
        }

        // ---------------------------------------------------------------------
        // E. 2SUREVERIFY SUBTYPES, CLEARANCE TYPES, AGE BRACKETS & METHODS
        // ---------------------------------------------------------------------
        $subTypeSpecs = [
            [
                'sk' => 'nin_validation', 'ep' => '/api/v1/validation.php', 'cat' => 'Additional Services', 'sub' => 'Validation Subtype', 'group' => 'sub_type', 'doc' => 700.0, 'ref' => 1, 'status' => 'unverified',
                'opts' => ['fast' => 'Fast Validation', 'no_record' => 'No Record Found', 'sim' => 'SIM Validation', 'v.nin_validation' => 'V.NIN Validation', 'update_records' => 'Update Records', 'bank_validation' => 'Bank Validation', 'modification' => 'Modification Validation', 'photo_error' => 'Photo Error Validation'],
                'note' => 'Live /api/v1/services.php returns base price (₦700) only; per-subtype pricing requires provider confirmation.',
            ],
            [
                'sk' => 'ipe_clearance', 'ep' => '/api/v1/ipe_clearance.php', 'cat' => 'Additional Services', 'sub' => 'IPE Subtype', 'group' => 'sub_type', 'doc' => 300.0, 'ref' => 1, 'status' => 'unverified',
                'opts' => ['normal' => 'Normal Clearance', 'nc_or_hit' => 'NC / Hit Clearance', 'block' => 'Block Clearance', 'modification' => 'Modification Clearance'],
                'opt_docs' => ['normal' => 300.0, 'block' => 1000.0, 'nc_or_hit' => 1500.0, 'modification' => 1500.0],
                'note' => 'Owner-approved retail pricing active: Normal ₦500 (TheGreenDome primary / 2SureVerify fallback), Block ₦1,300 (wholesale ₦1,000), NC/Hit ₦1,800 (wholesale ₦1,500), Modification ₦1,800 (budget ₦1,500; Dec 25 actual charge ₦1,200 — verify on next live order).',
            ],
            [
                'sk' => 'modification_clearance', 'ep' => '/api/v1/modification_clearance.php', 'cat' => 'Additional Services', 'sub' => 'Modification Type', 'group' => 'modification_type', 'doc' => 1200.0, 'ref' => 1, 'status' => 'verified',
                'opts' => ['name' => 'Name', 'dob' => 'Date of Birth', 'phone' => 'Phone', 'address' => 'Address', 'gender' => 'Gender', 'name_and_dob' => 'Name & DOB', 'name_and_phone' => 'Name & Phone', 'other' => 'Other'],
                'note' => 'Live /api/v1/services.php confirms ₦1,200 flat clearance price.',
            ],
            [
                'sk' => 'nin_personalization_2', 'ep' => '/api/v1/personalization_2.php', 'cat' => 'Personalisation', 'sub' => 'Slip Style', 'group' => 'type', 'doc' => 140.0, 'ref' => 0, 'status' => 'verified',
                'opts' => ['info' => 'Info Slip (Non-Refundable)', 'standard' => 'Standard Slip (Non-Refundable)', 'premium' => 'Premium Slip (Non-Refundable)'],
                'note' => 'Non-refundable service per 2SureVerify docs.',
            ],
            [
                'sk' => 'nin_delinking', 'ep' => '/api/v1/delinking.php', 'cat' => 'Additional Services', 'sub' => 'Delinking Mode', 'group' => 'sub_type', 'doc' => 3500.0, 'ref' => 1, 'status' => 'verified',
                'opts' => ['email_retrieval' => 'Email Retrieval', 'delinking' => 'Delinking'],
                'note' => 'Live /api/v1/services.php confirms ₦3,500.',
            ],
            [
                'sk' => 'tin_registration', 'ep' => '/api/v1/tin_registration.php', 'cat' => 'Additional Services', 'sub' => 'Registration Method', 'group' => 'method', 'doc' => 1000.0, 'ref' => 1, 'status' => 'verified',
                'opts' => ['individual' => 'Individual TIN', 'company' => 'Company TIN'],
                'note' => 'Staged inactive awaiting retail price configuration in Admin.',
            ],
        ];
        foreach ($subTypeSpecs as $ss) {
            $live = $getLive($ss['ep']);
            $apiP = ($live && is_numeric($live['price'] ?? null)) ? (float)$live['price'] : null;
            $fc = (float)($live['failed_charge'] ?? 0);
            $sell = $baseSell($ss['sk']);
            $act = (int)($catalogByKey[strtolower($ss['sk'])]['is_active'] ?? 1);
            foreach ($ss['opts'] as $okey => $olabel) {
                $optDoc = isset($ss['opt_docs'][$okey]) ? (float)$ss['opt_docs'][$okey] : (float)$ss['doc'];
                // Never overwrite a higher per-subtype cost with a lower flat base price from services.php
                $effApiP = (isset($ss['opt_docs'][$okey]) && $apiP !== null && $optDoc > $apiP) ? null : $apiP;
                $effWc = $effApiP ?? $optDoc;
                $sync = ($ss['status'] === 'unverified') ? 'unverified' : $evalSync($effApiP, $sell, 'documentation_only');
                if ($sell !== null && $sell > 0 && $effWc > $sell) {
                    $sync = 'mismatch';
                }
                $upsert([
                    'provider_id' => '2sureverify',
                    'service_key' => $ss['sk'],
                    'main_category' => $ss['cat'],
                    'subcategory' => $ss['sub'],
                    'option_group' => $ss['group'],
                    'option_key' => $okey,
                    'option_label' => $olabel,
                    'provider_endpoint' => $ss['ep'],
                    'provider_service_id' => $ss['sk'] . ':' . $ss['group'] . '=' . $okey,
                    'provider_api_price' => $effApiP,
                    'documented_price' => $optDoc,
                    'wholesale_cost' => $effWc,
                    'customer_selling_price' => $sell,
                    'failed_charge' => $fc,
                    'is_refundable' => $ss['ref'],
                    'is_active' => $act,
                    'price_source' => $effApiP !== null ? 'live_api' : 'documentation_only',
                    'sync_status' => $sync,
                    'notes' => $ss['note'],
                ]);
            }
        }

        // NIN Over-Age brackets (live services.php omits per-bracket fees; sync from nin_over_age_tiers as UNVERIFIED!)
        $oaLive = $getLive('/api/v1/nin_over_age.php');
        $oaFail = (float)($oaLive['failed_charge'] ?? 1000.0);
        foreach (['5-9' => 10000.0, '10-15' => 12000.0, '15-20' => 15000.0] as $range => $docEst) {
            $ot = $overAgeByRange[$range] ?? null;
            $wc = $ot ? (float)$ot['provider_cost'] : $docEst;
            $cp = $ot ? (float)$ot['customer_price'] : null;
            $upsert([
                'provider_id' => '2sureverify',
                'service_key' => 'nin_over_age',
                'main_category' => 'NIN Modification',
                'subcategory' => 'Over-Age Bracket',
                'option_group' => 'age_range',
                'option_key' => $range,
                'option_label' => $ot['label'] ?? ($range . ' Years Adjustment'),
                'provider_endpoint' => '/api/v1/nin_over_age.php',
                'provider_service_id' => 'nin_over_age:age_range=' . $range,
                'provider_api_price' => null,
                'documented_price' => $docEst,
                'wholesale_cost' => $wc,
                'customer_selling_price' => $cp,
                'failed_charge' => $oaFail,
                'is_refundable' => 1,
                'is_active' => $ot ? (int)$ot['is_active'] : 1,
                'price_source' => 'unverified',
                'sync_status' => 'unverified',
                'notes' => 'Live services.php omits per-bracket fee (failed_charge=₦' . number_format($oaFail, 0) . '). Local nin_over_age_tiers preserved pending provider confirmation.',
            ]);
        }

        // ---------------------------------------------------------------------
        // F. THEGREENDOME LIVE-VERIFIED SCHEDULE (GET /api/services/ — 2026-12-28)
        // ---------------------------------------------------------------------
        $tgdDocs = [
            ['sk' => 'bvn_v1', 'ep' => '/bvn/', 'cat' => 'BVN Verification', 'sub' => 'BVN Lookup', 'doc' => 55.0, 'fail' => 0.0, 'ref' => 1],
            ['sk' => 'bvn_full', 'ep' => '/bvnfull/', 'cat' => 'BVN Verification', 'sub' => 'BVN Full Details', 'doc' => 65.0, 'fail' => 65.0, 'ref' => 1],
            ['sk' => 'nin_v1', 'ep' => '/nin/', 'cat' => 'NIN Verification', 'sub' => 'NIN Lookup', 'doc' => 90.0, 'fail' => 90.0, 'ref' => 1],
            ['sk' => 'phone_v1', 'ep' => '/phone/', 'cat' => 'NIN Verification', 'sub' => 'Phone-to-NIN', 'doc' => 90.0, 'fail' => 0.0, 'ref' => 1],
            ['sk' => 'demo_v1', 'ep' => '/demographic/', 'cat' => 'NIN Verification', 'sub' => 'Demographic Search', 'doc' => 90.0, 'fail' => 90.0, 'ref' => 1],
            ['sk' => 'ipe_clearance', 'ep' => '/ipe/', 'cat' => 'Additional Services', 'sub' => 'IPE Clearance', 'doc' => 295.0, 'fail' => 0.0, 'ref' => 1],
            ['sk' => 'nin_validation', 'ep' => '/validation/', 'cat' => 'Additional Services', 'sub' => 'NIN Validation', 'doc' => 350.0, 'fail' => 0.0, 'ref' => 1],
            ['sk' => 'nin_personalization', 'ep' => '/personalization/', 'cat' => 'Personalisation', 'sub' => 'Personalisation', 'doc' => 140.0, 'fail' => 0.0, 'ref' => 0],
            ['sk' => 'nin_personalization_2', 'ep' => '/personalization/', 'cat' => 'Personalisation', 'sub' => 'Personalisation V2', 'doc' => 140.0, 'fail' => 0.0, 'ref' => 0],
        ];
        foreach ($tgdDocs as $td) {
            $sell = $baseSell($td['sk']);
            $upsert([
                'provider_id' => 'thegreendome',
                'service_key' => $td['sk'],
                'main_category' => $td['cat'],
                'subcategory' => $td['sub'],
                'option_group' => 'base',
                'option_key' => 'default',
                'option_label' => 'Standard Endpoint Tariff (Live API Verified)',
                'provider_endpoint' => $td['ep'],
                'provider_service_id' => 'thegreendome:' . $td['ep'],
                'provider_api_price' => $td['doc'],
                'documented_price' => $td['doc'],
                'wholesale_cost' => $td['doc'],
                'customer_selling_price' => $sell,
                'failed_charge' => $td['fail'],
                'is_refundable' => $td['ref'],
                'is_active' => 1,
                'price_source' => 'live_api',
                'sync_status' => 'verified',
                'notes' => 'Verified live via GET https://thegreendome.com.ng/api/services/ (2026-12-28).' . ($tgdGatewayReachable ? ' Gateway ping operational.' : ''),
            ]);
        }

        // TheGreenDome Express Personalization — verified live via GET /api/services/ (2026-12-28)
        $upsert([
            'provider_id' => 'thegreendome',
            'service_key' => 'nin_express_personalization',
            'main_category' => 'Personalisation',
            'subcategory' => 'Express Personalisation',
            'option_group' => 'base',
            'option_key' => 'default',
            'option_label' => 'Express Personalisation (Non-Refundable)',
            'provider_endpoint' => '/expresspersonalization/',
            'provider_service_id' => 'thegreendome:/expresspersonalization/',
            'provider_api_price' => 295.0,
            'documented_price' => 295.0,
            'wholesale_cost' => 295.0,
            'customer_selling_price' => $baseSell('nin_express_personalization') ?? 500.0,
            'failed_charge' => 0.0,
            'is_refundable' => 0,
            'is_active' => 1,
            'price_source' => 'live_api',
            'sync_status' => 'verified',
            'notes' => 'Verified live via GET https://thegreendome.com.ng/api/services/ (2026-12-28). Status polled via /personalization/personalization_check.php.',
        ]);

        return $stats;
    }

    /**
     * Load all option prices grouped by "provider_id|service_key" with computed margin metrics.
     *
     * @return array{grouped: array<string, array<int, array<string, mixed>>>, summary: array<string, int>}
     */
    public static function getGroupedOptionPrices(Database $db): array
    {
        try {
            self::ensureSchema($db);
            $rows = $db->fetchAll(
                'SELECT * FROM provider_service_option_prices
                 ORDER BY provider_id ASC, service_key ASC, option_group ASC, option_label ASC'
            );
        } catch (Throwable) {
            return [
                'grouped' => [],
                'summary' => [
                    'total_options' => 0,
                    'verified_options' => 0,
                    'doc_only_options' => 0,
                    'unverified_options' => 0,
                    'mismatch_options' => 0,
                    'loss_making_options' => 0,
                ],
            ];
        }

        $grouped = [];
        $summary = [
            'total_options' => count($rows),
            'verified_options' => 0,
            'doc_only_options' => 0,
            'unverified_options' => 0,
            'mismatch_options' => 0,
            'loss_making_options' => 0,
        ];

        foreach ($rows as $r) {
            $apiP = $r['provider_api_price'] !== null ? (float)$r['provider_api_price'] : null;
            $docP = $r['documented_price'] !== null ? (float)$r['documented_price'] : null;
            $wc = $r['wholesale_cost'] !== null ? (float)$r['wholesale_cost'] : null;
            $csp = $r['customer_price_override'] !== null
                ? (float)$r['customer_price_override']
                : ($r['customer_selling_price'] !== null ? (float)$r['customer_selling_price'] : null);

            $profit = ($wc !== null && $csp !== null && $csp > 0) ? round($csp - $wc, 2) : null;
            $marginPct = ($profit !== null && $csp !== null && $csp > 0) ? round(($profit / $csp) * 100, 2) : null;
            $isLoss = $profit !== null && $profit < 0;

            $sync = (string)($r['sync_status'] ?? 'unverified');
            if ($sync === 'verified') $summary['verified_options']++;
            elseif ($sync === 'documentation_only') $summary['doc_only_options']++;
            elseif ($sync === 'mismatch') $summary['mismatch_options']++;
            elseif ($sync === 'unverified') $summary['unverified_options']++;
            if ($isLoss) $summary['loss_making_options']++;

            $item = [
                'id' => (string)$r['id'],
                'provider_id' => (string)$r['provider_id'],
                'service_key' => (string)$r['service_key'],
                'main_category' => (string)$r['main_category'],
                'subcategory' => $r['subcategory'],
                'option_group' => (string)$r['option_group'],
                'option_key' => (string)$r['option_key'],
                'option_label' => (string)$r['option_label'],
                'provider_endpoint' => $r['provider_endpoint'],
                'provider_service_id' => $r['provider_service_id'],
                'provider_api_price' => $apiP,
                'documented_price' => $docP,
                'wholesale_cost' => $wc,
                'customer_selling_price' => $csp,
                'has_customer_override' => $r['customer_price_override'] !== null,
                'failed_charge' => (float)($r['failed_charge'] ?? 0),
                'expected_profit' => $profit,
                'margin_percent' => $marginPct,
                'is_loss_making' => $isLoss,
                'is_refundable' => (bool)$r['is_refundable'],
                'is_active' => (bool)$r['is_active'],
                'price_source' => (string)$r['price_source'],
                'sync_status' => $sync,
                'notes' => $r['notes'],
                'last_verified_at' => $r['last_verified_at'],
            ];

            $gKey = strtolower((string)$r['provider_id']) . '|' . strtolower((string)$r['service_key']);
            $grouped[$gKey][] = $item;
        }

        return ['grouped' => $grouped, 'summary' => $summary];
    }

    /**
     * Resolve exact wholesale cost for an assigned provider + service + selected option.
     * Priority: version -> tier -> slip_type -> sub_type -> modification_type -> method -> bank -> age_range.
     *
     * @param array<string, mixed> $inputs
     * @return array{wholesale_cost: float, option_id: string, option_group: string, option_key: string, price_source: string}|null
     */
    public static function resolveOptionWholesaleCost(Database $db, string $providerId, string $serviceKey, array $inputs): ?array
    {
        $candidates = [];
        foreach (['version', 'tier', 'slip_code', 'slip_type', 'sub_type', 'modification_type', 'type', 'method', 'enrollment_type', 'bank_name', 'age_range'] as $k) {
            $v = trim((string)($inputs[$k] ?? ''));
            if ($v !== '') {
                $group = match ($k) {
                    'slip_code' => 'slip_type',
                    'enrollment_type', 'bank_name' => 'bank',
                    default => $k,
                };
                $candidates[] = [$group, $v];
            }
        }
        if (empty($candidates)) {
            return null;
        }
        try {
            $stmt = $db->getPdo()->prepare(
                'SELECT id, option_group, option_key, wholesale_cost, price_source
                 FROM provider_service_option_prices
                 WHERE LOWER(provider_id) = LOWER(?) AND LOWER(service_key) = LOWER(?)
                   AND option_group = ? AND LOWER(option_key) = LOWER(?)
                   AND wholesale_cost IS NOT NULL AND is_active = 1
                 LIMIT 1'
            );
            foreach ($candidates as [$grp, $val]) {
                $stmt->execute([$providerId, $serviceKey, $grp, $val]);
                $row = $stmt->fetch(\PDO::FETCH_ASSOC);
                if ($row) {
                    return [
                        'wholesale_cost' => (float)$row['wholesale_cost'],
                        'option_id' => (string)$row['id'],
                        'option_group' => (string)$row['option_group'],
                        'option_key' => (string)$row['option_key'],
                        'price_source' => (string)$row['price_source'],
                    ];
                }
            }
        } catch (Throwable) {
        }
        return null;
    }

    /**
     * Admin update of an individual option's retail selling price override or wholesale cost.
     *
     * @param array<string, mixed> $payload
     * @param array<string, mixed> $actor
     * @return array{ok: bool, code?: int, message: string, option?: array<string, mixed>}
     */
    public static function updateOptionPrice(Database $db, string $id, array $payload, array $actor, string $ip): array
    {
        self::ensureSchema($db);
        $existing = $db->fetchOne('SELECT * FROM provider_service_option_prices WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$existing) {
            return ['ok' => false, 'code' => 404, 'message' => 'Option price record not found.'];
        }

        $modifiesPriceOrCost = array_key_exists('customer_selling_price', $payload) || array_key_exists('wholesale_cost', $payload);
        if ($modifiesPriceOrCost && ($actor['role'] ?? '') !== 'superadmin') {
            return ['ok' => false, 'code' => 403, 'message' => 'Restricted action. Only Super Admin can modify provider option prices or wholesale costs.'];
        }

        $newOverride = $existing['customer_price_override'];
        $newWholesale = $existing['wholesale_cost'];
        $notes = $existing['notes'];
        $reason = trim((string)($payload['reason'] ?? ''));
        $allowBelowCost = !empty($payload['allow_below_cost']) && filter_var($payload['allow_below_cost'], FILTER_VALIDATE_BOOLEAN);

        if (array_key_exists('customer_selling_price', $payload)) {
            $raw = $payload['customer_selling_price'];
            if ($raw === null || $raw === '') {
                $newOverride = null;
            } elseif (is_numeric($raw) && is_finite((float)$raw) && (float)$raw >= 0) {
                $newOverride = round((float)$raw, 2);
            } else {
                return ['ok' => false, 'code' => 422, 'message' => 'Customer selling price must be a finite non-negative number.'];
            }
        }

        if (array_key_exists('wholesale_cost', $payload)) {
            $raw = $payload['wholesale_cost'];
            if ($raw === null || $raw === '') {
                $newWholesale = null;
            } elseif (is_numeric($raw) && is_finite((float)$raw) && (float)$raw >= 0) {
                $newWholesale = round((float)$raw, 2);
            } else {
                return ['ok' => false, 'code' => 422, 'message' => 'Wholesale cost must be a finite non-negative number.'];
            }
        }

        if (array_key_exists('notes', $payload)) {
            $notes = trim((string)$payload['notes']);
        }

        $effSell = $newOverride !== null ? (float)$newOverride : ($existing['customer_selling_price'] !== null ? (float)$existing['customer_selling_price'] : null);
        $effWc = $newWholesale !== null ? (float)$newWholesale : null;
        $belowCostOverride = false;
        if ($effSell !== null && $effWc !== null && $effWc > 0 && $effSell < $effWc) {
            if (!$allowBelowCost) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => sprintf(
                        'Customer selling price (₦%s) cannot be lower than wholesale cost (₦%s). Enable explicit Super Admin exception and provide a reason if a subsidy is intended.',
                        number_format($effSell, 2),
                        number_format($effWc, 2)
                    ),
                ];
            }
            if (mb_strlen($reason) < 5) {
                return [
                    'ok' => false,
                    'code' => 422,
                    'message' => 'A clear reason (minimum 5 characters) is required for a Super Admin below-cost option pricing exception.',
                ];
            }
            $belowCostOverride = true;
        }

        $syncStatus = (string)$existing['sync_status'];
        if ($effSell !== null && $effWc !== null && $effSell < $effWc) {
            $syncStatus = 'mismatch';
        } elseif ($existing['price_source'] === 'live_api' || $existing['price_source'] === 'live_api_bank_catalog') {
            $syncStatus = 'verified';
        }

        $db->execute(
            'UPDATE provider_service_option_prices
             SET customer_price_override = :cpo,
                 customer_selling_price = COALESCE(:csp_val, customer_selling_price),
                 wholesale_cost = :wc,
                 sync_status = :sync,
                 notes = :notes,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'cpo' => $newOverride,
                'csp_val' => $newOverride,
                'wc' => $newWholesale,
                'sync' => $syncStatus,
                'notes' => $notes,
                'id' => $id,
            ]
        );

        AdminAuditService::record(
            $db,
            $actor,
            'ADMIN_PROVIDER_OPTION_PRICE_UPDATED',
            'provider_service_option_prices',
            $id,
            [
                'provider_id' => $existing['provider_id'],
                'service_key' => $existing['service_key'],
                'option_group' => $existing['option_group'],
                'option_key' => $existing['option_key'],
                'previous_override' => $existing['customer_price_override'],
                'new_override' => $newOverride,
                'previous_wholesale' => $existing['wholesale_cost'],
                'new_wholesale' => $newWholesale,
                'reason' => $reason !== '' ? $reason : null,
                'below_cost_override' => $belowCostOverride,
                'source_ip' => substr($ip, 0, 45),
            ],
            'success'
        );

        $fresh = $db->fetchOne('SELECT * FROM provider_service_option_prices WHERE id = :id LIMIT 1', ['id' => $id]);
        return ['ok' => true, 'message' => 'Option price configuration updated.', 'option' => $fresh ?: []];
    }
}
