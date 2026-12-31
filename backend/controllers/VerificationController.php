<?php
/**
 * @file VerificationController.php
 * Sovereign Identity Verification & Modification Controller
 * Supports Veripine and 2SureVerify Providers with atomic debit, honest provider checks & auto-refund
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Exception;
use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;
use HambakTech\Core\SchemaSync;
use HambakTech\Services\WalletService;
use HambakTech\Services\FootprintService;
use HambakTech\Services\CustomerNotificationDispatcher;
use HambakTech\Services\PinSecurityService;
use HambakTech\Services\ReferralEngineService;
use HambakTech\Services\ResultDocumentService;
use HambakTech\Services\FulfilmentRouterService;
use HambakTech\Services\StatusNormalizationService;
use HambakTech\Services\ProviderCostExtractor;
use HambakTech\Services\ProviderResponseSanitizer;
use HambakTech\Services\IdentityNormalizationService;
use HambakTech\Services\ServiceVisibilityService;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;
use HambakTech\Adapters\Verification\VeripineAdapter;
use HambakTech\Adapters\Verification\TheGreenDomeAdapter;

class VerificationController
{
    private Database $db;
    private WalletService $walletService;

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->walletService = new WalletService();
    }

    public static function ensureSlipSchemaAndDefaults(Database $db): void
    {
        static $checked = false;
        if ($checked || SchemaSync::isStampFresh('verification_slip_schema_defaults', 86400)) {
            $checked = true;
            return;
        }
        $checked = true;
        SchemaSync::markStampFresh('verification_slip_schema_defaults');
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS slip_templates (
                    id VARCHAR(50) PRIMARY KEY,
                    slip_code VARCHAR(64) NULL,
                    name VARCHAR(191) NOT NULL,
                    category VARCHAR(50) NOT NULL DEFAULT "NIN",
                    price DECIMAL(15, 2) NULL,
                    demo_image_url VARCHAR(500) NULL,
                    description TEXT NULL,
                    supported_service VARCHAR(100) NOT NULL DEFAULT "all_nin",
                    is_active TINYINT(1) NOT NULL DEFAULT 1,
                    display_order INT NOT NULL DEFAULT 1,
                    is_recommended TINYINT(1) NOT NULL DEFAULT 0,
                    badge VARCHAR(50) NULL,
                    watermark_text VARCHAR(100) DEFAULT "SAMPLE SPECIMEN",
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            $cols = [
                'slip_code' => 'ADD COLUMN slip_code VARCHAR(64) NULL AFTER id',
                'price' => 'ADD COLUMN price DECIMAL(15, 2) NULL AFTER category',
                'is_recommended' => 'ADD COLUMN is_recommended TINYINT(1) NOT NULL DEFAULT 0 AFTER display_order',
                'watermark_text' => 'ADD COLUMN watermark_text VARCHAR(100) DEFAULT "SAMPLE SPECIMEN"',
            ];
            foreach ($cols as $col => $clause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "slip_templates" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE slip_templates {$clause}");
                }
            }

            $idempExists = $db->fetchOne(
                'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "verification_records" AND COLUMN_NAME = "idempotency_key"'
            );
            if (!$idempExists) {
                $db->execute('ALTER TABLE verification_records ADD COLUMN idempotency_key VARCHAR(120) NULL AFTER has_slip');
            }

            $canonicalCount = $db->fetchOne(
                'SELECT COUNT(*) as cnt FROM slip_templates WHERE category = "NIN" AND slip_code IN ("ninBasic", "ninRegular", "ninStandard", "ninPremium", "ninVnin")'
            );
            if ((int)($canonicalCount['cnt'] ?? 0) === 0) {
                // Remove old unconfigured placeholder NIN slips once when migrating to the 5 canonical NIN slip formats
                $db->execute(
                    'DELETE FROM slip_templates WHERE id IN ("tpl_nin_long", "tpl_nin_plastic", "tpl_nin_improved") AND (slip_code IS NULL OR slip_code = "")'
                );

                $ninDefaults = [
                    [
                        'id' => 'tpl_nin_basic',
                        'slip_code' => 'ninBasic',
                        'name' => 'Basic Slip',
                        'category' => 'NIN',
                        'price' => 200.00,
                        'demo_image_url' => '/assets/aistudio/IMG_0486_66e12609.jpeg',
                        'description' => 'Essential NIN verification layout showing core biodata details, verified photograph, and transaction reference.',
                        'supported_service' => 'all_nin',
                        'is_active' => 1,
                        'display_order' => 1,
                        'is_recommended' => 0,
                        'badge' => null,
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_nin_regular',
                        'slip_code' => 'ninRegular',
                        'name' => 'Regular Slip',
                        'category' => 'NIN',
                        'price' => 200.00,
                        'demo_image_url' => '/assets/aistudio/IMG_0485_9e5b9616.png',
                        'description' => 'Standard full-page verification report displaying complete citizen details, photograph, and tracking details.',
                        'supported_service' => 'all_nin',
                        'is_active' => 1,
                        'display_order' => 2,
                        'is_recommended' => 0,
                        'badge' => null,
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_nin_standard',
                        'slip_code' => 'ninStandard',
                        'name' => 'Standard Slip',
                        'category' => 'NIN',
                        'price' => 200.00,
                        'demo_image_url' => '/assets/aistudio/IMG_0483_23e1a1e1.png',
                        'description' => 'Long-form standard verification layout with full demographic attributes, residential info, and QR reference.',
                        'supported_service' => 'all_nin',
                        'is_active' => 1,
                        'display_order' => 3,
                        'is_recommended' => 1,
                        'badge' => 'Recommended',
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_nin_premium',
                        'slip_code' => 'ninPremium',
                        'name' => 'Premium Slip',
                        'category' => 'NIN',
                        'price' => 250.00,
                        'demo_image_url' => '/assets/aistudio/IMG_0484_0fb633df.png',
                        'description' => 'High-clarity compact card layout with verified photograph, structured biodata, and QR verification tag.',
                        'supported_service' => 'all_nin',
                        'is_active' => 1,
                        'display_order' => 4,
                        'is_recommended' => 0,
                        'badge' => 'Premium Card',
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_nin_vnin',
                        'slip_code' => 'ninVnin',
                        'name' => 'VNIN Slip',
                        'category' => 'NIN',
                        'price' => 250.00,
                        'demo_image_url' => '/assets/aistudio/IMG_0483_23e1a1e1.png',
                        'description' => 'Virtual NIN verification slip format tailored for institutional onboarding and third-party KYC compliance.',
                        'supported_service' => 'all_nin',
                        'is_active' => 1,
                        'display_order' => 5,
                        'is_recommended' => 0,
                        'badge' => 'Virtual NIN',
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_nin_special',
                        'slip_code' => 'ninSpecial',
                        'name' => 'Special Slip',
                        'category' => 'NIN',
                        'price' => 550.00,
                        'demo_image_url' => '/assets/aistudio/IMG_0603_1ff5c6a0.jpeg',
                        'description' => 'Official Special NIN Slip PDF issued via 2SureVerify.',
                        'supported_service' => 'all_nin',
                        'is_active' => 1,
                        'display_order' => 6,
                        'is_recommended' => 0,
                        'badge' => 'Special Slip',
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                ];

                foreach ($ninDefaults as $d) {
                    $db->execute(
                        'INSERT IGNORE INTO slip_templates
                         (id, slip_code, name, category, price, demo_image_url, description, supported_service, is_active, display_order, is_recommended, badge, watermark_text)
                         VALUES (:id, :slip_code, :name, :category, :price, :demo_image_url, :description, :supported_service, :is_active, :display_order, :is_recommended, :badge, :watermark_text)',
                        $d
                    );
                }
            }

            // Guarantee ninSpecial exists non-destructively even on pre-seeded databases
            $specialExists = $db->fetchOne(
                'SELECT id FROM slip_templates WHERE LOWER(slip_code) = "ninspecial" OR id = "tpl_nin_special" LIMIT 1'
            );
            if (!$specialExists) {
                $db->execute(
                    'INSERT IGNORE INTO slip_templates
                     (id, slip_code, name, category, price, demo_image_url, description, supported_service, is_active, display_order, is_recommended, badge, watermark_text)
                     VALUES ("tpl_nin_special", "ninSpecial", "Special Slip", "NIN", 550.00, "/assets/aistudio/IMG_0603_1ff5c6a0.jpeg", "Official Special NIN Slip PDF issued via 2SureVerify.", "all_nin", 1, 6, 0, "Special Slip", "SAMPLE SPECIMEN")'
                );
            }

            // Seed canonical BVN Slip Templates (BVN Basic, Advanced Stamp, Plastic BVN, Bank BVN)
            $bvnCanonicalCount = $db->fetchOne(
                'SELECT COUNT(*) as cnt FROM slip_templates WHERE category = "BVN" AND slip_code IN ("bvnBasic", "bvnAdvanced", "plasticBvn", "bankBvn")'
            );
            if ((int)($bvnCanonicalCount['cnt'] ?? 0) === 0) {
                $db->execute(
                    'DELETE FROM slip_templates WHERE id IN ("tpl_bvn_standard", "tpl_bvn_plastic") AND (slip_code IS NULL OR slip_code = "")'
                );

                $bvnDefaults = [
                    [
                        'id' => 'tpl_bvn_basic',
                        'slip_code' => 'bvnBasic',
                        'name' => 'BVN Basic',
                        'category' => 'BVN',
                        'price' => 250.00,
                        'demo_image_url' => '/assets/slips/bvn_basic.jpg',
                        'description' => 'Essential CBN BVN verification slip showing verified full name, 11-digit BVN, portrait photograph, phone number, and date of birth.',
                        'supported_service' => 'all_bvn',
                        'is_active' => 1,
                        'display_order' => 1,
                        'is_recommended' => 0,
                        'badge' => null,
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_bvn_advanced',
                        'slip_code' => 'bvnAdvanced',
                        'name' => 'Advanced Stamp',
                        'category' => 'BVN',
                        'price' => 300.00,
                        'demo_image_url' => '/assets/slips/bvn_advanced.jpg',
                        'description' => 'Stamped NIBSS BVN verification report featuring QR authentication badge, full demographic records, enrollment details, and compliance seal.',
                        'supported_service' => 'all_bvn',
                        'is_active' => 1,
                        'display_order' => 2,
                        'is_recommended' => 1,
                        'badge' => 'Recommended',
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_bvn_plastic_card',
                        'slip_code' => 'plasticBvn',
                        'name' => 'Plastic BVN',
                        'category' => 'BVN',
                        'price' => 350.00,
                        'demo_image_url' => '/assets/slips/bvn_plastic.jpg',
                        'description' => 'Compact biometric plastic BVN card layout with portrait photo, CBN security pattern, and scannable verification QR code.',
                        'supported_service' => 'all_bvn',
                        'is_active' => 1,
                        'display_order' => 3,
                        'is_recommended' => 0,
                        'badge' => 'Plastic Card',
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                    [
                        'id' => 'tpl_bvn_bank',
                        'slip_code' => 'bankBvn',
                        'name' => 'Bank BVN',
                        'category' => 'BVN',
                        'price' => 300.00,
                        'demo_image_url' => '/assets/slips/bvn_bank.jpg',
                        'description' => 'Formal institutional Bank BVN verification certificate formatted for commercial bank onboarding, corporate KYC, and audit compliance.',
                        'supported_service' => 'all_bvn',
                        'is_active' => 1,
                        'display_order' => 4,
                        'is_recommended' => 0,
                        'badge' => 'Bank Format',
                        'watermark_text' => 'SAMPLE SPECIMEN',
                    ],
                ];

                foreach ($bvnDefaults as $bd) {
                    $db->execute(
                        'INSERT IGNORE INTO slip_templates
                         (id, slip_code, name, category, price, demo_image_url, description, supported_service, is_active, display_order, is_recommended, badge, watermark_text)
                         VALUES (:id, :slip_code, :name, :category, :price, :demo_image_url, :description, :supported_service, :is_active, :display_order, :is_recommended, :badge, :watermark_text)',
                        $bd
                    );
                }
            }

            // Ensure demo_v1 supports slip_type selection seamlessly inside NIN Verification
            $db->execute(
                'UPDATE service_catalogue
                 SET slip_type_supported = 1,
                     required_fields = :rf
                 WHERE service_key = "demo_v1" AND slip_type_supported = 0',
                ['rf' => '["firstname", "lastname", "dob", "gender", "slip_type"]']
            );

            // BVN Retrieval by Phone is async JSON retrieval (first_name, last_name, phone) with no official provider slip PDF
            $db->execute(
                'UPDATE service_catalogue
                 SET slip_type_supported = 0,
                     required_fields = :rf
                 WHERE service_key = "bvn_retrieval"
                   AND COALESCE(fulfilment_mode, "") <> "internal_manual"',
                ['rf' => '["first_name", "last_name", "phone"]']
            );
        } catch (Throwable $e) {
            error_log('[Slip Schema/Seed Notice]: ' . $e->getMessage());
        }
    }

    public static function formatSlipRow(array $row): array
    {
        $row['is_active'] = (bool)($row['is_active'] ?? true);
        $row['display_order'] = (int)($row['display_order'] ?? 1);
        $row['is_recommended'] = (bool)($row['is_recommended'] ?? false);
        $row['price'] = isset($row['price']) && $row['price'] !== null ? (float)$row['price'] : null;
        return $row;
    }

    private function resolveActiveProviderId(?string $serviceProvider = null): string
    {
        $allowed = ['2sureverify', 'veripine', 'thegreendome'];
        try {
            $setting = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "active_verification_provider"');
            if ($setting && !empty($setting['setting_value'])) {
                $val = strtolower(trim((string)$setting['setting_value']));
                if (in_array($val, $allowed, true)) {
                    $provRow = $this->db->fetchOne('SELECT is_active FROM providers WHERE id = :id LIMIT 1', ['id' => $val]);
                    if (!$provRow || (bool)$provRow['is_active']) {
                        return $val;
                    }
                }
            }
            $defaultRow = $this->db->fetchOne('SELECT id FROM providers WHERE provider_type IN ("identity", "verification") AND is_default = 1 AND is_active = 1 LIMIT 1');
            if ($defaultRow && !empty($defaultRow['id'])) {
                return strtolower((string)$defaultRow['id']);
            }
        } catch (Throwable) {
        }
        if (!empty($serviceProvider) && in_array(strtolower($serviceProvider), $allowed, true)) {
            return strtolower($serviceProvider);
        }
        return '2sureverify';
    }

    private function resolveProviderChain(string $categoryKey, ?string $serviceProvider = null, bool $requirePdfProvider = false, bool $explicitServiceRoute = false, string $serviceKey = ''): array
    {
        $allowed = ['2sureverify', 'veripine', 'thegreendome'];
        $settings = [];
        try {
            $rows = $this->db->fetchAll(
                'SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ("active_verification_provider", "bvn_primary_provider", "bvn_fallback_provider", "bvn_auto_fallback", "identity_auto_fallback", "provider_integration_settings")'
            );
            foreach ($rows as $r) {
                $settings[$r['setting_key']] = (string)$r['setting_value'];
            }
        } catch (Throwable) {
        }

        $integ = !empty($settings['provider_integration_settings'])
            ? (json_decode($settings['provider_integration_settings'], true) ?: [])
            : [];

        $activeMap = ['2sureverify' => true, 'veripine' => true, 'thegreendome' => false];
        try {
            $provRows = $this->db->fetchAll('SELECT id, is_active FROM providers WHERE id IN ("2sureverify", "veripine", "thegreendome")');
            foreach ($provRows as $pr) {
                $activeMap[strtolower((string)$pr['id'])] = (bool)$pr['is_active'];
            }
        } catch (Throwable) {
        }

        $twoSure = new TwoSureVerifyAdapter();
        $veripine = new VeripineAdapter();
        $theGreenDome = new TheGreenDomeAdapter();
        $adapters = [
            '2sureverify' => $twoSure,
            'veripine' => $veripine,
            'thegreendome' => $theGreenDome,
        ];
        $skLower = strtolower(trim($serviceKey));
        $isInstantNinSku = in_array($skLower, ['nin_v1', 'nin_v2', 'nin_v3', 'phone_v1', 'phone_v2', 'phone_v3', 'demo_v1', 'demo_v2', 'demo_v3', 'vnin_verification'], true);
        $isInstantBvnSku = in_array($skLower, ['bvn_v1', 'bvn_v2', 'bvn_v3'], true);

        $tgdSupported = ($serviceKey === '')
            || \HambakTech\Services\FulfilmentRouterService::isSupportedByTheGreenDome($serviceKey, $categoryKey);
        // Never allow silent cross-subtype failover (e.g., nin_v2/v3 -> nin_v1, bvn_v2/v3 -> bvn_v1)
        $tgdFallbackSupported = $tgdSupported;

        $usable = [
            '2sureverify' => $activeMap['2sureverify'] && $twoSure->hasCredentials(),
            'veripine' => $activeMap['veripine'] && $veripine->hasCredentials(),
            'thegreendome' => $tgdSupported && $activeMap['thegreendome'] && $theGreenDome->hasCredentials(),
        ];
        $usableFallback = [
            '2sureverify' => $usable['2sureverify'],
            'veripine' => $usable['veripine'],
            'thegreendome' => $tgdFallbackSupported && $activeMap['thegreendome'] && $theGreenDome->hasCredentials(),
        ];

        $svcProvClean = strtolower(trim((string)$serviceProvider));
        $isExplicit = $explicitServiceRoute || in_array($svcProvClean, $allowed, true);

        $isBvn = ($categoryKey === 'bvn_verification');
        if ($isBvn) {
            if ($requirePdfProvider && !empty($usable['2sureverify'])) {
                $primary = '2sureverify';
            } elseif ($isExplicit && in_array($svcProvClean, $allowed, true) && !empty($usable[$svcProvClean])) {
                $primary = $svcProvClean;
            } else {
                $primary = strtolower(trim((string)($settings['bvn_primary_provider'] ?? '')));
                if (!in_array($primary, $allowed, true) || empty($usable[$primary])) {
                    $primary = ($svcProvClean !== '' && in_array($svcProvClean, $allowed, true) && !empty($usable[$svcProvClean]))
                        ? $svcProvClean
                        : $this->resolveActiveProviderId($serviceProvider);
                }
            }
            $autoFallbackRaw = $settings['bvn_auto_fallback'] ?? ($integ['auto_failover_enabled'] ?? '1');
            $autoFallback = filter_var($autoFallbackRaw, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            $autoFallback = $autoFallback === null ? true : $autoFallback;
            $fallback = strtolower(trim((string)($settings['bvn_fallback_provider'] ?? ($primary === '2sureverify' ? 'thegreendome' : '2sureverify'))));
            if ($requirePdfProvider) {
                // PDF-required orders must NEVER silently fail over to non-PDF providers.
                $fallbackCandidates = [];
            } elseif ($fallback === 'none') {
                $fallbackCandidates = [];
            } elseif ($primary === '2sureverify' && $isInstantBvnSku) {
                $fallbackCandidates = array_values(array_unique(array_filter(
                    [$fallback, 'thegreendome', 'veripine'],
                    static fn (string $c): bool => $c !== '' && $c !== 'none'
                )));
            } else {
                $fallbackCandidates = [$fallback];
            }
        } else {
            if ($requirePdfProvider && !empty($usable['2sureverify'])) {
                // Instant NIN/Phone/Demographic/VNIN verification slips require a PDF-capable primary provider.
                $primary = '2sureverify';
            } elseif ($isExplicit && in_array($svcProvClean, $allowed, true) && !empty($usable[$svcProvClean])) {
                $primary = $svcProvClean;
            } else {
                $primary = $this->resolveActiveProviderId($serviceProvider);
                if ($requirePdfProvider && !empty($usable['2sureverify'])) {
                    $primary = '2sureverify';
                }
            }
            $autoFallbackRaw = $settings['identity_auto_fallback'] ?? ($integ['auto_failover_enabled'] ?? '1');
            $autoFallback = filter_var($autoFallbackRaw, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            $autoFallback = $autoFallback === null ? true : $autoFallback;
            $cfgFb = strtolower(trim((string)($integ['fallback_identity_provider'] ?? '')));
            if ($requirePdfProvider) {
                // Never silently fail over a PDF-required order to TheGreenDome or Veripine (no PDF slip output).
                $fallbackCandidates = $primary === '2sureverify' ? [] : ['2sureverify'];
            } elseif ($primary === '2sureverify' && $isInstantNinSku) {
                if ($cfgFb === 'none') {
                    $fallbackCandidates = [];
                } elseif ($skLower === 'vnin_verification') {
                    $fallbackCandidates = ['veripine'];
                } else {
                    $fallbackCandidates = array_values(array_unique(array_filter(
                        [$cfgFb, 'thegreendome', 'veripine'],
                        static fn (string $c): bool => $c !== '' && $c !== 'none'
                    )));
                }
            } else {
                $fallbackCandidates = array_values(array_unique(array_filter(
                    [$cfgFb !== '' ? $cfgFb : ($primary === '2sureverify' ? 'veripine' : '2sureverify'), '2sureverify', 'thegreendome', 'veripine'],
                    static fn (string $c): bool => $c !== '' && $c !== 'none'
                )));
            }
        }

        $chain = [];
        if (isset($adapters[$primary]) && !empty($usable[$primary])) {
            $chain[] = $primary;
        }
        if ($autoFallback) {
            if (isset($fallbackCandidates) && is_array($fallbackCandidates)) {
                foreach ($fallbackCandidates as $fbCand) {
                    if ($fbCand !== 'none' && isset($adapters[$fbCand]) && !empty($usableFallback[$fbCand]) && !in_array($fbCand, $chain, true)) {
                        $chain[] = $fbCand;
                    }
                }
            } elseif (!empty($fallback) && $fallback !== 'none' && isset($adapters[$fallback]) && !empty($usableFallback[$fallback]) && !in_array($fallback, $chain, true)) {
                $chain[] = $fallback;
            }
        }
        // If configured primary is unconfigured/inactive, fall back to any active configured identity adapter
        if (empty($chain)) {
            $candidates = $requirePdfProvider
                ? ['2sureverify']
                : (($isInstantNinSku || $isInstantBvnSku)
                    ? ['2sureverify', 'thegreendome', 'veripine']
                    : ['2sureverify', 'veripine', 'thegreendome']);
            foreach ($candidates as $cand) {
                if (!empty($usableFallback[$cand])) {
                    $chain[] = $cand;
                }
            }
        }

        return [
            'chain' => $chain,
            'adapters' => $adapters,
        ];
    }

    private function mapCategoryKey(string $categoryName): string
    {
        $c = strtolower(trim($categoryName));
        if (str_contains($c, 'bvn') && str_contains($c, 'mod')) return 'bvn_modification';
        if (str_contains($c, 'bvn')) return 'bvn_verification';
        if (str_contains($c, 'mod')) return 'nin_modification';
        if (str_contains($c, 'enrol')) return 'enrolment';
        if (str_contains($c, 'add') || str_contains($c, 'ipe') || str_contains($c, 'clearance') || str_contains($c, 'personal')) {
            return 'additional_services';
        }
        return 'nin_verification';
    }

    private function extractNormalizedIdentity(array $providerResult, bool $isBvnContext = false, bool $isNinContext = false): array
    {
        $profile = IdentityNormalizationService::extractProfile($providerResult, $isBvnContext);
        $merged = is_array($profile['merged'] ?? null) ? $profile['merged'] : [];

        // Preserve original returned keys, normalize aliases only when present (never fabricate defaults)
        $first = $profile['firstname'] ?? null;
        $middle = $profile['middlename'] ?? null;
        $surname = $profile['surname'] ?? null;
        $nin = $profile['nin'] ?? null;
        $bvn = $profile['bvn'] ?? null;
        $dob = $profile['birthdate'] ?? null;
        $gender = $profile['gender'] ?? null;
        $phone = $profile['telephoneno'] ?? null;
        $address = $profile['address'] ?? null;
        $state = $profile['residence_state'] ?? null;
        $lga = $profile['residence_lga'] ?? null;
        $nationality = $profile['nationality'] ?? null;
        $tracking = $profile['tracking_id'] ?? null;
        $photo = $profile['photo'] ?? null;

        if ($first !== null) $merged['firstname'] = (string)$first;
        if ($middle !== null) $merged['middlename'] = (string)$middle;
        if ($surname !== null) $merged['surname'] = (string)$surname;
        if ($nin !== null) $merged['nin'] = (string)$nin;
        if ($bvn !== null) $merged['bvn'] = (string)$bvn;
        if ($dob !== null) $merged['birthdate'] = (string)$dob;
        if ($gender !== null) $merged['gender'] = (string)$gender;
        if ($phone !== null) $merged['telephoneno'] = (string)$phone;
        if ($address !== null) $merged['address'] = (string)$address;
        if ($state !== null) $merged['residence_state'] = (string)$state;
        if ($lga !== null) $merged['residence_lga'] = (string)$lga;
        if ($nationality !== null && $nationality !== '') $merged['nationality'] = (string)$nationality;
        if ($tracking !== null) $merged['tracking_id'] = (string)$tracking;
        if ($photo !== null) $merged['photo'] = $photo;

        // Normalize BVN-specific metadata when present
        $enrollmentBank = $profile['enrollment_bank'] ?? null;
        $enrollmentBranch = $profile['enrollment_branch'] ?? null;
        $watchListed = $profile['watch_listed'] ?? null;
        $levelOfAccount = $profile['level_of_account'] ?? null;
        $maritalStatus = $profile['marital_status'] ?? null;
        $email = $profile['email'] ?? null;
        $nameOnCard = $profile['name_on_card'] ?? null;
        $regDate = $profile['registration_date'] ?? null;

        if ($enrollmentBank !== null && $enrollmentBank !== '') $merged['enrollment_bank'] = (string)$enrollmentBank;
        if ($enrollmentBranch !== null && $enrollmentBranch !== '') $merged['enrollment_branch'] = (string)$enrollmentBranch;
        if ($watchListed !== null && $watchListed !== '') $merged['watch_listed'] = (string)$watchListed;
        if ($levelOfAccount !== null && $levelOfAccount !== '') $merged['level_of_account'] = (string)$levelOfAccount;
        if ($maritalStatus !== null && $maritalStatus !== '') $merged['marital_status'] = (string)$maritalStatus;
        if ($email !== null && $email !== '') $merged['email'] = (string)$email;
        if ($nameOnCard !== null && $nameOnCard !== '') $merged['name_on_card'] = (string)$nameOnCard;
        if ($regDate !== null && $regDate !== '') $merged['registration_date'] = (string)$regDate;

        if (!empty($providerResult['pdf_base64']) && empty($merged['pdf_base64'])) {
            $merged['pdf_base64'] = $providerResult['pdf_base64'];
        }
        if (!empty($providerResult['pdf_url']) && empty($merged['pdf_url'])) {
            $merged['pdf_url'] = $providerResult['pdf_url'];
        }

        if (!empty($merged['matched_records']) && is_array($merged['matched_records'])) {
            $normList = [];
            foreach ($merged['matched_records'] as $mr) {
                if (!is_array($mr) || empty($mr)) {
                    continue;
                }
                $mrProfile = IdentityNormalizationService::extractProfile($mr, $isBvnContext);
                $mrMerged = is_array($mrProfile['merged'] ?? null) ? $mrProfile['merged'] : $mr;
                foreach (['firstname', 'middlename', 'surname', 'nin', 'bvn', 'birthdate', 'gender', 'telephoneno', 'address', 'residence_state', 'residence_lga', 'nationality', 'tracking_id', 'photo', 'email'] as $pk) {
                    if (isset($mrProfile[$pk]) && $mrProfile[$pk] !== null && $mrProfile[$pk] !== '') {
                        $mrMerged[$pk] = (string)$mrProfile[$pk];
                    }
                }
                unset($mrMerged['user_data'], $mrMerged['data']);
                $normList[] = $this->stripCrossTypeFields($mrMerged, $isBvnContext, $isNinContext);
            }
            if (!empty($normList)) {
                $merged['matched_records'] = $normList;
            } else {
                unset($merged['matched_records']);
            }
        }

        unset($merged['user_data'], $merged['data']);
        return $this->stripCrossTypeFields($merged, $isBvnContext, $isNinContext);
    }

    private function stripCrossTypeFields(array $data, bool $isBvnContext, bool $isNinContext): array
    {
        if ($isBvnContext) {
            // BVN lookups must return BVN data only and NEVER expose echoed/bogus NIN fields
            unset($data['nin'], $data['NIN'], $data['tracking_id'], $data['trackingId']);
        } elseif ($isNinContext) {
            // NIN lookups must stay strictly separated from BVN banking fields
            unset(
                $data['bvn'],
                $data['BVN'],
                $data['enrollment_bank'],
                $data['enrollmentBank'],
                $data['enrollment_branch'],
                $data['enrollmentBranch'],
                $data['level_of_account'],
                $data['levelOfAccount'],
                $data['watch_listed'],
                $data['watchListed'],
                $data['watchlisted'],
                $data['name_on_card'],
                $data['nameOnCard'],
                $data['registration_date'],
                $data['registrationDate']
            );
        }
        return $data;
    }

    private function detectRecordDomain(string $serviceKey = '', string $type = ''): array
    {
        $sk = strtolower(trim($serviceKey));
        $tp = strtolower(trim($type));
        $isBvn = str_starts_with($sk, 'bvn') || $tp === 'bvn' || str_contains($tp, 'bvn');
        $isNin = !$isBvn && (
            str_starts_with($sk, 'nin_')
            || str_starts_with($sk, 'phone_')
            || str_starts_with($sk, 'demo_')
            || $sk === 'vnin_verification'
            || in_array($tp, ['nin', 'phone', 'demo', 'nin_verification'], true)
        );
        return [$isBvn, $isNin];
    }

    private function hasSubstantiveIdentityData(array $resultData, bool $isBvn = false): bool
    {
        $st = strtolower(trim((string)($resultData['status'] ?? '')));
        if (in_array($st, ['failed', 'error', 'not_found', 'no_record', 'rejected'], true)) {
            return false;
        }
        $candidateKeys = $isBvn
            ? ['firstname', 'middlename', 'surname', 'full_name', 'name_on_card', 'bvn', 'photo', 'pdf_base64', 'pdf_url']
            : ['firstname', 'middlename', 'surname', 'full_name', 'name_on_card', 'nin', 'bvn', 'photo', 'pdf_base64', 'pdf_url'];
        foreach ($candidateKeys as $k) {
            if (!empty($resultData[$k]) && is_string($resultData[$k])) {
                $v = strtolower(trim($resultData[$k]));
                if ($v !== '' && $v !== 'null' && $v !== 'undefined' && $v !== 'n/a') {
                    return true;
                }
            }
        }
        return false;
    }

    private function sanitizeCustomerError(string $message): string
    {
        return Security::sanitizeCustomerError($message);
    }

    private function sanitizeManualTimelineForCustomer(array $timeline): array
    {
        $clean = [];
        foreach ($timeline as $ev) {
            if (!is_array($ev)) {
                continue;
            }
            if (array_key_exists('is_customer_visible', $ev) && !$ev['is_customer_visible']) {
                continue;
            }
            unset($ev['actor_id'], $ev['staff_name'], $ev['assigned_staff_name'], $ev['reviewed_by']);
            foreach (['label', 'note'] as $field) {
                if (!empty($ev[$field]) && is_string($ev[$field])) {
                    $text = $ev[$field];
                    if ($field === 'label' && str_starts_with($text, 'Approved & completed by ')) {
                        $text = 'Approved and completed';
                    } elseif ($field === 'label' && str_starts_with($text, 'Claimed by HAMBAK Desk operator')) {
                        $text = 'Order in review';
                    }
                    $text = str_ireplace(
                        ['HAMBAK Manual Desk', 'HAMBAK MANUAL', 'HAMBAK Desk'],
                        ['Manual Processing', 'manual processing', 'processing team'],
                        $text
                    );
                    $ev[$field] = $text;
                }
            }
            $clean[] = $ev;
        }
        return $clean;
    }

    private function sanitizeResultForCustomer(array $data, string $serviceKey = '', string $type = ''): array
    {
        unset(
            $data['provider'],
            $data['provider_id'],
            $data['provider_cost'],
            $data['wholesale_cost'],
            $data['raw_error'],
            $data['raw'],
            $data['raw_response'],
            $data['provider_response'],
            $data['integrity_error'],
            $data['endpoint'],
            $data['api_url'],
            $data['api_key'],
            $data['amount_charged'],
            $data['balance_before'],
            $data['balance_after'],
            $data['wallet_balance'],
            $data['provider_balance'],
            $data['commission'],
            $data['charge'],
            $data['trace'],
            $data['stack'],
            $data['claimed_by'],
            $data['claimed_at'],
            $data['assigned_by'],
            $data['assigned_to'],
            $data['assigned_staff_name'],
            $data['assigned_at'],
            $data['assignment_accepted_at'],
            $data['reviewed_by'],
            $data['admin_notes'],
            $data['result_verification_status'],
            $data['result_verified_by'],
            $data['result_verified_at'],
            $data['result_verification_notes'],
            $data['completion_approved_by'],
            $data['completion_approved_at'],
            $data['cancelled_by'],
            $data['provider_reference'],
            $data['provider_transaction_id'],
            $data['provider_status'],
            $data['pdf_base64'],
            $data['pdf_url'],
            $data['report_pdf_base64'],
            $data['premium_slip_base64'],
            $data['certificate_base64'],
            $data['publication_base64'],
            $data['slip_pdf_base64'],
            $data['document_base64'],
            $data['result_pdf_base64'],
            $data['nin_slip_base64'],
            $data['bvn_slip_base64'],
            $data['report_url'],
            $data['document_url'],
            $data['certificate_url'],
            $data['publication_url'],
            $data['slip_url'],
            $data['result_url'],
            $data['file_url']
        );
        foreach (array_keys($data) as $rk) {
            if (is_string($rk) && (str_ends_with(strtolower($rk), '_base64') || str_ends_with(strtolower($rk), '_url'))) {
                unset($data[$rk]);
            }
        }
        if (!empty($data['manual_timeline']) && is_array($data['manual_timeline'])) {
            $data['manual_timeline'] = $this->sanitizeManualTimelineForCustomer($data['manual_timeline']);
        }
        if (!empty($data['clarification_request']) && is_array($data['clarification_request'])) {
            unset($data['clarification_request']['requested_by_id'], $data['clarification_request']['requested_by_name']);
        }
        if (!empty($data['error']) && is_string($data['error'])) {
            $data['error'] = Security::sanitizeCustomerError($data['error'], Security::ERR_PROVIDER_UNAVAILABLE);
        }
        if (!empty($data['matched_records']) && is_array($data['matched_records'])) {
            $sanitizedMatches = [];
            foreach ($data['matched_records'] as $mr) {
                if (is_array($mr) && !empty($mr)) {
                    $sanitizedMatches[] = $this->sanitizeResultForCustomer($mr, $serviceKey, $type);
                }
            }
            $data['matched_records'] = $sanitizedMatches;
        }
        [$isBvn, $isNin] = $this->detectRecordDomain($serviceKey, $type);
        $data = $this->stripCrossTypeFields($data, $isBvn, $isNin);
        if (!empty($data['photo']) && is_string($data['photo'])) {
            $p = trim($data['photo']);
            $isUrlOrAsset = str_starts_with($p, 'data:')
                || str_starts_with($p, 'http://')
                || str_starts_with($p, 'https://')
                || str_starts_with($p, '/assets/')
                || str_starts_with($p, '/uploads/');
            if ($p !== '' && !$isUrlOrAsset) {
                $mime = str_starts_with($p, 'iVBOR') ? 'image/png' : 'image/jpeg';
                $data['photo'] = "data:{$mime};base64," . $p;
            }
        }
        return $data;
    }

    private function decodeJsonValue(mixed $val, array $default = []): array
    {
        if (is_array($val)) {
            return $val;
        }
        if (is_string($val) && trim($val) !== '') {
            $decoded = json_decode($val, true);
            if (is_array($decoded)) {
                return $decoded;
            }
        }
        return $default;
    }

    private function enrichAndSanitizeVerificationRecord(array $record, bool $isAdmin, bool $includeHistory = false, bool $stripPhotoForList = false): array
    {
        $record['cost'] = (float)($record['cost'] ?? 0);
        $record['has_slip'] = (bool)($record['has_slip'] ?? false);
        $record['fulfilment_mode'] = (string)($record['fulfilment_mode'] ?? 'provider_instant');
        $customerResultReleased = $isAdmin || ResultDocumentService::isCustomerResultReleased($record);

        $rawResult = $record['result'] ?? $record['result_data'] ?? null;
        $decodedRes = null;
        $hasLegacyPdf = false;
        $hasPhoto = false;
        if (!empty($rawResult)) {
            $decodedRes = is_array($rawResult) ? $rawResult : (is_string($rawResult) ? json_decode($rawResult, true) : null);
            if (is_array($decodedRes)) {
                [$rowBvn, $rowNin] = $this->detectRecordDomain((string)($record['service_key'] ?? ''), (string)($record['type'] ?? ''));
                $decodedRes = $this->stripCrossTypeFields($decodedRes, $rowBvn, $rowNin);
                $hasLegacyPdfRaw = !empty($decodedRes['pdf_base64']) || !empty($decodedRes['pdf_url']);
                if (!$isAdmin) {
                    $decodedRes = $this->sanitizeResultForCustomer($decodedRes, (string)($record['service_key'] ?? ''), (string)($record['type'] ?? ''));
                }
                if (!$customerResultReleased) {
                    unset($decodedRes['pdf_base64'], $decodedRes['pdf_url']);
                    $hasLegacyPdf = false;
                } else {
                    $hasLegacyPdf = $hasLegacyPdfRaw;
                    if (!$isAdmin) {
                        unset($decodedRes['pdf_base64'], $decodedRes['pdf_url']);
                    }
                }
                $hasPhoto = !empty($decodedRes['photo']);
                unset($decodedRes['pdf_base64']);
                if ($stripPhotoForList) {
                    unset($decodedRes['photo']);
                }
            } else {
                $decodedRes = null;
            }
        }

        $record['result'] = $decodedRes;
        unset($record['result_data']);
        if ($stripPhotoForList) {
            $record['has_photo'] = $hasPhoto;
        }

        $resultMeta = ResultDocumentService::formatResultMetadata($this->db, $record, 'verification', $isAdmin);
        $record = array_merge($record, $resultMeta);
        if (!$isAdmin) {
            unset($record['provider']);
        }
        $record['has_result_document'] = !empty($resultMeta['has_result_document']);
        $record['has_original_pdf'] = !empty($resultMeta['has_result_document']) || $hasLegacyPdf;
        if (!$customerResultReleased) {
            $record['has_slip'] = false;
            $record['has_original_pdf'] = false;
        } elseif ($record['has_original_pdf'] && is_array($record['result'])) {
            $record['result']['pdf_url'] = '/api/verification/record/' . $record['id'] . '/pdf?download=1';
        }

        $docs = $this->decodeJsonValue($record['supporting_documents'] ?? null, []);
        $record['supporting_documents'] = $docs;

        $infoHistory = $this->decodeJsonValue($record['additional_info_history'] ?? null, []);
        if (!$isAdmin && is_array($infoHistory)) {
            $infoHistory = array_map(static function ($entry) {
                if (!is_array($entry)) {
                    return $entry;
                }
                unset($entry['reviewed_by'], $entry['staff_name'], $entry['assigned_staff_name'], $entry['actor_id']);
                return $entry;
            }, $infoHistory);
        }
        $record['additional_info_history'] = $infoHistory;

        $checklist = $this->decodeJsonValue($record['document_review_checklist'] ?? null, []);
        if (!$isAdmin && is_array($checklist)) {
            $cleanChecklist = [];
            foreach ($checklist as $ck => $cv) {
                if (is_array($cv)) {
                    unset($cv['reviewed_by'], $cv['staff_name'], $cv['assigned_staff_name'], $cv['actor_id']);
                }
                $cleanChecklist[$ck] = $cv;
            }
            $checklist = $cleanChecklist;
        }
        $record['document_review_checklist'] = $checklist;

        $clarReq = is_array($decodedRes['clarification_request'] ?? null) ? $decodedRes['clarification_request'] : null;
        if (!$isAdmin && is_array($clarReq)) {
            unset($clarReq['requested_by_id'], $clarReq['requested_by_name']);
        }
        $record['clarification_request'] = $clarReq;
        $record['clarification_deadline'] = $record['clarification_deadline'] ?? ($clarReq['submission_deadline'] ?? null);
        $record['requested_corrections'] = $record['requested_corrections'] ?? null;
        $record['query_review_status'] = is_array($decodedRes) && !empty($decodedRes['query_review_status'])
            ? (string)$decodedRes['query_review_status']
            : null;
        $record['cancelled_at'] = $record['cancelled_at'] ?? null;
        $record['cancellation_reason'] = $record['cancellation_reason'] ?? null;

        if ($includeHistory) {
            $statusHistory = [];
            try {
                $histSql = $isAdmin
                    ? 'SELECT id, record_id, previous_status, new_status, actor_type, actor_id, remarks, is_customer_visible, created_at
                       FROM verification_status_history WHERE record_id = :rid ORDER BY created_at ASC'
                    : 'SELECT id, record_id, previous_status, new_status, actor_type, remarks, created_at
                       FROM verification_status_history WHERE record_id = :rid AND is_customer_visible = 1 ORDER BY created_at ASC';
                $histRows = $this->db->fetchAll($histSql, ['rid' => (string)($record['id'] ?? '')]);
                foreach ($histRows as $hr) {
                    $remarkText = (string)($hr['remarks'] ?? '');
                    if (!$isAdmin && $remarkText !== '') {
                        $remarkText = Security::sanitizeCustomerError($remarkText);
                        $remarkText = str_ireplace(
                            ['HAMBAK Manual Desk', 'HAMBAK MANUAL', 'HAMBAK Desk', 'hambak_manual', '2SureVerify', 'Veripine', 'TheGreenDome', 'thegreendome'],
                            ['Manual Processing', 'manual processing', 'processing team', 'manual', 'verification provider', 'verification provider', 'verification provider', 'verification provider'],
                            $remarkText
                        );
                    }
                    $entry = [
                        'id' => (string)($hr['id'] ?? ''),
                        'previous_status' => $hr['previous_status'] ?? null,
                        'new_status' => (string)($hr['new_status'] ?? ''),
                        'actor_type' => (string)($hr['actor_type'] ?? 'system'),
                        'remarks' => $remarkText !== '' ? $remarkText : null,
                        'created_at' => $hr['created_at'] ?? null,
                    ];
                    if ($isAdmin) {
                        $entry['actor_id'] = $hr['actor_id'] ?? null;
                        $entry['is_customer_visible'] = (bool)(int)($hr['is_customer_visible'] ?? 1);
                    }
                    $statusHistory[] = $entry;
                }
            } catch (Throwable) {
            }
            if (empty($statusHistory) && is_array($decodedRes) && !empty($decodedRes['manual_timeline']) && is_array($decodedRes['manual_timeline'])) {
                $tl = $isAdmin ? $decodedRes['manual_timeline'] : $this->sanitizeManualTimelineForCustomer($decodedRes['manual_timeline']);
                foreach ($tl as $idx => $ev) {
                    if (!is_array($ev)) {
                        continue;
                    }
                    $statusHistory[] = [
                        'id' => 'legacy_' . $idx,
                        'previous_status' => null,
                        'new_status' => (string)($ev['status'] ?? ''),
                        'actor_type' => (string)($ev['actor_type'] ?? 'system'),
                        'remarks' => (string)($ev['note'] ?? $ev['label'] ?? ''),
                        'created_at' => $ev['at'] ?? null,
                    ];
                }
            }
            $record['status_history'] = $statusHistory;
        }

        if (!$isAdmin) {
            unset(
                $record['provider'],
                $record['provider_cost'],
                $record['internal_fulfilment_cost'],
                $record['routing_snapshot'],
                $record['last_dispatch_error'],
                $record['dispatch_locked_at'],
                $record['dispatch_attempts'],
                $record['claimed_by'],
                $record['claimed_at'],
                $record['assigned_by'],
                $record['assigned_to'],
                $record['assigned_staff_name'],
                $record['assigned_at'],
                $record['assignment_accepted_at'],
                $record['reviewed_by'],
                $record['result_verification_status'],
                $record['result_verified_by'],
                $record['result_verified_at'],
                $record['result_verification_notes'],
                $record['completion_approved_by'],
                $record['completion_approved_at'],
                $record['admin_notes'],
                $record['awaiting_admin_review'],
                $record['result_retrieval_error'],
                $record['cancelled_by'],
                $record['provider_reference'],
                $record['provider_transaction_id'],
                $record['provider_status'],
                $record['provider_response'],
                $record['cost_breakdown']
            );
            if (!empty($record['provider_remarks'])) {
                $record['provider_remarks'] = null;
            }
        } else {
            $record['provider_cost'] = (float)($record['provider_cost'] ?? 0);
            $record['internal_fulfilment_cost'] = (float)($record['internal_fulfilment_cost'] ?? 0);
            $decodedProvResp = $this->decodeJsonValue($record['provider_response'] ?? null, []);
            $record['provider_response'] = !empty($decodedProvResp)
                ? ProviderResponseSanitizer::sanitizePayload($decodedProvResp)
                : [];
            $record['cost_breakdown'] = ProviderCostExtractor::buildOrderCostBreakdown($record, 'verification');
        }

        $record = StatusNormalizationService::attachStatusFields($record, 'verification', $record, $isAdmin);

        $record['result_availability_state'] = $this->resolveResultAvailabilityState(
            (string)($record['status'] ?? ''),
            (bool)$record['has_original_pdf'],
            $customerResultReleased && !empty($record['result'])
        );

        return $record;
    }

    /**
     * GET /api/verification/service-options
     * Customer-safe dynamic service option matrix derived from provider_service_option_prices.
     * Exposes ZERO wholesale costs, provider names, endpoints, or failed fees.
     */
    public function serviceOptions(Request $request): void
    {
        \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
        $serviceKey = trim((string)$request->query('service_key', ''));
        $data = \HambakTech\Services\IntelligentRoutingService::getCustomerServiceOptions(
            $this->db,
            $serviceKey !== '' ? $serviceKey : null
        );
        Response::success($data);
    }

    public function services(Request $request): void
    {
        self::ensureSlipSchemaAndDefaults($this->db);
        SchemaSync::syncModificationCatalog($this->db);
        SchemaSync::syncEnrolmentCatalog($this->db);
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $user = Auth::user($request);
        $isAdmin = $user && Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $activeProvider = $this->resolveActiveProviderId();

        if ($isAdmin) {
            $rows = $this->db->fetchAll(
                'SELECT s.service_key as `key`, s.name, s.description, s.wholesale_cost, s.internal_fulfilment_cost,
                        s.selling_price, s.provider_id as provider, s.endpoint, s.is_active as enabled,
                        s.required_fields, s.slip_type_supported, s.fulfilment_mode, s.sla_hours,
                        s.processing_type, s.manual_label, s.estimated_turnaround, s.is_refundable,
                        c.name as category_name, c.code as category_code
                 FROM service_catalogue s
                 LEFT JOIN service_categories c ON c.id = s.category_id
                 WHERE s.is_active = 1
                 ORDER BY c.display_order ASC, s.name ASC'
            );
        } else {
            $rows = $this->db->fetchAll(
                'SELECT s.service_key as `key`, s.name, s.description, s.selling_price,
                        s.is_active as enabled, s.required_fields, s.slip_type_supported,
                        s.fulfilment_mode, s.sla_hours, s.processing_type, s.manual_label, s.estimated_turnaround,
                        s.is_refundable, s.provider_id as _assigned_pid,
                        c.name as category_name, c.code as category_code
                 FROM service_catalogue s
                 LEFT JOIN service_categories c ON c.id = s.category_id
                 WHERE s.is_active = 1
                 ORDER BY c.display_order ASC, s.name ASC'
            );
        }

        // Lookup per-(provider_id, service_key) failed_charge (= live no_record_price) safely
        $noRecordLookup = [];
        try {
            foreach ($this->db->fetchAll('SELECT LOWER(provider_id) as pid, service_key, failed_charge FROM provider_service_mappings') as $pmRow) {
                $noRecordLookup[(string)$pmRow['pid'] . '|' . strtolower((string)$pmRow['service_key'])] = max(0.0, round((float)($pmRow['failed_charge'] ?? 0), 2));
            }
        } catch (Throwable) {
        }

        $categories = [
            'nin_verification' => [],
            'bvn_verification' => [],
            'nin_modification' => [],
            'bvn_modification' => [],
            'enrolment' => [],
            'additional_services' => [],
        ];

        \HambakTech\Services\ServiceAvailabilityService::sendNoCacheHeaders();
        $isOpsMode = \HambakTech\Services\AdminOpsContext::isActive();
        $opsWalletSvc = $isOpsMode ? new \HambakTech\Services\AdminOpsWalletService($this->db) : null;
        $isSuperAdminOps = $isOpsMode && \HambakTech\Services\AdminOpsWalletService::isSuperAdmin(\HambakTech\Services\AdminOpsContext::getActor());
        $availabilitySvc = ($isAdmin || $isOpsMode) ? null : new \HambakTech\Services\ServiceAvailabilityService($this->db);

        $visibleRows = [];
        foreach ($rows as $r) {
            $rawCatCode = (string)($r['category_code'] ?? '');
            $effDomain = match (strtolower(trim($rawCatCode))) {
                'additional_services' => 'additional_services',
                'nin_modification', 'bvn_modification' => 'modification',
                'enrolment' => 'enrolment',
                'telecom' => 'telecom',
                default => 'verification',
            };
            $visCheck = ServiceVisibilityService::isAllowed(
                $this->db,
                $user,
                $effDomain,
                [$rawCatCode, $r['category_name'] ?? null],
                (string)$r['key']
            );
            if (empty($visCheck['allowed'])) {
                continue;
            }
            if (!$isAdmin && !$isOpsMode && $availabilitySvc !== null) {
                $av = $availabilitySvc->evaluate([
                    'service_domain' => 'verification',
                    'service_key' => (string)$r['key'],
                    'is_active' => (bool)$r['enabled'],
                    'customer_price' => (float)$r['selling_price'],
                ]);
                if (!$av['allowed']) {
                    continue;
                }
            }
            $assignedPidLower = strtolower(trim((string)($r['provider'] ?? $r['_assigned_pid'] ?? $activeProvider)));
            unset($r['_assigned_pid']);
            $r['selling_price'] = (float)$r['selling_price'];
            $r['price'] = $r['selling_price'];
            $r['enabled'] = (bool)$r['enabled'];
            $r['slip_type_supported'] = (bool)$r['slip_type_supported'];
            $r['is_refundable'] = array_key_exists('is_refundable', $r) && $r['is_refundable'] !== null ? (bool)(int)$r['is_refundable'] : true;
            $r['no_record_charge'] = $noRecordLookup[$assignedPidLower . '|' . strtolower((string)$r['key'])] ?? 0.0;
            $r['fulfilment_mode'] = (string)($r['fulfilment_mode'] ?? 'provider_instant');
            $r['sla_hours'] = isset($r['sla_hours']) && $r['sla_hours'] !== null ? (int)$r['sla_hours'] : null;
            if ($isAdmin) {
                $r['wholesale_cost'] = (float)$r['wholesale_cost'];
                $r['internal_fulfilment_cost'] = (float)($r['internal_fulfilment_cost'] ?? 0);
                $effCost = $r['fulfilment_mode'] === 'internal_manual' ? $r['internal_fulfilment_cost'] : $r['wholesale_cost'];
                $r['margin'] = round($r['selling_price'] - $effCost, 2);
            }
            if ($isOpsMode && $opsWalletSvc !== null) {
                $skOps = (string)$r['key'];
                $defaultPid = (string)($r['provider'] ?? '');
                $providerOptions = $opsWalletSvc->listProviderCostOptions($skOps, $isSuperAdminOps, $defaultPid);
                try {
                    $opsCostSpec = $opsWalletSvc->resolveStrictProviderCost($skOps);
                    $opsCharge = round((float)($opsCostSpec['total_charge'] ?? $opsCostSpec['unit_cost']), 2);
                    $r['selling_price'] = $opsCharge;
                    $r['price'] = $opsCharge;
                    $r['provider_id'] = (string)$opsCostSpec['provider_id'];
                    $r['provider'] = $r['provider_id'];
                    $r['selected_provider_id'] = $r['provider_id'];
                    $r['fulfilment_mode'] = (string)($opsCostSpec['fulfilment_mode'] ?? $r['fulfilment_mode']);
                    $r['provider_cost'] = $isSuperAdminOps ? (float)$opsCostSpec['base_provider_cost'] : $opsCharge;
                    $r['no_record_charge'] = $noRecordLookup[strtolower($r['provider_id']) . '|' . strtolower($skOps)] ?? 0.0;
                    $r['cost_configured'] = true;
                    $r['cost_error'] = null;
                } catch (Throwable $opsEx) {
                    $r['selling_price'] = 0.0;
                    $r['price'] = 0.0;
                    $r['provider_id'] = $defaultPid;
                    $r['selected_provider_id'] = $defaultPid;
                    $r['provider_cost'] = null;
                    $r['cost_configured'] = false;
                    $r['cost_error'] = $opsEx->getMessage();
                }
                $r['provider_options'] = $providerOptions;
                $r['execution_context'] = 'ADMIN_INTERNAL';
                unset($r['margin']);
            }
            if (is_string($r['required_fields'])) {
                $r['required_fields'] = json_decode($r['required_fields'], true) ?: [];
            }
            $catKey = !empty($r['category_code']) ? $this->mapCategoryKey((string)$r['category_code']) : $this->mapCategoryKey((string)($r['category_name'] ?? ''));
            $r['category_label'] = !empty($r['category_name']) ? (string)$r['category_name'] : ucwords(str_replace('_', ' ', $catKey));
            $r['category'] = $catKey;
            unset($r['category_name'], $r['category_code']);
            if (!isset($categories[$catKey])) {
                $categories[$catKey] = [];
            }
            $categories[$catKey][] = $r;
            $visibleRows[] = $r;
        }
        $rows = $visibleRows;

        $slipTemplates = [];
        try {
            $tplRows = $this->db->fetchAll('SELECT * FROM slip_templates WHERE is_active = 1 ORDER BY display_order ASC, name ASC');
            foreach ($tplRows as $t) {
                $formattedTpl = self::formatSlipRow($t);
                if ($isOpsMode) {
                    $formattedTpl['price'] = 0.0;
                }
                $slipTemplates[] = $formattedTpl;
            }
        } catch (Throwable) {
        }

        $slipTypes = array_values(array_map(static function ($t) {
            return [
                'id' => $t['slip_code'] ?: $t['id'],
                'template_id' => $t['id'],
                'name' => $t['name'],
                'description' => $t['description'] ?? '',
                'price' => $t['price'],
                'is_recommended' => $t['is_recommended'],
                'badge' => $t['badge'] ?? null,
            ];
        }, array_filter($slipTemplates, static fn($t) => strtoupper((string)($t['category'] ?? '')) === 'NIN')));

        $bvnSlipTypes = array_values(array_map(static function ($t) {
            return [
                'id' => $t['slip_code'] ?: $t['id'],
                'template_id' => $t['id'],
                'name' => $t['name'],
                'description' => $t['description'] ?? '',
                'price' => $t['price'],
                'is_recommended' => $t['is_recommended'],
                'badge' => $t['badge'] ?? null,
            ];
        }, array_filter($slipTemplates, static fn($t) => strtoupper((string)($t['category'] ?? '')) === 'BVN')));

        // Ensure demographic verification is never duplicated in additional_services
        if (!empty($categories['additional_services'])) {
            $categories['additional_services'] = array_values(array_filter(
                $categories['additional_services'],
                static fn($s) => !str_starts_with(strtolower((string)($s['key'] ?? '')), 'demo_')
            ));
        }

        Response::success([
            'activeProvider' => $isAdmin ? $activeProvider : 'verified',
            'execution_context' => $isOpsMode ? 'ADMIN_INTERNAL' : 'CUSTOMER',
            'services' => $rows,
            'categories' => $categories,
            'slipTypes' => $slipTypes,
            'bvnSlipTypes' => $bvnSlipTypes,
            'slipTemplates' => $slipTemplates,
        ]);
    }

    public function verify(Request $request): void
    {
        self::ensureSlipSchemaAndDefaults($this->db);

        $user = Auth::requireVerifiedEmail($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        // Enforce explicit NDPR/NIMC authorization consent
        $rawConsent = $request->input('consent', false);
        $consentAccepted = filter_var($rawConsent, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) === true;
        if (!$consentAccepted) {
            Response::error('Legal authorization consent is required before submitting an identity verification request.', 422);
        }

        $nestedPayload = $request->input('payload', []);
        $allInputs = array_merge($request->getBody(), is_array($nestedPayload) ? $nestedPayload : []);

        $pickFirstActiveKey = function (array $candidates): string {
            try {
                $placeholders = implode(', ', array_fill(0, count($candidates), '?'));
                $rows = $this->db->fetchAll(
                    "SELECT service_key FROM service_catalogue WHERE service_key IN ({$placeholders}) AND is_active = 1",
                    $candidates
                );
                $activeKeys = array_column($rows, 'service_key');
                foreach ($candidates as $cand) {
                    if (in_array($cand, $activeKeys, true)) {
                        return $cand;
                    }
                }
            } catch (Throwable) {
            }
            return $candidates[0];
        };

        $serviceKey = trim((string)($request->input('serviceKey') ?? $request->input('service_key', '')));
        $searchType = strtolower(trim((string)($allInputs['search_type'] ?? $request->input('search_type', ''))));
        $requestedVersion = strtolower(trim((string)($allInputs['version'] ?? $request->input('version', ''))));
        $prioritizeVersion = static function (array $candidates) use ($requestedVersion): array {
            if (in_array($requestedVersion, ['v1', 'v2', 'v3'], true)) {
                usort($candidates, static function (string $a, string $b) use ($requestedVersion): int {
                    $aMatch = str_ends_with($a, '_' . $requestedVersion) ? 0 : 1;
                    $bMatch = str_ends_with($b, '_' . $requestedVersion) ? 0 : 1;
                    return $aMatch <=> $bMatch;
                });
            }
            return $candidates;
        };
        if ($serviceKey === '' || $serviceKey === 'nin_verify') {
            if (in_array($searchType, ['demo_v1', 'demo_v2', 'demo_v3', 'phone_v1', 'phone_v2', 'phone_v3', 'nin_v1', 'nin_v2', 'nin_v3', 'vnin_verification'], true)) {
                $serviceKey = $searchType;
            } elseif (in_array($searchType, ['demo', 'demographic'], true)) {
                $serviceKey = $pickFirstActiveKey($prioritizeVersion(['demo_v1', 'demo_v2', 'demo_v3']));
            } elseif (in_array($searchType, ['phone', 'phone_number'], true)) {
                $serviceKey = $pickFirstActiveKey($prioritizeVersion(['phone_v1', 'phone_v2', 'phone_v3']));
            } elseif ($searchType === 'vnin') {
                $serviceKey = 'vnin_verification';
            } else {
                $serviceKey = $pickFirstActiveKey($prioritizeVersion(['nin_v1', 'nin_v2', 'nin_v3']));
            }
        } elseif ($serviceKey === 'bvn_verify') {
            if (in_array($searchType, ['bvn_v1', 'bvn_v2', 'bvn_v3', 'bvn_retrieval'], true)) {
                $serviceKey = $searchType;
            } elseif (in_array($searchType, ['phone', 'phone_number', 'bvn_phone'], true)) {
                $serviceKey = 'bvn_retrieval';
            } else {
                $serviceKey = $pickFirstActiveKey($prioritizeVersion(['bvn_v1', 'bvn_v2', 'bvn_v3']));
            }
        }

        $asyncAdditionalKeys = ['ipe_clearance', 'nin_validation', 'modification_clearance', 'nin_personalization', 'nin_personalization_2', 'npc_attestation', 'nin_delinking'];
        if (in_array(strtolower($serviceKey), $asyncAdditionalKeys, true)) {
            Response::error('Please submit clearance, validation, personalisation, NPC attestation, or delinking requests through the Additional & Clearance Services portal.', 422);
        }
        $unverifiedKeys = ['nin_tracking', 'bvn_enrolment', 'nin_bvn_arrangement'];
        if (in_array(strtolower($serviceKey), $unverifiedKeys, true)) {
            Response::error('This service is not currently available. Please check back later or contact support for alternatives.', 422);
        }
        ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'verification', null, $serviceKey);

        $isBvnInputKey = str_starts_with(strtolower($serviceKey), 'bvn_') || str_contains(strtolower($serviceKey), 'bvn');
        $slipTemplateId = trim((string)($allInputs['slip_template_id'] ?? $request->input('slip_template_id', '')));
        $defaultSlipFallback = $isBvnInputKey ? 'bvnBasic' : 'ninStandard';
        $slipTypeInput = trim((string)($allInputs['slip_type'] ?? $request->input('slip_type', '')));
        if ($slipTypeInput === '') {
            $slipTypeInput = $defaultSlipFallback;
        }
        $tier = trim((string)($allInputs['tier'] ?? $request->input('tier', '')));
        if ($serviceKey === 'vnin_verification') {
            $tier = 'vnin';
        }
        $idempotencyKey = trim((string)($allInputs['idempotency_key'] ?? $request->input('idempotency_key', '')));

        $searchValue = trim((string)(
            $allInputs['search_value']
            ?? $allInputs['nin']
            ?? $allInputs['bvn']
            ?? $allInputs['phone']
            ?? $allInputs['phone_number']
            ?? $allInputs['tracking_id']
            ?? $allInputs['trackingId']
            ?? $allInputs['reference_id']
            ?? ''
        ));

        if ($searchValue === '' && (!empty($allInputs['firstname']) || !empty($allInputs['first_name']))) {
            $fn = trim((string)($allInputs['firstname'] ?? $allInputs['first_name'] ?? ''));
            $ln = trim((string)($allInputs['lastname'] ?? $allInputs['surname'] ?? $allInputs['last_name'] ?? ''));
            $dobVal = trim((string)($allInputs['dob'] ?? $allInputs['birthdate'] ?? ''));
            $searchValue = trim(strtoupper($fn . ' ' . $ln) . ($dobVal !== '' ? " ({$dobVal})" : ''));
        }

        if ($searchValue === '' && !in_array($serviceKey, ['demo_v1', 'demo_v2', 'demo_v3'], true)) {
            Response::error('Please provide the required NIN, BVN, phone number, or search value.', 422);
        }

        // Strict format validation BEFORE touching wallet
        if (in_array($serviceKey, ['nin_v1', 'nin_v2', 'nin_v3'], true)) {
            $cleanNin = preg_replace('/\s+/', '', $searchValue) ?? '';
            if (!preg_match('/^\d{11}$/', $cleanNin)) {
                Response::error('NIN Number must be exactly 11 numeric digits.', 422);
            }
            $searchValue = $cleanNin;
            $allInputs['nin'] = $cleanNin;
        } elseif ($serviceKey === 'vnin_verification') {
            $cleanVnin = preg_replace('/\s+/', '', $searchValue) ?? '';
            if (!preg_match('/^\d{11}$/', $cleanVnin)) {
                Response::error('Please enter a valid 11-digit NIN for VNIN slip verification.', 422);
            }
            $searchValue = $cleanVnin;
            $allInputs['nin'] = $cleanVnin;
        } elseif (in_array($serviceKey, ['bvn_v1', 'bvn_v2', 'bvn_v3'], true)) {
            $cleanBvn = preg_replace('/\s+/', '', $searchValue) ?? '';
            if (!preg_match('/^\d{11}$/', $cleanBvn)) {
                Response::error('BVN Number must be exactly 11 numeric digits.', 422);
            }
            $searchValue = $cleanBvn;
            $allInputs['bvn'] = $cleanBvn;
        } elseif (in_array($serviceKey, ['phone_v1', 'phone_v2', 'phone_v3'], true)) {
            $cleanPhone = preg_replace('/\s+/', '', $searchValue) ?? '';
            if (!preg_match('/^\d{11}$/', $cleanPhone)) {
                Response::error('Phone Number must be exactly 11 numeric digits (e.g. 08012345678).', 422);
            }
            $searchValue = $cleanPhone;
            $allInputs['phone'] = $cleanPhone;
        } elseif ($serviceKey === 'bvn_retrieval') {
            $fn = trim((string)($allInputs['first_name'] ?? $allInputs['firstname'] ?? ''));
            $ln = trim((string)($allInputs['last_name'] ?? $allInputs['lastname'] ?? $allInputs['surname'] ?? ''));
            $cleanPhone = preg_replace('/\s+/', '', (string)($allInputs['phone'] ?? $allInputs['phone_number'] ?? $searchValue)) ?? '';
            if ($fn === '' || $ln === '') {
                Response::error('First Name and Last Name are required for BVN Retrieval.', 422);
            }
            if (!preg_match('/^\d{11}$/', $cleanPhone)) {
                Response::error('Phone Number must be exactly 11 numeric digits (e.g. 08012345678).', 422);
            }
            $allInputs['first_name'] = strtoupper($fn);
            $allInputs['last_name'] = strtoupper($ln);
            $allInputs['phone'] = $cleanPhone;
            $allInputs['phone_number'] = $cleanPhone;
            $searchValue = $cleanPhone;
        } elseif (in_array($serviceKey, ['demo_v1', 'demo_v2', 'demo_v3'], true)) {
            $fn = trim((string)($allInputs['firstname'] ?? $allInputs['first_name'] ?? ''));
            $ln = trim((string)($allInputs['lastname'] ?? $allInputs['surname'] ?? $allInputs['last_name'] ?? ''));
            $dobVal = trim((string)($allInputs['dob'] ?? $allInputs['birthdate'] ?? ''));
            $genderRaw = strtolower(trim((string)($allInputs['gender'] ?? '')));
            if ($fn === '' || $ln === '') {
                Response::error('First Name and Surname are required for Demographic Verification.', 422);
            }
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dobVal) || !strtotime($dobVal)) {
                Response::error('Please provide a valid Date of Birth (YYYY-MM-DD) for Demographic Verification.', 422);
            }
            if (!in_array($genderRaw, ['m', 'f', 'male', 'female'], true)) {
                Response::error('Please select a valid Gender (Male or Female) for Demographic Verification.', 422);
            }
            $allInputs['firstname'] = strtoupper($fn);
            $allInputs['lastname'] = strtoupper($ln);
            $allInputs['dob'] = $dobVal;
            $allInputs['gender'] = ($genderRaw === 'f' || $genderRaw === 'female') ? 'f' : 'm';
            $searchValue = strtoupper($fn . ' ' . $ln) . " ({$dobVal})";
        }

        // 1. Fetch Service Configuration from MySQL
        $service = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code FROM service_catalogue s LEFT JOIN service_categories c ON c.id = s.category_id WHERE s.service_key = :k AND s.is_active = 1',
            ['k' => $serviceKey]
        );

        if (!$service) {
            Response::error('Selected verification service is unavailable or inactive.', 404);
        }

        // 2. Resolve Slip Template, Active Status & Dynamic Slip Price BEFORE touching wallet
        $cost = (float)$service['selling_price'];
        $categoryKey = $this->mapCategoryKey((string)($service['category_code'] ?? ''));
        $isNinVerification = ($categoryKey === 'nin_verification');
        $isBvnVerification = ($categoryKey === 'bvn_verification');
        $expectedSlipCategory = $isBvnVerification ? 'BVN' : 'NIN';

        $validBvnSlipCodes = ['bvnBasic', 'bvnAdvanced', 'plasticBvn', 'bankBvn'];
        $validNinSlipCodes = ['ninBasic', 'ninRegular', 'ninStandard', 'ninPremium', 'ninVnin', 'ninSpecial'];

        // Strictly reject cross-domain slip templates (NIN slip on BVN or BVN slip on NIN)
        $slipLower = strtolower($slipTypeInput);
        if ($isBvnVerification && (str_starts_with($slipLower, 'nin') || str_starts_with($slipLower, 'tpl_nin'))) {
            Response::error('NIN slip templates cannot be used for BVN verification. Please select a valid BVN slip format.', 422);
        }
        if ($isNinVerification && (str_contains($slipLower, 'bvn') || str_starts_with($slipLower, 'tpl_bvn'))) {
            Response::error('BVN slip templates cannot be used for NIN verification. Please select a valid NIN slip format.', 422);
        }

        $resolvedSlipCode = $isBvnVerification
            ? (in_array($slipTypeInput, $validBvnSlipCodes, true) ? $slipTypeInput : 'bvnBasic')
            : ($serviceKey === 'vnin_verification'
                ? 'ninVnin'
                : (in_array($slipTypeInput, $validNinSlipCodes, true) ? $slipTypeInput : 'ninStandard'));
        $resolvedSlipName = null;

        if ($isNinVerification || $isBvnVerification || $slipTemplateId !== '' || !empty($service['slip_type_supported'])) {
            $tpl = null;
            if ($slipTemplateId !== '') {
                $tpl = $this->db->fetchOne(
                    'SELECT * FROM slip_templates WHERE (id = :id OR slip_code = :code) AND UPPER(category) = :cat LIMIT 1',
                    ['id' => $slipTemplateId, 'code' => $slipTemplateId, 'cat' => $expectedSlipCategory]
                );
            }
            if (!$tpl && $slipTypeInput !== '') {
                $tpl = $this->db->fetchOne(
                    'SELECT * FROM slip_templates WHERE (slip_code = :code OR id = :id) AND UPPER(category) = :cat LIMIT 1',
                    ['code' => $slipTypeInput, 'id' => $slipTypeInput, 'cat' => $expectedSlipCategory]
                );
            }
            if (!$tpl && ($isNinVerification || $isBvnVerification) && $slipTemplateId === '') {
                $tpl = $this->db->fetchOne(
                    'SELECT * FROM slip_templates WHERE slip_code = :code AND UPPER(category) = :cat LIMIT 1',
                    ['code' => $resolvedSlipCode, 'cat' => $expectedSlipCategory]
                );
            }

            if ($tpl) {
                if (!(bool)$tpl['is_active']) {
                    Response::error('The selected slip type is currently disabled. Please select an active slip type.', 422);
                }
                if (!empty($tpl['slip_code'])) {
                    $resolvedSlipCode = (string)$tpl['slip_code'];
                }
                $resolvedSlipName = (string)$tpl['name'];
                if ($serviceKey === 'bvn_retrieval') {
                    // Phone-to-BVN retrieval returns BVN + biodata (no provider BVN slip PDF) and carries its own registry fee
                    $resolvedSlipName = 'BVN Retrieval Report';
                    $slipPrice = ($tpl['price'] !== null && (float)$tpl['price'] > 0) ? (float)$tpl['price'] : 0.0;
                    $cost = max((float)$service['selling_price'], $slipPrice);
                } elseif (!empty($service['slip_type_supported']) && $tpl['price'] !== null && (float)$tpl['price'] > 0) {
                    $cost = (float)$tpl['price'];
                }
            } elseif (($isNinVerification || $isBvnVerification) && $slipTemplateId !== '') {
                Response::error("Selected {$expectedSlipCategory} slip template was not found.", 422);
            }
        }

        if (\HambakTech\Services\AdminOpsContext::isActive()) {
            $cost = \HambakTech\Services\AdminOpsContext::requireUnitCost($serviceKey);
        }

        if ($idempotencyKey === '') {
            $idempotencyKey = trim((string)($request->header('x-idempotency-key') ?? $allInputs['idempotencyKey'] ?? ''));
        }
        $idempKeyNorm = $idempotencyKey !== '' ? substr($idempotencyKey, 0, 120) : null;

        // 3. Fast Idempotency Pre-check BEFORE touching wallet (re-enforced atomically inside TX below)
        if ($idempKeyNorm !== null) {
            try {
                $existingMeta = $this->db->fetchOne(
                    'SELECT id FROM verification_records WHERE user_id = :uid AND idempotency_key = :ikey ORDER BY created_at DESC LIMIT 1',
                    ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                );
                $existing = $existingMeta
                    ? $this->db->fetchOne('SELECT * FROM verification_records WHERE id = :id LIMIT 1', ['id' => $existingMeta['id']])
                    : null;
                if ($existing) {
                    if ($existing['status'] === 'completed') {
                        $enriched = $this->enrichAndSanitizeVerificationRecord($existing, $isAdmin, false, false);
                        if (\HambakTech\Services\AdminOpsContext::isActive()) {
                            $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']) ?? 0.0;
                        } else {
                            $wallet = $this->db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid', ['uid' => $user['id']]);
                            $bal = $wallet ? (float)$wallet['balance'] : (float)($user['wallet_balance'] ?? 0);
                        }
                        Response::success([
                            'duplicate' => true,
                            'verification_id' => $existing['id'],
                            'recordId' => $existing['id'],
                            'reference' => $existing['reference'],
                            'cost' => (float)$existing['cost'],
                            'balance_after' => $bal,
                            'newBalance' => $bal,
                            'slip_type' => $existing['slip_type'],
                            'slip_name' => $resolvedSlipName,
                            'has_original_pdf' => !empty($enriched['has_original_pdf']),
                            'has_result_document' => !empty($enriched['has_result_document']),
                            'result_document' => $enriched['result_document'] ?? null,
                            'result_availability_state' => $enriched['result_availability_state'] ?? null,
                            'result' => $enriched['result'] ?? null,
                            'verified_at' => $existing['created_at'],
                            'service' => [
                                'key' => $serviceKey,
                                'name' => $service['name'],
                                'category' => $categoryKey,
                            ],
                        ], 'Verification already processed for this request.');
                        return;
                    }
                    if ($existing['status'] === 'pending') {
                        Response::error(
                            'This verification request is still in progress. Please use Recover Result instead of submitting again.',
                            409,
                            [
                                'pending' => true,
                                'reference' => $existing['reference'],
                                'idempotency_key' => $idempKeyNorm,
                            ],
                            'VERIFICATION_IN_PROGRESS'
                        );
                    }
                    Response::error(
                        'A request with this idempotency key was already processed and ended in status "' . $existing['status'] . '". Please start a fresh request.',
                        409,
                        ['reference' => $existing['reference'], 'status' => $existing['status']]
                    );
                }
            } catch (Throwable) {
            }
        }

        // 4. Unified Routing Decision (provider_instant | provider_async | internal_manual) BEFORE debiting wallet
        $routerService = new FulfilmentRouterService($this->db);
        $opsProviderOverride = \HambakTech\Services\AdminOpsContext::isActive()
            ? \HambakTech\Services\AdminOpsContext::getRequestedProviderId()
            : null;
        $route = $routerService->resolveRoute($serviceKey, $opsProviderOverride);
        if (!$route) {
            Response::error('Selected verification service routing configuration could not be loaded.', 503);
        }

        $fulfilmentMode = (string)$route['fulfilment_mode'];
        $isManualRoute = ($fulfilmentMode === 'internal_manual');
        $isAsyncRoute = ($fulfilmentMode === 'provider_async' || $serviceKey === 'bvn_retrieval');
        $providerChain = [];
        $adapters = [];
        $usedProvider = (string)$route['provider_id'];

        if ($isManualRoute) {
            $manualCheck = $routerService->canRouteManual($route);
            if (empty($manualCheck['allowed'])) {
                Security::logPrivateError('VerificationRouting', (string)($manualCheck['reason'] ?? 'Manual routing rejected'), [
                    'category' => $categoryKey,
                    'service_key' => $serviceKey,
                ]);
                Response::error((string)($manualCheck['customer_message'] ?? 'This service is temporarily unavailable.'), (int)($manualCheck['code'] ?? 503));
            }
            $usedProvider = 'hambak_manual';
        } else {
            $extCheck = $routerService->canDispatchExternal($route);
            if (empty($extCheck['allowed'])) {
                Security::logPrivateError('VerificationRouting', (string)($extCheck['reason'] ?? 'External dispatch rejected'), [
                    'category' => $categoryKey,
                    'service_key' => $serviceKey,
                    'provider_id' => $route['provider_id'] ?? null,
                ]);
                Response::error((string)($extCheck['customer_message'] ?? Security::ERR_PROVIDER_AUTH), (int)($extCheck['code'] ?? 503));
            }

            if ($opsProviderOverride !== null) {
                // Admin Operations explicit provider override: fail-closed strictly on selected provider (never silently failover to different-cost provider)
                if ($serviceKey === 'bvn_retrieval' && $opsProviderOverride !== '2sureverify') {
                    Response::error('Selected provider does not support BVN Retrieval.', 422);
                }
                $adapterMap = [
                    '2sureverify' => new TwoSureVerifyAdapter(),
                    'veripine' => new VeripineAdapter(),
                    'thegreendome' => new TheGreenDomeAdapter(),
                ];
                $selectedAdapter = $adapterMap[$opsProviderOverride] ?? null;
                if (!$selectedAdapter || !$selectedAdapter->hasCredentials()) {
                    Response::error(Security::ERR_PROVIDER_AUTH, 503);
                }
                $adapters = [$opsProviderOverride => $selectedAdapter];
                $providerChain = [$opsProviderOverride];
                $usedProvider = $opsProviderOverride;
            } elseif ($serviceKey === 'bvn_retrieval') {
                // Async phone-to-BVN retrieval is 2SureVerify-exclusive — NEVER fallback to veripine
                $twoSure = new TwoSureVerifyAdapter();
                if (!$twoSure->hasCredentials()) {
                    Response::error(Security::ERR_PROVIDER_AUTH, 503);
                }
                $adapters = ['2sureverify' => $twoSure];
                $providerChain = ['2sureverify'];
                $usedProvider = '2sureverify';
            } else {
                $requirePdfProvider = ($isNinVerification || ($isBvnVerification && $serviceKey !== 'bvn_retrieval')) && ($resolvedSlipCode !== '');
                $explicitServiceRoute = !empty($route['routing_updated_at']);
                $routing = $this->resolveProviderChain($categoryKey, $route['provider_id'] ?? ($service['provider_id'] ?? null), $requirePdfProvider, $explicitServiceRoute, $serviceKey);
                $providerChain = $routing['chain'];
                $adapters = $routing['adapters'];

                if (empty($providerChain)) {
                    Security::logPrivateError('VerificationRouting', 'No verification provider credentials configured', [
                        'category' => $categoryKey,
                        'service_key' => $serviceKey,
                    ]);
                    Response::error(Security::ERR_PROVIDER_AUTH, 503);
                }
                $usedProvider = $providerChain[0];
            }
        }

        $orderMeta = $routerService->buildOrderRoutingMetadata($route);
        $assignedProvId = (string)($orderMeta['provider_id'] ?? $usedProvider ?? '');
        $optionWholesale = null;
        if (!$isManualRoute && $assignedProvId !== '') {
            $optionInputs = is_array($allInputs) ? $allInputs : [];
            if ($resolvedSlipCode !== '') {
                $optionInputs['slip_code'] = $resolvedSlipCode;
            }
            $optionWholesale = \HambakTech\Services\ProviderOptionPriceService::resolveOptionWholesaleCost(
                $this->db,
                $assignedProvId,
                (string)$serviceKey,
                $optionInputs
            );
        }
        $resolvedProviderCost = $optionWholesale !== null
            ? (float)$optionWholesale['wholesale_cost']
            : (float)($route['wholesale_cost'] ?? $orderMeta['wholesale_cost'] ?? $service['wholesale_cost'] ?? 0);
        $wholesaleCost = \HambakTech\Services\AdminOpsContext::isActive()
            ? $resolvedProviderCost
            : (float)$service['wholesale_cost'];
        $endpoint = trim((string)($route['endpoint'] ?? $service['endpoint'] ?? $serviceKey));

        $supportingDocIds = [];
        foreach ([$allInputs['document_ids'] ?? null, $allInputs['supporting_documents'] ?? null] as $rawDocList) {
            if (is_array($rawDocList)) {
                foreach ($rawDocList as $entry) {
                    $did = ResultDocumentService::extractDocumentIdFromValue($entry);
                    if ($did !== null && !in_array($did, $supportingDocIds, true)) {
                        $supportingDocIds[] = $did;
                    }
                }
            }
        }

        $validatedSupportingDocs = [];
        if (!empty($supportingDocIds)) {
            try {
                $validatedSupportingDocs = ResultDocumentService::validateDocumentsForLinking(
                    $this->db,
                    (string)$user['id'],
                    $supportingDocIds,
                    'verification',
                    null,
                    true
                );
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
                return;
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
                return;
            }
        }

        // Enforce compulsory Transaction PIN verification BEFORE touching wallet
        $pinService = new PinSecurityService($this->db);
        $pinService->requireValidPin($user, $allInputs, 'identity_verification', $serviceKey);

        // 5. Atomic Wallet Debit + Durable Pending Record + Supporting Document Linking inside ONE short DB TX
        $debitCategory = $isBvnVerification ? 'bvn_verification' : 'nin_verification';
        $recordTypeLabel = $isBvnVerification
            ? 'BVN'
            : (str_starts_with($serviceKey, 'demo_') ? 'DEMO' : (str_starts_with($serviceKey, 'phone_') ? 'PHONE' : 'NIN'));

        $reference = $idempKeyNorm !== null
            ? 'VRF_' . strtoupper(substr(hash('sha256', (string)$user['id'] . '|vrf|' . $idempKeyNorm), 0, 12))
            : 'VRF_' . strtoupper(bin2hex(random_bytes(6)));
        $txIdempKey = $idempKeyNorm !== null
            ? 'vrf:' . hash('sha256', (string)$user['id'] . '|' . $idempKeyNorm)
            : null;
        $recordId = Security::generateUuid();
        $initialTimeline = $isManualRoute ? [[
            'step' => 'submitted',
            'status' => 'pending',
            'label' => 'Queued for manual processing',
            'note' => 'Order paid and queued for processing.',
            'at' => gmdate('c'),
        ]] : [];
        $initialResultPayload = $isManualRoute
            ? json_encode(['status' => 'pending', 'fulfilment_mode' => 'internal_manual', 'manual_timeline' => $initialTimeline], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
            : null;

        $availabilitySvc = new \HambakTech\Services\ServiceAvailabilityService($this->db);
        $availabilitySvc->enforceOrRespond([
            'service_domain' => 'verification',
            'service_key' => (string)$serviceKey,
            'provider_id' => (string)($orderMeta['provider_id'] ?? $usedProvider ?? ''),
            'is_active' => true,
            'customer_price' => (float)$cost,
        ], (string)$user['id']);

        $routingDecision = null;
        if (!$isManualRoute) {
            $optInputsForRoute = is_array($allInputs) ? $allInputs : [];
            if ($resolvedSlipCode !== '') {
                $optInputsForRoute['slip_code'] = $resolvedSlipCode;
            }
            $requirePdfForRoute = ($isNinVerification || ($isBvnVerification && $serviceKey !== 'bvn_retrieval')) && ($resolvedSlipCode !== '');
            $routingDecision = \HambakTech\Services\IntelligentRoutingService::evaluateOptionRouting(
                $this->db,
                (string)$serviceKey,
                (string)$categoryKey,
                $optInputsForRoute,
                (float)$cost,
                $requirePdfForRoute,
                $assignedProvId !== '' ? $assignedProvId : null,
                true
            );
            if (empty($routingDecision['ok'])) {
                \HambakTech\Services\IntelligentRoutingService::recordDecision(
                    $this->db,
                    $routingDecision,
                    $reference,
                    'blocked_pre_debit',
                    (string)($routingDecision['error_code'] ?? 'NO_ELIGIBLE_PROVIDER'),
                    'Pre-debit intelligent routing blocked request before charging wallet.'
                );
                \HambakTech\Services\IntelligentRoutingService::notifyAdminRoutingIssue(
                    $this->db,
                    $routingDecision,
                    'Pre-debit routing blocked for ' . $serviceKey,
                    json_encode($routingDecision['rejected'] ?? [], JSON_UNESCAPED_SLASHES) ?: 'No eligible provider.'
                );
                Response::error(
                    (string)($routingDecision['customer_message'] ?? \HambakTech\Services\IntelligentRoutingService::SAFE_MSG_NOT_CHARGED),
                    503,
                    ['code' => (string)($routingDecision['error_code'] ?? 'NO_ELIGIBLE_PROVIDER')]
                );
                return;
            }
            // Narrow dispatch chain strictly to eligible, margin-safe, funded/policy-approved providers
            if (!empty($routingDecision['chain'])) {
                $safeChain = array_values(array_filter(
                    $routingDecision['chain'],
                    static fn (string $pid): bool => isset($adapters[$pid])
                ));
                if (!empty($safeChain)) {
                    $providerChain = $safeChain;
                    $usedProvider = $providerChain[0];
                    $assignedProvId = $usedProvider;
                }
            }
            if ($routingDecision['resolved_wholesale_cost'] !== null) {
                $resolvedProviderCost = (float)$routingDecision['resolved_wholesale_cost'];
            }
        }

        $pricingSafeguard = new \HambakTech\Services\PricingSafeguardService($this->db);
        $sgEval = $pricingSafeguard->enforceOrRespond([
            'service_domain' => 'service_catalogue',
            'service_key' => (string)$serviceKey,
            'service_name' => (string)($service['name'] ?? $serviceKey),
            'provider_id' => $assignedProvId,
            'fulfilment_mode' => $isManualRoute ? 'internal_manual' : (string)($orderMeta['fulfilment_mode'] ?? 'provider_instant'),
            'is_active' => true,
            'customer_price' => (float)$cost,
            'provider_cost' => $resolvedProviderCost,
            'internal_fulfilment_cost' => (float)($orderMeta['internal_fulfilment_cost'] ?? $service['internal_fulfilment_cost'] ?? 0),
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $linkedDocs = [];
        try {
            $txOutcome = $this->db->withTransaction(function (Database $db) use (
                $user,
                $idempKeyNorm,
                $cost,
                $debitCategory,
                $reference,
                $txIdempKey,
                $service,
                $resolvedSlipName,
                $resolvedSlipCode,
                $searchValue,
                $serviceKey,
                $orderMeta,
                $recordId,
                $recordTypeLabel,
                $usedProvider,
                $initialResultPayload,
                $supportingDocIds
            ) {
                if ($idempKeyNorm !== null) {
                    $lockedExisting = $db->fetchOne(
                        'SELECT * FROM verification_records WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                        ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                    );
                    if ($lockedExisting) {
                        return ['existing_record' => $lockedExisting];
                    }
                }

                $debitRes = $this->walletService->debit(
                    (string)$user['id'],
                    $cost,
                    $debitCategory,
                    $reference,
                    "Identity verification fee for {$service['name']}" . ($resolvedSlipName ? " ({$resolvedSlipName})" : '') . " ({$searchValue})",
                    'internal',
                    [
                        'service_key' => $serviceKey,
                        'search_value' => $searchValue,
                        'slip_type' => $resolvedSlipCode,
                        'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                    ],
                    $txIdempKey
                );

                try {
                    $db->execute(
                        'INSERT INTO verification_records
                         (id, user_id, type, service_key, search_value, provider, cost, provider_cost,
                          fulfilment_mode, routing_snapshot, sla_due_at, internal_fulfilment_cost,
                          status, normalized_status, reference, slip_type, has_slip, idempotency_key, result_data, created_at)
                         VALUES
                         (:id, :uid, :type, :skey, :search, :prov, :cost, 0.00,
                          :fmode, :rsnap, :sladue, :icost,
                          "pending", "pending", :ref, :slip, 0, :ikey, :rdata, NOW())',
                        [
                            'id' => $recordId,
                            'uid' => $user['id'],
                            'type' => $recordTypeLabel,
                            'skey' => $serviceKey,
                            'search' => $searchValue,
                            'prov' => $usedProvider,
                            'cost' => $cost,
                            'fmode' => $orderMeta['fulfilment_mode'],
                            'rsnap' => $orderMeta['routing_snapshot_json'],
                            'sladue' => $orderMeta['sla_due_at'],
                            'icost' => $orderMeta['internal_fulfilment_cost'],
                            'ref' => $reference,
                            'slip' => $resolvedSlipCode,
                            'ikey' => $idempKeyNorm,
                            'rdata' => $initialResultPayload,
                        ]
                    );
                } catch (Throwable $insEx) {
                    $isDup = ($insEx instanceof \PDOException && ((string)$insEx->getCode() === '23000' || (int)($insEx->errorInfo[1] ?? 0) === 1062))
                        || str_contains(strtolower($insEx->getMessage()), 'duplicate entry');
                    if ($isDup) {
                        throw $insEx;
                    }
                    $db->execute(
                        'INSERT INTO verification_records
                         (id, user_id, type, service_key, search_value, provider, cost, provider_cost, status, reference, slip_type, has_slip, idempotency_key, result_data, created_at)
                         VALUES
                         (:id, :uid, :type, :skey, :search, :prov, :cost, 0.00, "pending", :ref, :slip, 0, :ikey, :rdata, NOW())',
                        [
                            'id' => $recordId,
                            'uid' => $user['id'],
                            'type' => $recordTypeLabel,
                            'skey' => $serviceKey,
                            'search' => $searchValue,
                            'prov' => $usedProvider,
                            'cost' => $cost,
                            'ref' => $reference,
                            'slip' => $resolvedSlipCode,
                            'ikey' => $idempKeyNorm,
                            'rdata' => $initialResultPayload,
                        ]
                    );
                }

                $txLinkedDocs = [];
                if (!empty($supportingDocIds)) {
                    $txLinkedDocs = ResultDocumentService::linkUploadedDocuments(
                        $db,
                        (string)$user['id'],
                        $supportingDocIds,
                        'verification',
                        $recordId,
                        true
                    );
                    $formattedSuppDocs = [];
                    foreach ($txLinkedDocs as $dr) {
                        $formattedSuppDocs[] = [
                            'id' => $dr['id'],
                            'doc_key' => str_replace('verification_', '', (string)($dr['document_type'] ?? 'supporting_doc')),
                            'original_name' => $dr['original_name'],
                            'mime_type' => $dr['mime_type'],
                            'file_size' => (int)($dr['file_size'] ?? 0),
                            'sha256_hash' => $dr['sha256_hash'] ?? null,
                            'file_url' => '/api/verification/document/' . $dr['id'],
                        ];
                    }
                    try {
                        $db->execute(
                            'UPDATE verification_records SET supporting_documents = :sd WHERE id = :id',
                            ['sd' => json_encode($formattedSuppDocs, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), 'id' => $recordId]
                        );
                    } catch (Throwable) {
                    }
                }

                return [
                    'debit_result' => $debitRes,
                    'linked_docs' => $txLinkedDocs,
                ];
            });
        } catch (Throwable $e) {
            if ((int)$e->getCode() === 409) {
                Response::error($e->getMessage(), 409);
            }
            $isDupRace = $idempKeyNorm !== null && (
                ($e instanceof \PDOException && ((string)$e->getCode() === '23000' || (int)($e->errorInfo[1] ?? 0) === 1062))
                || str_contains(strtolower($e->getMessage()), 'duplicate entry')
            );
            if ($isDupRace) {
                $existing = $this->db->fetchOne(
                    'SELECT * FROM verification_records WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1',
                    ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                );
                if ($existing) {
                    $txOutcome = ['existing_record' => $existing];
                } else {
                    Response::error('A duplicate request is currently being processed. Please check your verification history shortly.', 409);
                }
            } else {
                if (\HambakTech\Services\AdminOpsContext::isActive() && in_array((int)$e->getCode(), [402, 503], true)) {
                    Response::error($e->getMessage(), (int)$e->getCode());
                    return;
                }
                $errMsg = Security::sanitizeWalletDebitError($e);
                $httpStatus = Security::isCustomerWalletInsufficient($e) ? 400 : 500;
                Response::error($errMsg, $httpStatus);
                return;
            }
        }

        if (!empty($txOutcome['existing_record'])) {
            $existing = $txOutcome['existing_record'];
            if (($existing['status'] ?? '') === 'completed') {
                $enriched = $this->enrichAndSanitizeVerificationRecord($existing, $isAdmin, false, false);
                if (\HambakTech\Services\AdminOpsContext::isActive()) {
                    $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']) ?? 0.0;
                } else {
                    $wallet = $this->db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid', ['uid' => $user['id']]);
                    $bal = $wallet ? (float)$wallet['balance'] : (float)($user['wallet_balance'] ?? 0);
                }
                Response::success([
                    'duplicate' => true,
                    'verification_id' => $existing['id'],
                    'recordId' => $existing['id'],
                    'reference' => $existing['reference'],
                    'cost' => (float)$existing['cost'],
                    'balance_after' => $bal,
                    'newBalance' => $bal,
                    'slip_type' => $existing['slip_type'],
                    'slip_name' => $resolvedSlipName,
                    'has_original_pdf' => !empty($enriched['has_original_pdf']),
                    'has_result_document' => !empty($enriched['has_result_document']),
                    'result_document' => $enriched['result_document'] ?? null,
                    'result_availability_state' => $enriched['result_availability_state'] ?? null,
                    'result' => $enriched['result'] ?? null,
                    'verified_at' => $existing['created_at'],
                    'service' => [
                        'key' => $serviceKey,
                        'name' => $service['name'],
                        'category' => $categoryKey,
                    ],
                ], 'Verification already processed for this request.');
                return;
            }
            if (($existing['status'] ?? '') === 'pending') {
                Response::error(
                    'This verification request is still in progress. Please use Recover Result instead of submitting again.',
                    409,
                    [
                        'pending' => true,
                        'reference' => $existing['reference'],
                        'idempotency_key' => $idempKeyNorm,
                    ],
                    'VERIFICATION_IN_PROGRESS'
                );
            }
            Response::error(
                'A request with this idempotency key already finished with status "' . ($existing['status'] ?? 'failed') . '". Please submit a fresh request.',
                409,
                ['reference' => $existing['reference'], 'status' => $existing['status'] ?? 'failed']
            );
        }

        $debitResult = $txOutcome['debit_result'];
        $linkedDocs = $txOutcome['linked_docs'] ?? [];
        if (!empty($linkedDocs)) {
            ResultDocumentService::recordDocumentAudit($this->db, $user, 'VERIFICATION_DOCUMENTS_LINKED', [
                'record_id' => $recordId,
                'reference' => $reference,
                'document_ids' => array_column($linkedDocs, 'id'),
            ], $request->getIp());
        }

        // 5B. Internal Manual Path: Zero external calls, stay pending in HAMBAK MANUAL queue
        if ($isManualRoute) {
            FootprintService::record([
                'user_id' => $user['id'],
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => 'IDENTITY_MANUAL_SUBMITTED',
                'service_type' => $serviceKey,
                'reference' => $reference,
                'provider' => 'hambak_manual',
                'status' => 'pending',
                'amount' => $cost,
                'metadata' => [
                    'fulfilment_mode' => 'internal_manual',
                    'sla_due_at' => $orderMeta['sla_due_at'],
                    'slip_type' => $resolvedSlipCode,
                ],
            ]);

            CustomerNotificationDispatcher::dispatch($this->db, [
                'user_id' => (string)$user['id'],
                'event' => 'application_received',
                'event_key' => 'application_received:verification:' . $recordId,
                'domain' => 'verification',
                'record_id' => $recordId,
                'reference' => $reference,
                'title' => ($service['name'] ?? 'Verification') . ' Request Queued',
                'message' => "Your {$service['name']} request ({$reference}) has been received by our internal fulfilment desk.",
                'notif_type' => 'info',
                'category' => 'service',
                'action_link' => '#verification?ref=' . urlencode($reference),
                'action_label' => 'View Verification',
                'service_name' => (string)($service['name'] ?? 'Identity Verification'),
                'status_label' => 'PENDING',
                'email_meta_rows' => [
                    'Service' => (string)($service['name'] ?? 'Identity Verification'),
                    'Slip Format' => (string)($resolvedSlipName ?: ($resolvedSlipCode ?: 'Standard')),
                    'Amount Charged' => '₦' . number_format((float)$cost, 2),
                    'Reference' => $reference,
                    'Status' => 'Queued for Processing',
                ],
                'send_in_app' => true,
                'send_message' => true,
                'send_email' => true,
                'audit_action' => 'VERIFICATION_QUEUED_EMAIL',
            ]);

            Response::success([
                'pending' => true,
                'async' => true,
                'status' => 'pending',
                'fulfilment_mode' => 'internal_manual',
                'sla_due_at' => $orderMeta['sla_due_at'],
                'verification_id' => $recordId,
                'recordId' => $recordId,
                'reference' => $reference,
                'cost' => $cost,
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'slip_type' => $resolvedSlipCode,
                'slip_name' => $resolvedSlipName,
                'has_original_pdf' => false,
                'result' => null,
                'service' => [
                    'key' => $serviceKey,
                    'name' => $service['name'],
                    'category' => $categoryKey,
                    'fulfilment_mode' => 'internal_manual',
                    'sla_hours' => $orderMeta['sla_hours'],
                    'estimated_turnaround' => $route['estimated_turnaround'] ?? null,
                ],
            ], 'Your request has been queued with our fulfilment desk and will be processed within the stated turnaround window.');
            return;
        }

        // 6. Dispatch to Real Upstream Provider Adapter (with dispatch lock & async pending support)
        $lockAcquired = $routerService->acquireDispatchLock('verification_records', $recordId);
        if (!$lockAcquired) {
            Response::error('Verification dispatch is already in progress. Please refresh status shortly.', 409);
        }

        $dispatchErrForLock = null;
        $dispatchPhase = 'pre_dispatch';
        try {
            $payload = array_merge($allInputs, [
                'service_key' => $serviceKey,
                'search_value' => $searchValue,
                'slip_type' => $resolvedSlipCode,
                'tier' => $tier,
                'reference' => $reference,
            ]);

            $providerResult = null;
            $providerPending = null;
            $lastErrorMsg = 'Upstream identity verification failed.';
            $primaryErrorMsg = null;
            $attemptErrors = [];
            $failoverTrace = [];
            $origProviderId = $providerChain[0] ?? $usedProvider;

            foreach ($providerChain as $idx => $candidateProv) {
                $usedProvider = $candidateProv;
                $candidateAdapter = $adapters[$candidateProv];
                $candEndpoint = $endpoint;
                if ($idx > 0) {
                    $hasMappedEp = false;
                    try {
                        $mapRow = $this->db->fetchOne(
                            'SELECT provider_endpoint FROM provider_service_mappings WHERE provider_id = :pid AND service_key = :sk AND is_active = 1 LIMIT 1',
                            ['pid' => $candidateProv, 'sk' => $serviceKey]
                        );
                        if ($mapRow && !empty(trim((string)$mapRow['provider_endpoint']))) {
                            $candEndpoint = trim((string)$mapRow['provider_endpoint']);
                            $hasMappedEp = true;
                        }
                    } catch (Throwable) {
                    }
                    if (!$hasMappedEp && ($candEndpoint === '' || !preg_match('/(nin|phone|demo|bvn|ipe|valid|personal)/i', $candEndpoint))) {
                        $candEndpoint = $serviceKey;
                    }
                }
                $attemptPayload = $payload;
                $attemptRef = $idx > 0 ? ($reference . '_FB' . $idx) : $reference;
                $attemptPayload['reference'] = $attemptRef;
                if ($idx > 0) {
                    // Re-check fallback provider's exact option wholesale cost & margin safeguard before submitting!
                    $fbOptCost = \HambakTech\Services\ProviderOptionPriceService::resolveOptionWholesaleCost(
                        $this->db,
                        $candidateProv,
                        (string)$serviceKey,
                        $attemptPayload
                    );
                    if ($fbOptCost !== null && (float)$cost > 0 && (float)$cost < (float)$fbOptCost['wholesale_cost']) {
                        $failoverTrace[] = [
                            'original_provider' => $origProviderId,
                            'selected_provider' => $candidateProv,
                            'attempt_reference' => $attemptRef,
                            'attempt_status' => 'blocked_negative_margin',
                            'reason' => "Fallback skipped: retail ₦{$cost} < wholesale ₦{$fbOptCost['wholesale_cost']} on {$candidateProv}",
                            'final_provider' => null,
                        ];
                        if ($routingDecision !== null) {
                            \HambakTech\Services\IntelligentRoutingService::recordDecision(
                                $this->db,
                                array_merge($routingDecision, ['selected_provider' => $candidateProv, 'resolved_wholesale_cost' => (float)$fbOptCost['wholesale_cost'], 'decision_status' => 'fallback_blocked_margin']),
                                $attemptRef,
                                'blocked_negative_margin',
                                'MARGIN_SAFEGUARD_BLOCKED',
                                'Fallback provider blocked because switching would create a negative margin.'
                            );
                        }
                        continue;
                    }
                    if ($fbOptCost !== null) {
                        $wholesaleCost = (float)$fbOptCost['wholesale_cost'];
                    }
                }
                $attemptRes = $candidateAdapter->verify($candEndpoint, $attemptPayload);
                $candStatusLower = strtolower((string)($attemptRes['status'] ?? ''));
                $isDefinitiveBusinessFailure = in_array($candStatusLower, ['failed', 'error', 'not_found', 'no_record', 'rejected', 'invalid'], true)
                    || in_array((int)($attemptRes['code'] ?? 0), [400, 402, 404, 409, 422], true);
                $candUncertain = !empty($attemptRes['uncertain_outcome'])
                    || (
                        array_key_exists('pre_acceptance_failure', $attemptRes)
                        && empty($attemptRes['pre_acceptance_failure'])
                        && empty($attemptRes['success'])
                        && empty($attemptRes['pending'])
                        && !$isDefinitiveBusinessFailure
                    );

                $attemptOk = !$candUncertain
                    && (!isset($attemptRes['success']) || (bool)$attemptRes['success'] === true)
                    && empty($attemptRes['is_simulated'])
                    && !in_array($candStatusLower, ['failed', 'error', 'not_found', 'no_record', 'rejected'], true);

                $isAsyncAccepted = $attemptOk && (
                    !empty($attemptRes['pending'])
                    || in_array($candStatusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true)
                );

                if ($candUncertain) {
                    // Timeout / malformed / non-JSON: NEVER resubmit to another provider and NEVER auto-refund!
                    $failoverTrace[] = [
                        'original_provider' => $origProviderId,
                        'selected_provider' => $candidateProv,
                        'attempt_reference' => $attemptRef,
                        'attempt_status' => 'uncertain_pending_reconciliation',
                        'reason' => (string)($attemptRes['diagnostic_message'] ?? $attemptRes['message'] ?? 'Uncertain upstream response'),
                        'final_provider' => $candidateProv,
                        'api_cost' => 0.0,
                    ];
                    if ($routingDecision !== null) {
                        \HambakTech\Services\IntelligentRoutingService::recordDecision(
                            $this->db,
                            array_merge($routingDecision, ['selected_provider' => $candidateProv, 'decision_status' => 'uncertain_pending']),
                            $attemptRef,
                            'uncertain_pending_reconciliation',
                            'TIMEOUT_UNKNOWN',
                            'Upstream outcome unknown; halted failover to prevent duplicate fulfilment.'
                        );
                    }
                    $attemptRes['pending'] = true;
                    $attemptRes['uncertain_outcome'] = true;
                    $attemptRes['provider_status'] = 'unknown_pending_reconciliation';
                    $attemptRes['message'] = \HambakTech\Services\IntelligentRoutingService::SAFE_MSG_UNKNOWN_PENDING;
                    $providerPending = $attemptRes;
                    break;
                }

                if ($attemptOk) {
                    $candidateNormalized = $this->extractNormalizedIdentity($attemptRes, $isBvnVerification, $isNinVerification);
                    $hasSubstantive = $this->hasSubstantiveIdentityData($candidateNormalized, $isBvnVerification);
                    if ($isAsyncAccepted || ($isAsyncRoute && !$hasSubstantive)) {
                        $failoverTrace[] = [
                            'original_provider' => $origProviderId,
                            'selected_provider' => $candidateProv,
                            'attempt_reference' => $attemptRef,
                            'attempt_status' => 'accepted_pending',
                            'reason' => $idx > 0 ? 'Previous provider pre-acceptance failure' : 'Primary dispatch',
                            'final_provider' => $candidateProv,
                        ];
                        $providerPending = $attemptRes;
                        break;
                    }
                    if (($isNinVerification || $isBvnVerification) && !$hasSubstantive) {
                        $attemptOk = false;
                        $attemptRes['code'] = (int)($attemptRes['code'] ?? 422);
                        $attemptRes['message'] = 'No verified identity details were returned for this request. Please review the details entered and try again.';
                    }
                }

                if ($attemptOk) {
                    $failoverTrace[] = [
                        'original_provider' => $origProviderId,
                        'selected_provider' => $candidateProv,
                        'attempt_reference' => $attemptRef,
                        'attempt_status' => 'completed',
                        'reason' => $idx > 0 ? 'Previous provider pre-acceptance failure' : 'Primary dispatch',
                        'final_provider' => $candidateProv,
                    ];
                    if ($routingDecision !== null) {
                        \HambakTech\Services\IntelligentRoutingService::recordDecision(
                            $this->db,
                            array_merge($routingDecision, ['selected_provider' => $candidateProv, 'decision_status' => $idx > 0 ? 'fallback_completed' : 'primary_completed']),
                            $attemptRef,
                            'completed',
                            null,
                            $idx > 0 ? 'Completed via eligible fallback provider after confirmed pre-acceptance failure.' : 'Completed via primary provider.'
                        );
                    }
                    $providerResult = $attemptRes;
                    break;
                }
                $rawCandMsg = trim((string)($attemptRes['message'] ?? 'Verification failed'));
                $candCode = (int)($attemptRes['code'] ?? 502);
                $attemptErrors[] = "[{$candidateProv} HTTP {$candCode}] {$rawCandMsg}";
                $failoverTrace[] = [
                    'original_provider' => $origProviderId,
                    'selected_provider' => $candidateProv,
                    'attempt_reference' => $attemptRef,
                    'attempt_status' => 'failed_pre_acceptance',
                    'http_code' => $candCode,
                    'reason' => mb_substr($rawCandMsg, 0, 240),
                    'final_provider' => null,
                ];

                $candidateMsg = $rawCandMsg;
                if ($idx === 0 && $candidateMsg !== '') {
                    $primaryErrorMsg = $candidateMsg;
                }
                $candLower = strtolower($candidateMsg);
                $isMerchantWalletErr = str_contains($candLower, 'insufficient') && (str_contains($candLower, 'balance') || str_contains($candLower, 'fund'));
                $isUpstreamOutage = !empty($attemptRes['upstream_unavailable'])
                    || $candCode >= 500
                    || str_contains($candLower, 'connection failed')
                    || str_contains($candLower, 'upstream error')
                    || str_contains($candLower, 'connection error')
                    || str_contains($candLower, 'non-json');
                if ($isMerchantWalletErr || $isUpstreamOutage) {
                    $candidateMsg = 'Identity gateway service is temporarily unavailable. Please try again shortly.';
                }
                if ($idx > 0 && $primaryErrorMsg !== null && str_contains(strtolower($primaryErrorMsg), 'no record found') && ($isMerchantWalletErr || $isUpstreamOutage || str_contains($candLower, 'unavailable'))) {
                    $lastErrorMsg = $primaryErrorMsg;
                } elseif ($candidateMsg !== '') {
                    $lastErrorMsg = $candidateMsg;
                }
            }

            if ($providerPending !== null) {
                $dispatchPhase = 'provider_accepted';
                $nestedP = is_array($providerPending['data'] ?? null) ? $providerPending['data'] : [];
                $isPendingUncertain = !empty($providerPending['uncertain_outcome']);
                $provRef = trim((string)($providerPending['reference'] ?? $nestedP['reference'] ?? $reference));
                $provTxId = trim((string)($providerPending['provider_transaction_id'] ?? $providerPending['transaction_id'] ?? $nestedP['transaction_id'] ?? ''));
                $provStat = trim((string)($providerPending['provider_status'] ?? $providerPending['status'] ?? ($isPendingUncertain ? 'unknown_pending_reconciliation' : 'pending')));
                $costExtractionPending = ProviderCostExtractor::extract(
                    $usedProvider,
                    $providerPending,
                    $wholesaleCost,
                    $cost,
                    $orderMeta
                );
                $estCost = $isPendingUncertain ? 0.0 : (float)$costExtractionPending['external_provider_cost'];
                $normPending = StatusNormalizationService::normalizeFromProvider($provStat, ['pending' => true]);
                $rawPendingForHist = $providerPending['raw'] ?? $providerPending;
                if (!is_array($rawPendingForHist)) {
                    $rawPendingForHist = ['raw_value' => (string)$rawPendingForHist];
                }
                if ($isPendingUncertain) {
                    $rawPendingForHist['_uncertain_outcome'] = true;
                }
                if (!empty($failoverTrace)) {
                    $rawPendingForHist['_failover_trace'] = $failoverTrace;
                }
                $sanitizedPendingResp = ProviderResponseSanitizer::appendEventHistory(
                    null,
                    $isPendingUncertain ? 'initial_submit_uncertain' : 'initial_submit',
                    $rawPendingForHist,
                    $provStat !== '' ? $provStat : 'pending'
                );

                $pendingSnapshot = [
                    'status' => 'pending',
                    'pending' => true,
                    'pending_reconciliation' => $isPendingUncertain,
                    'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                    'message' => $isPendingUncertain
                        ? Security::ERR_COMM_UNKNOWN
                        : trim((string)($providerPending['message'] ?? 'Request submitted and awaiting registry completion.')),
                    'provider_reference' => $provRef,
                    'provider_transaction_id' => $provTxId !== '' ? $provTxId : null,
                ];

                try {
                    $this->db->execute(
                        'UPDATE verification_records
                         SET provider = :prov, provider_cost = :pcost, status = "pending", normalized_status = :nstat,
                             provider_reference = :pref, provider_transaction_id = :ptx, provider_status = :pstat,
                             provider_response = :pres, result_data = :rdata, updated_at = NOW()
                         WHERE id = :id',
                        [
                            'prov' => $usedProvider,
                            'pcost' => $estCost,
                            'nstat' => $normPending,
                            'pref' => $provRef,
                            'ptx' => $provTxId !== '' ? $provTxId : null,
                            'pstat' => $provStat !== '' ? $provStat : 'pending',
                            'pres' => $sanitizedPendingResp,
                            'rdata' => json_encode($pendingSnapshot, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                            'id' => $recordId,
                        ]
                    );
                } catch (Throwable) {
                    $this->db->execute(
                        'UPDATE verification_records
                         SET provider = :prov, provider_cost = :pcost, status = "pending", result_data = :rdata
                         WHERE id = :id',
                        [
                            'prov' => $usedProvider,
                            'pcost' => $estCost,
                            'rdata' => json_encode($pendingSnapshot, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                            'id' => $recordId,
                        ]
                    );
                }

                $routerService->releaseDispatchLock('verification_records', $recordId, null);

                FootprintService::record([
                    'user_id' => $user['id'],
                    'user_email' => $user['email'] ?? null,
                    'user_name' => $user['full_name'] ?? null,
                    'category' => 'service',
                    'action' => 'IDENTITY_VERIFY_ASYNC_PENDING',
                    'service_type' => $serviceKey,
                    'reference' => $reference,
                    'provider' => $usedProvider,
                    'status' => 'pending',
                    'amount' => $cost,
                    'metadata' => [
                        'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                        'sla_due_at' => $orderMeta['sla_due_at'],
                        'provider_reference' => $provRef,
                        'cost_source' => $costExtractionPending['cost_source'],
                    ],
                ]);
                try {
                    \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('verification_records', (string)$recordId);
                } catch (Throwable) {
                }

                CustomerNotificationDispatcher::dispatch($this->db, [
                    'user_id' => (string)$user['id'],
                    'event' => 'application_received',
                    'event_key' => 'application_received:verification:' . $recordId,
                    'domain' => 'verification',
                    'record_id' => $recordId,
                    'reference' => $reference,
                    'title' => ($service['name'] ?? 'Identity Verification') . ' Submitted & Processing',
                    'message' => "Your {$service['name']} request ({$reference}) has been submitted and is currently processing.",
                    'notif_type' => 'info',
                    'category' => 'service',
                    'action_link' => '#verification?ref=' . urlencode($reference),
                    'action_label' => 'Check Status',
                    'service_name' => (string)($service['name'] ?? 'Identity Verification'),
                    'status_label' => 'Processing',
                    'email_meta_rows' => [
                        'Service' => (string)($service['name'] ?? 'Identity Verification'),
                        'Slip Format' => (string)($resolvedSlipName ?: ($resolvedSlipCode ?: 'Standard')),
                        'Amount Charged' => '₦' . number_format((float)$cost, 2),
                        'Reference' => $reference,
                        'Status' => 'Processing',
                    ],
                    'send_in_app' => true,
                    'send_message' => true,
                    'send_email' => true,
                    'audit_action' => 'VERIFICATION_ASYNC_SUBMIT_EMAIL',
                ]);

                Response::success([
                    'pending' => true,
                    'async' => true,
                    'status' => 'pending',
                    'normalized_status' => $normPending,
                    'status_label' => StatusNormalizationService::getLabel($normPending),
                    'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                    'sla_due_at' => $orderMeta['sla_due_at'],
                    'verification_id' => $recordId,
                    'recordId' => $recordId,
                    'reference' => $reference,
                    'cost' => $cost,
                    'balance_after' => $debitResult['balance_after'],
                    'newBalance' => $debitResult['balance_after'],
                    'slip_type' => $resolvedSlipCode,
                    'slip_name' => $resolvedSlipName,
                    'has_original_pdf' => false,
                    'result' => null,
                    'service' => [
                        'key' => $serviceKey,
                        'name' => $service['name'],
                        'category' => $categoryKey,
                        'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                        'sla_hours' => $orderMeta['sla_hours'],
                    ],
                ], 'Your BVN retrieval request has been submitted and is awaiting asynchronous confirmation. Use Check Status to retrieve your result.');
                return;
            }

            if ($providerResult === null) {
                throw new Exception($lastErrorMsg);
            }

            $dispatchPhase = 'provider_completed';
            $resultData = $this->extractNormalizedIdentity($providerResult, $isBvnVerification, $isNinVerification);
            if (($isNinVerification || $isBvnVerification) && !$this->hasSubstantiveIdentityData($resultData, $isBvnVerification)) {
                $dispatchPhase = 'pre_dispatch';
                throw new Exception('Identity verification did not return valid identity details.');
            }
            $costExtraction = ProviderCostExtractor::extract(
                $usedProvider,
                $providerResult,
                $wholesaleCost,
                $cost,
                $orderMeta
            );
            $actualProviderCost = (float)$costExtraction['external_provider_cost'];
            $verifiedAt = date('c');

            $provRefCompleted = trim((string)($providerResult['reference'] ?? $reference));
            $provTxCompleted = trim((string)($providerResult['provider_transaction_id'] ?? $providerResult['transaction_id'] ?? ''));
            $provStatCompleted = trim((string)($providerResult['provider_status'] ?? $providerResult['status'] ?? 'completed'));
            $rawCompletedForHist = $providerResult['raw'] ?? $providerResult;
            if (!is_array($rawCompletedForHist)) {
                $rawCompletedForHist = ['raw_value' => (string)$rawCompletedForHist];
            }
            if (!empty($failoverTrace)) {
                $rawCompletedForHist['_failover_trace'] = $failoverTrace;
            }
            $sanitizedSyncResp = ProviderResponseSanitizer::appendEventHistory(
                null,
                'initial_submit',
                $rawCompletedForHist,
                $provStatCompleted !== '' ? $provStatCompleted : 'completed'
            );

            // Persist any valid provider-returned PDF across all known payload keys/URLs and release atomically
            $storedVerifDoc = null;
            $pdfRetrievalStatus = 'unavailable';
            $pdfRetrievalError = null;
            try {
                $hdrs = $this->getProviderAuthHeaders($usedProvider);
                $syncInput = array_merge($resultData, $providerResult);
                $pdfSync = ResultDocumentService::syncVerificationPdfFromProvider(
                    $this->db,
                    [
                        'id' => $recordId,
                        'user_id' => (string)$user['id'],
                        'reference' => $reference,
                        'provider' => $usedProvider,
                        'service_key' => $serviceKey,
                        'provider_reference' => $provRefCompleted,
                        'result_document_id' => null,
                    ],
                    $syncInput,
                    $hdrs,
                    true
                );
                $storedVerifDoc = $pdfSync['document'] ?? null;
                $pdfRetrievalStatus = (string)($pdfSync['retrieval_status'] ?? 'unavailable');
                $pdfRetrievalError = $pdfSync['retrieval_error'] ?? null;
            } catch (Throwable $pdfEx) {
                $pdfRetrievalStatus = 'failed';
                $pdfRetrievalError = $pdfEx->getMessage();
                Security::logPrivateError('VerificationPdfPersist', $pdfEx, [
                    'record_id' => $recordId,
                    'reference' => $reference,
                    'provider' => $usedProvider,
                ]);
            }

            $storedSafeResult = $resultData;
            if ($storedVerifDoc !== null) {
                unset($storedSafeResult['pdf_base64'], $storedSafeResult['pdf_url']);
            }
            $encodedRecordResult = json_encode(
                $storedSafeResult,
                JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
            ) ?: '{}';
            $hasSlipFlag = ($storedVerifDoc !== null || !empty($resultData['pdf_base64']) || !empty($resultData['pdf_url'])) ? 1 : 0;

            try {
                $this->db->execute(
                    'UPDATE verification_records
                     SET provider = :prov, provider_cost = :pcost, status = "completed", normalized_status = "completed", has_slip = :hslip,
                         result_document_id = COALESCE(:rdid, result_document_id),
                         result_source = CASE WHEN :rdid2 IS NOT NULL THEN :rsrc ELSE result_source END,
                         result_retrieval_status = :rstat,
                         result_retrieval_error = :rerr,
                         result_retrieved_at = CASE WHEN :rdid3 IS NOT NULL THEN NOW() ELSE result_retrieved_at END,
                         provider_reference = :pref, provider_transaction_id = :ptx, provider_status = :pstat,
                         provider_response = :pres, completed_at = NOW(), updated_at = NOW(), result_data = :result
                     WHERE id = :id',
                    [
                        'prov' => $usedProvider,
                        'pcost' => $actualProviderCost,
                        'hslip' => $hasSlipFlag,
                        'rdid' => $storedVerifDoc['id'] ?? null,
                        'rdid2' => $storedVerifDoc['id'] ?? null,
                        'rsrc' => $storedVerifDoc['document_source'] ?? null,
                        'rstat' => $storedVerifDoc !== null ? 'ready' : $pdfRetrievalStatus,
                        'rerr' => $storedVerifDoc !== null ? null : ($pdfRetrievalError ? substr((string)$pdfRetrievalError, 0, 500) : null),
                        'rdid3' => $storedVerifDoc['id'] ?? null,
                        'pref' => $provRefCompleted,
                        'ptx' => $provTxCompleted !== '' ? $provTxCompleted : null,
                        'pstat' => $provStatCompleted !== '' ? $provStatCompleted : 'completed',
                        'pres' => $sanitizedSyncResp,
                        'result' => $encodedRecordResult,
                        'id' => $recordId,
                    ]
                );
                if ($storedVerifDoc !== null && !empty($storedVerifDoc['id'])) {
                    ResultDocumentService::setDocumentReleaseState($this->db, (string)$storedVerifDoc['id'], 'released');
                }
            } catch (Throwable $updEx) {
                Security::logPrivateError('VerificationCompletionUpdateFallback', $updEx, ['record_id' => $recordId]);
                $this->db->execute(
                    'UPDATE verification_records
                     SET provider = :prov, provider_cost = :pcost, status = "completed", has_slip = :hslip, result_data = :result
                     WHERE id = :id',
                    [
                        'prov' => $usedProvider,
                        'pcost' => $actualProviderCost,
                        'hslip' => $hasSlipFlag,
                        'result' => $encodedRecordResult,
                        'id' => $recordId,
                    ]
                );
            }
            $dispatchPhase = 'record_finalized';
            $routerService->releaseDispatchLock('verification_records', $recordId, null);
            try {
                (new \HambakTech\Services\AdminOpsWalletService($this->db))->syncVerificationOpsStatus(
                    (string)$reference,
                    'completed',
                    $actualProviderCost > 0 ? (float)$actualProviderCost : null,
                    (string)$recordId
                );
            } catch (Throwable) {
            }

            $freshCompletedRow = $this->db->fetchOne('SELECT * FROM verification_records WHERE id = :id LIMIT 1', ['id' => $recordId]) ?: [
                'id' => $recordId,
                'user_id' => $user['id'],
                'provider' => $usedProvider,
                'service_key' => $serviceKey,
                'status' => 'completed',
                'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                'result_document_id' => $storedVerifDoc['id'] ?? null,
                'result_retrieval_status' => $storedVerifDoc !== null ? 'ready' : $pdfRetrievalStatus,
            ];
            $resultMeta = [];
            try {
                $resultMeta = ResultDocumentService::formatResultMetadata($this->db, $freshCompletedRow, 'verification', $isAdmin);
            } catch (Throwable $metaEx) {
                Security::logPrivateError('VerificationResultMetaError', $metaEx, ['record_id' => $recordId, 'reference' => $reference]);
            }
            $hasResultDoc = !empty($resultMeta['has_result_document']) || ($storedVerifDoc !== null);
            $hasOriginalPdf = $hasResultDoc || !empty($resultData['pdf_base64']) || !empty($resultData['pdf_url']);

            $customerSafeResult = $resultData;
            if (is_array($customerSafeResult)) {
                $customerSafeResult = $this->sanitizeResultForCustomer($customerSafeResult, $serviceKey, $recordTypeLabel);
                if ($hasOriginalPdf) {
                    $customerSafeResult['pdf_url'] = '/api/verification/record/' . $recordId . '/pdf?download=1';
                }
            }

            FootprintService::record([
                'user_id' => $user['id'],
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => $isBvnVerification ? 'BVN_VERIFIED' : 'IDENTITY_VERIFIED',
                'service_type' => $serviceKey,
                'reference' => $reference,
                'provider' => $usedProvider,
                'status' => 'successful',
                'amount' => $cost,
                'metadata' => [
                    'slip_type' => $resolvedSlipCode,
                    'slip_name' => $resolvedSlipName,
                    'search_type' => $recordTypeLabel,
                    'has_original_pdf' => $hasOriginalPdf,
                    'result_retrieval_status' => $storedVerifDoc !== null ? 'ready' : $pdfRetrievalStatus,
                ],
            ]);
            try {
                \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('verification_records', (string)$recordId);
            } catch (Throwable) {
            }

            // Trigger referral & loyalty points reward if user was referred
            try {
                (new ReferralEngineService($this->db))->recordQualifyingTransaction([
                    'user_id' => (string)$user['id'],
                    'service_category' => $isBvnVerification ? 'bvn_verification' : 'nin_verification',
                    'service_key' => $serviceKey,
                    'source_reference' => $reference,
                    'gross_amount' => $cost,
                    'wholesale_cost' => $actualProviderCost,
                    'gateway_fee' => 0.0,
                ]);
            } catch (Throwable $refEx) {
                error_log('[Verification Referral Hook Error] ' . $refEx->getMessage());
            }

            $recordForNotif = ($storedVerifDoc === null && is_array($freshCompletedRow))
                ? array_merge($freshCompletedRow, ['has_slip' => 0, 'result_document_id' => null])
                : $freshCompletedRow;
            CustomerNotificationDispatcher::dispatch($this->db, [
                'user_id' => (string)$user['id'],
                'event' => 'application_completed',
                'event_key' => 'application_completed:verification:' . $recordId,
                'domain' => 'verification',
                'record_id' => $recordId,
                'reference' => $reference,
                'title' => ($service['name'] ?? 'Identity Verification') . ' Completed',
                'message' => "Your {$service['name']} request ({$reference}) is complete and ready to view" . ($hasOriginalPdf ? ' or download.' : '.'),
                'notif_type' => 'success',
                'category' => 'service',
                'action_link' => '#verification?ref=' . urlencode($reference),
                'action_label' => $hasOriginalPdf ? 'Download Slip / View Result' : 'View Result',
                'service_name' => (string)($service['name'] ?? 'Identity Verification'),
                'status_label' => 'COMPLETED',
                'document_id' => $storedVerifDoc['id'] ?? null,
                'record' => $recordForNotif,
                'email_subject' => ($service['name'] ?? 'Identity Verification') . " Completed ({$reference}) — HAMBAK TECH",
                'email_meta_rows' => [
                    'Service' => (string)($service['name'] ?? 'Identity Verification'),
                    'Slip Format' => (string)($resolvedSlipName ?: ($resolvedSlipCode ?: 'Standard')),
                    'Amount Charged' => '₦' . number_format((float)$cost, 2),
                    'Reference' => $reference,
                    'Status' => 'Completed & Verified',
                ],
                'send_in_app' => true,
                'send_message' => true,
                'send_email' => true,
                'audit_action' => 'VERIFICATION_COMPLETED_EMAIL',
            ]);

            Response::success([
                'verification_id' => $recordId,
                'recordId' => $recordId,
                'reference' => $reference,
                'status' => 'completed',
                'normalized_status' => StatusNormalizationService::STATUS_COMPLETED,
                'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_COMPLETED),
                'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                'cost' => $cost,
                'balance_after' => $debitResult['balance_after'],
                'newBalance' => $debitResult['balance_after'],
                'slip_type' => $resolvedSlipCode,
                'slip_name' => $resolvedSlipName,
                'has_original_pdf' => $hasOriginalPdf,
                'has_result_document' => $hasResultDoc,
                'result_document' => $resultMeta['result_document'] ?? null,
                'result_availability_state' => $resultMeta['result_availability_state'] ?? ($hasOriginalPdf ? 'document_available' : 'result_available'),
                'result_availability_message' => $resultMeta['result_availability_message'] ?? null,
                'result_retrieval_status' => $storedVerifDoc !== null ? 'ready' : $pdfRetrievalStatus,
                'document_status' => $resultMeta['document_status'] ?? ($storedVerifDoc !== null ? ResultDocumentService::DOC_STATUS_AVAILABLE : $pdfRetrievalStatus),
                'document_status_label' => $resultMeta['document_status_label'] ?? null,
                'document_status_message' => $resultMeta['document_status_message'] ?? null,
                'provider_supports_slip' => $resultMeta['provider_supports_slip'] ?? ResultDocumentService::providerSupportsOfficialDocument($usedProvider, $serviceKey, 'verification'),
                'document_type' => $resultMeta['document_type'] ?? 'none',
                'verified_at' => $verifiedAt,
                'result' => $customerSafeResult,
                'service' => [
                    'key' => $serviceKey,
                    'name' => $service['name'],
                    'category' => $categoryKey,
                ],
            ], 'Verification completed successfully!');
        } catch (Throwable $e) {
            $dispatchErrForLock = $e->getMessage();
            try {
                $routerService->releaseDispatchLock('verification_records', $recordId, $dispatchErrForLock);
            } catch (Throwable) {
            }

            // Reconcile persisted record state BEFORE taking any financial action.
            // Never auto-refund or overwrite a record as FAILED if the provider may have accepted/completed it.
            $existingState = null;
            try {
                $existingState = $this->db->fetchOne(
                    'SELECT status, provider_reference, refund_reference FROM verification_records WHERE id = :id LIMIT 1',
                    ['id' => $recordId]
                );
            } catch (Throwable) {
            }
            $dbStatus = strtolower(trim((string)($existingState['status'] ?? '')));
            $dbAlreadyRefunded = !empty($existingState['refund_reference']) || $dbStatus === 'refunded';
            $dbFinalized = in_array($dbStatus, ['completed', 'refunded'], true);
            $mustReconcile = ($dispatchPhase !== 'pre_dispatch') || $dbFinalized || $dbAlreadyRefunded;

            if ($mustReconcile) {
                Security::logPrivateError('VerificationPostAcceptanceThrowable', $e, [
                    'user_id' => $user['id'],
                    'service_key' => $serviceKey,
                    'provider' => $usedProvider,
                    'reference' => $reference,
                    'dispatch_phase' => $dispatchPhase,
                    'db_status' => $dbStatus,
                    'db_provider_reference' => $existingState['provider_reference'] ?? null,
                    'refund_blocked' => true,
                ]);

                if ($dbStatus === 'completed') {
                    Response::success([
                        'verification_id' => $recordId,
                        'recordId' => $recordId,
                        'reference' => $reference,
                        'status' => 'completed',
                        'needs_refresh' => true,
                        'refunded' => false,
                        'refund_pending' => false,
                        'cost' => $cost,
                        'balance_after' => $debitResult['balance_after'] ?? null,
                        'newBalance' => $debitResult['balance_after'] ?? null,
                    ], 'Verification completed and recorded. Please refresh Verification History to view your result.');
                }

                Response::error(
                    'Your verification request was received and is awaiting reconciliation. Please do not submit a duplicate request; check Verification History shortly.',
                    503,
                    [
                        'pending' => true,
                        'reconciliation_required' => true,
                        'refunded' => false,
                        'refund_pending' => false,
                        'reference' => $reference,
                        'verification_id' => $recordId,
                        'recordId' => $recordId,
                        'balance_after' => $debitResult['balance_after'] ?? null,
                    ]
                );
            }

            $refundRef = 'REFUND_' . $reference;
            $refundResult = $this->walletService->attemptConfirmedRefund(
                (string)$user['id'],
                $cost,
                'refund',
                $refundRef,
                "Automatic refund for failed verification {$reference}",
                ['reference' => $reference, 'service_key' => $serviceKey]
            );
            $refundConfirmed = !empty($refundResult['confirmed']);

            Security::logPrivateError('VerificationDispatch', $e, [
                'user_id' => $user['id'],
                'service_key' => $serviceKey,
                'provider' => $usedProvider,
                'reference' => $reference,
                'diagnostics' => $attemptErrors ?? [],
                'refund_confirmed' => $refundConfirmed,
            ]);

            $adminDiagMsg = !empty($attemptErrors) ? implode(' | ', $attemptErrors) : $e->getMessage();
            $normFailStatus = $refundConfirmed ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
            try {
                $this->db->execute(
                    'UPDATE verification_records
                     SET type = "FAILED", provider_cost = 0.00, status = "failed", normalized_status = :nstat, has_slip = 0,
                         refund_reference = :rref, last_dispatch_error = :lerr, updated_at = NOW(), result_data = :result
                     WHERE id = :id AND status NOT IN ("completed", "refunded")',
                    [
                        'nstat' => $normFailStatus,
                        'rref' => $refundConfirmed ? $refundRef : null,
                        'lerr' => substr($adminDiagMsg, 0, 1000),
                        'result' => json_encode([
                            'error' => Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE),
                            'refund_confirmed' => $refundConfirmed,
                            'refund_reference' => $refundConfirmed ? $refundRef : null,
                        ]),
                        'id' => $recordId,
                    ]
                );
            } catch (Throwable) {
                $this->db->execute(
                    'UPDATE verification_records
                     SET type = "FAILED", provider_cost = 0.00, status = "failed", has_slip = 0, result_data = :result
                     WHERE id = :id AND status NOT IN ("completed", "refunded")',
                    [
                        'result' => json_encode([
                            'error' => Security::sanitizeCustomerError($e->getMessage(), Security::ERR_PROVIDER_UNAVAILABLE),
                            'refund_confirmed' => $refundConfirmed,
                            'refund_reference' => $refundConfirmed ? $refundRef : null,
                        ]),
                        'id' => $recordId,
                    ]
                );
            }
            try {
                (new \HambakTech\Services\AdminOpsWalletService($this->db))->syncVerificationOpsStatus(
                    (string)$reference,
                    $refundConfirmed ? 'refunded' : 'failed',
                    0.0,
                    (string)$recordId
                );
            } catch (Throwable) {
            }

            FootprintService::record([
                'user_id' => $user['id'],
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => 'IDENTITY_VERIFY_FAILED',
                'service_type' => $serviceKey,
                'reference' => $reference,
                'provider' => $usedProvider,
                'status' => 'failed',
                'amount' => $cost,
                'error_message' => $adminDiagMsg,
                'metadata' => [
                    'slip_type' => $resolvedSlipCode,
                    'refund_reference' => $refundRef,
                    'refund_confirmed' => $refundConfirmed,
                ],
            ]);
            try {
                \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('verification_records', (string)$recordId);
            } catch (Throwable) {
            }

            $rawFailureMsg = trim((string)$e->getMessage());
            $rawFailureLower = strtolower($rawFailureMsg);
            $isNoRecordFailure = str_contains($rawFailureLower, 'no record')
                || str_contains($rawFailureLower, 'no matching')
                || str_contains($rawFailureLower, 'not found');
            if ($isNoRecordFailure) {
                $customerCause = str_starts_with(strtolower($serviceKey), 'demo_')
                    ? 'No matching NIMC record was found for the First Name, Surname, Date of Birth, and Gender entered. Please confirm exact NIMC spelling (enter Surname only — do not enter Middle Name) and Date of Birth.'
                    : 'No matching identity record was found for the details entered. Please verify your details and try again.';
            } else {
                $customerCause = 'The identity verification gateway is temporarily unavailable. Please try again shortly.';
            }

            $errMsg = $refundConfirmed
                ? "{$customerCause} Your wallet has been automatically refunded."
                : "{$customerCause} Your refund is being processed; please check your transaction history.";

            $failMetaRows = [
                'Service' => (string)($service['name'] ?? 'Identity Verification'),
                'Reference' => $reference,
                'Reason' => $customerCause,
                ($refundConfirmed ? 'Refund Amount' : 'Amount') => '₦' . number_format((float)$cost, 2),
            ];
            if ($refundConfirmed) {
                $failMetaRows['Refund Reference'] = $refundRef;
            }
            $failMetaRows['Status'] = $refundConfirmed ? 'Failed — Wallet Refunded' : 'Failed — Under Refund Review';

            CustomerNotificationDispatcher::dispatch($this->db, [
                'user_id' => (string)$user['id'],
                'event' => $refundConfirmed ? 'application_refunded' : 'application_failed',
                'event_key' => ($refundConfirmed ? 'application_refunded' : 'application_failed') . ':verification:' . $recordId,
                'domain' => 'verification',
                'record_id' => $recordId,
                'reference' => $reference,
                'title' => $refundConfirmed ? 'Verification Failed & Refunded' : 'Verification Failed — Under Review',
                'message' => $refundConfirmed
                    ? "Your {$service['name']} request ({$reference}) could not be completed ({$customerCause}) and ₦" . number_format((float)$cost, 2) . ' has been refunded to your wallet.'
                    : "Your {$service['name']} request ({$reference}) could not be completed ({$customerCause}) and is under review for refund.",
                'notif_type' => $refundConfirmed ? 'warning' : 'alert',
                'category' => 'service',
                'action_link' => '#verification?ref=' . urlencode($reference),
                'action_label' => 'View Verification',
                'service_name' => (string)($service['name'] ?? 'Identity Verification'),
                'status_label' => $refundConfirmed ? 'REFUNDED' : 'FAILED',
                'email_subject' => ($refundConfirmed ? 'Verification Failed & Refunded' : 'Verification Failed') . " ({$reference}) — HAMBAK TECH",
                'email_meta_rows' => $failMetaRows,
                'send_in_app' => true,
                'send_message' => true,
                'send_email' => true,
                'audit_action' => $refundConfirmed ? 'VERIFICATION_REFUND_EMAIL' : 'VERIFICATION_FAILED_EMAIL',
            ]);

            Response::error(
                $errMsg,
                $isNoRecordFailure ? 404 : 502,
                [
                    'refunded' => $refundConfirmed,
                    'refund_pending' => !$refundConfirmed,
                    'refund_reference' => $refundConfirmed ? $refundRef : null,
                    'failure_reason' => $customerCause,
                    'no_record_found' => $isNoRecordFailure,
                    'reference' => $reference,
                    'balance_after' => $refundResult['balance_after'] ?? null,
                ]
            );
        }
    }

    public function history(Request $request): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $limit = min(100, max(1, (int)$request->query('limit', 50)));
        $category = trim((string)$request->query('category', ''));
        $search = trim((string)$request->query('search', ''));
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        $selectCols = $isAdmin
            ? 'id, user_id, type, service_key, search_value, provider, provider_reference, cost, provider_cost, internal_fulfilment_cost, fulfilment_mode, sla_due_at, result_document_id, result_source, provider_tracking_id, result_payload, result_retrieval_status, result_retrieval_error, result_retrieved_at, awaiting_admin_review, provider_status, provider_response, normalized_status, supporting_documents, requested_corrections, clarification_deadline, additional_info_history, document_review_checklist, assigned_to, assigned_by, assigned_staff_name, assigned_at, assignment_accepted_at, claimed_by, claimed_at, result_verification_status, result_verified_by, result_verified_at, result_verification_notes, completion_approved_by, completion_approved_at, cancelled_at, cancelled_by, cancellation_reason, admin_notes, status, reference, slip_type, has_slip, result_data as result, created_at, completed_at, updated_at'
            : 'id, user_id, type, service_key, search_value, provider, cost, fulfilment_mode, sla_due_at, result_document_id, result_source, provider_tracking_id, result_payload, result_retrieval_status, result_retrieved_at, result_verification_status, normalized_status, supporting_documents, requested_corrections, clarification_deadline, additional_info_history, document_review_checklist, cancelled_at, cancellation_reason, status, reference, slip_type, has_slip, result_data as result, created_at, completed_at, updated_at';

        $whereSql = 'WHERE user_id = :uid ';
        $params = ['uid' => $user['id']];

        if (!empty($category) && $category !== 'all') {
            $whereSql .= 'AND (LOWER(type) = :cat OR LOWER(service_key) LIKE :catlike) ';
            $params['cat'] = strtolower($category);
            $params['catlike'] = '%' . strtolower($category) . '%';
        }
        if (!empty($search)) {
            $whereSql .= 'AND (search_value LIKE :q1 OR reference LIKE :q2 OR service_key LIKE :q3) ';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
        }

        // Two-step deferred fetch avoids MySQL sort_buffer_size exhaustion (SQLSTATE HY001 1038) on large JSON result_data
        $idRows = $this->db->fetchAll(
            "SELECT id FROM verification_records {$whereSql} ORDER BY created_at DESC LIMIT " . (int)$limit,
            $params
        );

        $rows = [];
        if (!empty($idRows)) {
            $ids = array_values(array_filter(array_column($idRows, 'id')));
            if (!empty($ids)) {
                $placeholders = [];
                $idParams = [];
                foreach ($ids as $idx => $vid) {
                    $ph = ':vid_' . $idx;
                    $placeholders[] = $ph;
                    $idParams['vid_' . $idx] = $vid;
                }
                $rows = $this->db->fetchAll(
                    "SELECT {$selectCols} FROM verification_records WHERE id IN (" . implode(', ', $placeholders) . ')',
                    $idParams
                );
                $orderMap = array_flip($ids);
                usort($rows, static function ($a, $b) use ($orderMap) {
                    return ($orderMap[$a['id']] ?? PHP_INT_MAX) <=> ($orderMap[$b['id']] ?? PHP_INT_MAX);
                });
            }
        }

        foreach ($rows as &$r) {
            $r = $this->enrichAndSanitizeVerificationRecord($r, $isAdmin, false, true);
        }
        unset($r);

        Response::success([
            'count' => count($rows),
            'history' => $rows,
            'verifications' => $rows,
        ]);
    }

    private function resolveResultAvailabilityState(string $status, bool $hasOriginalPdf, bool $hasResultPayload): string
    {
        $st = strtolower(trim($status));
        if ($hasOriginalPdf) {
            return 'document_available';
        }
        if (in_array($st, ['failed', 'rejected', 'refunded', 'cancelled'], true)) {
            return 'failed_or_rejected';
        }
        if (in_array($st, ['pending', 'under_review', 'assigned', 'processing', 'query_required'], true)) {
            return 'processing';
        }
        if ($st === 'completed') {
            return $hasResultPayload ? 'result_available' : 'document_unavailable';
        }
        return 'none';
    }

    /**
     * GET /api/verification/slip-templates
     */
    public function slipTemplates(Request $request): void
    {
        self::ensureSlipSchemaAndDefaults($this->db);

        $category = strtoupper(trim((string)$request->query('category', '')));
        $templates = [];
        try {
            $sql = 'SELECT * FROM slip_templates WHERE is_active = 1 ';
            $params = [];
            if (!empty($category) && $category !== 'ALL') {
                $sql .= 'AND UPPER(category) = :cat ';
                $params['cat'] = $category;
            }
            $sql .= 'ORDER BY display_order ASC, name ASC';
            $rows = $this->db->fetchAll($sql, $params);
            foreach ($rows as $t) {
                $templates[] = self::formatSlipRow($t);
            }
        } catch (Throwable) {
        }

        Response::success([
            'count' => count($templates),
            'templates' => $templates,
        ]);
    }

    /**
     * GET /api/verification/banks/modification
     */
    public function modificationBanks(Request $request): void
    {
        SchemaSync::syncModificationCatalog($this->db);

        $rows = $this->db->fetchAll(
            'SELECT enrollment_type, label, selling_price FROM modification_bvn_types WHERE is_active = 1 ORDER BY label ASC'
        );

        if (empty($rows)) {
            $adapter = new TwoSureVerifyAdapter();
            if ($adapter->hasCredentials()) {
                $res = $adapter->getBvnModificationBanks();
                $list = $res['data'] ?? $res['banks'] ?? $res['enrollment_types'] ?? [];
                if (!empty($res['success']) && is_array($list)) {
                    $banks = [];
                    foreach ($list as $entry) {
                        if (!is_array($entry)) {
                            continue;
                        }
                        $typeCode = trim((string)($entry['enrollment_type'] ?? $entry['bank_code'] ?? $entry['code'] ?? $entry['name'] ?? $entry['bank_name'] ?? ''));
                        $label = trim((string)($entry['label'] ?? $entry['name'] ?? $entry['bank_name'] ?? $typeCode));
                        if ($typeCode === '') {
                            continue;
                        }
                        $rawP = $entry['price'] ?? $entry['cost'] ?? null;
                        $wholesale = is_numeric($rawP) ? (float)$rawP : 0.0;
                        $selling = $wholesale > 0 ? max($wholesale, round($wholesale + max(2500.0, $wholesale * 0.25), -2)) : 17500.0;
                        $banks[] = [
                            'enrollment_type' => $typeCode,
                            'bank_name' => $label,
                            'price' => $selling,
                        ];
                    }
                    if (!empty($banks)) {
                        Response::success(['data' => $banks]);
                    }
                }
            }
        }

        $banks = array_map(static function ($r) {
            return [
                'enrollment_type' => (string)$r['enrollment_type'],
                'bank_name' => (string)$r['label'],
                'price' => (float)$r['selling_price'],
            ];
        }, $rows);

        Response::success(['data' => $banks]);
    }

    /**
     * GET /api/verification/banks/enrollment
     * Returns honest unsupported status — no unverified BVN enrolment banks may be fabricated.
     */
    public function enrollmentBanks(Request $request): void
    {
        Response::success([
            'data' => [],
            'supported' => false,
            'status' => 'not_yet_supported',
            'message' => 'BVN Enrolment bank endpoints are not yet supported on the active provider.',
        ]);
    }

    /**
     * GET /api/verification/status/:ref
     */
    public function checkStatus(Request $request, array $params): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $ref = trim((string)($params['ref'] ?? ''));
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        $record = $this->db->fetchOne(
            'SELECT * FROM verification_records WHERE reference = :ref OR id = :id LIMIT 1',
            ['ref' => $ref, 'id' => $ref]
        );
        if (!$record) {
            Response::notFound('Verification record not found.');
        }
        $isOwner = (string)$record['user_id'] === (string)$user['id'];
        if (!$isOwner) {
            if (!$isAdmin || !Auth::canAccessManualRecord($user, $record)) {
                Response::forbidden('Unauthorized access to verification record.');
            }
        }

        $record = $this->enrichAndSanitizeVerificationRecord($record, $isAdmin, true, false);

        Response::success([
            'status' => $record['status'],
            'record_status' => $record['status'],
            'fulfilment_mode' => $record['fulfilment_mode'],
            'sla_due_at' => $record['sla_due_at'] ?? null,
            'has_original_pdf' => $record['has_original_pdf'],
            'has_result_document' => $record['has_result_document'],
            'result_document' => $record['result_document'] ?? null,
            'result_availability_state' => $record['result_availability_state'],
            'record' => $record,
        ]);
    }

    /**
     * POST /api/verification/:id/poll
     * Polls asynchronous verification status (e.g. bvn_retrieval via 2SureVerify /api/v1/bvn_retrieval_status.php).
     * Never executes external calls for internal_manual orders.
     */
    public function pollStatus(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $isStaff = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        $record = $this->db->fetchOne(
            'SELECT * FROM verification_records WHERE id = :id OR reference = :ref LIMIT 1',
            ['id' => $id, 'ref' => $id]
        );
        if (!$record) {
            Response::notFound('Verification record not found.');
        }
        $isOwner = (string)$record['user_id'] === (string)$user['id'];
        if (!$isOwner && (!$isStaff || !Auth::canAccessManualRecord($user, $record))) {
            Response::forbidden('Unauthorized access to verification record.');
        }

        $this->executeVerificationPoll($record, $isStaff);
    }

    /**
     * POST /api/admin/verification/:id/poll
     */
    public function adminPollStatus(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $record = $this->db->fetchOne(
            'SELECT * FROM verification_records WHERE id = :id OR reference = :ref LIMIT 1',
            ['id' => $id, 'ref' => $id]
        );
        if (!$record) {
            Response::notFound('Verification record not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $record)) {
            Response::forbidden('You are not authorized to access this verification record.');
        }
        $this->executeVerificationPoll($record, true, $admin);
    }

    private function executeVerificationPoll(array $record, bool $isAdmin, ?array $actor = null): void
    {
        if (FulfilmentRouterService::isInternalManualOrder($record)) {
            Response::error('Manual processing orders cannot be polled against external providers.', 422);
        }

        $currentStatus = strtolower(trim((string)($record['status'] ?? 'pending')));
        if (in_array($currentStatus, ['completed', 'failed', 'rejected', 'refunded', 'cancelled'], true)) {
            $record = $this->enrichAndSanitizeVerificationRecord($record, $isAdmin, false, false);
            Response::success([
                'status' => $record['status'],
                'pending' => false,
                'has_original_pdf' => !empty($record['has_original_pdf']),
                'has_result_document' => !empty($record['has_result_document']),
                'result_document' => $record['result_document'] ?? null,
                'result_availability_state' => $record['result_availability_state'] ?? null,
                'record' => $record,
                'result' => $record['result'] ?? null,
            ], 'Verification status is already finalized.');
            return;
        }

        $recProvider = strtolower(trim((string)($record['provider'] ?? '2sureverify')));
        $adapter = match ($recProvider) {
            'veripine' => new VeripineAdapter(),
            'thegreendome' => new TheGreenDomeAdapter(),
            default => new TwoSureVerifyAdapter(),
        };
        if (!$adapter->hasCredentials()) {
            Response::error(Security::ERR_PROVIDER_AUTH, 503);
        }

        $routerService = new FulfilmentRouterService($this->db);
        if (!$routerService->acquireDispatchLock('verification_records', (string)$record['id'])) {
            Response::error('Status check is already in progress. Please wait a moment and try again.', 409);
        }

        $lastErr = null;
        try {
            $provRef = trim((string)($record['provider_reference'] ?? '')) ?: (string)$record['reference'];
            $provTxId = trim((string)($record['provider_transaction_id'] ?? ''));
            if ($adapter instanceof TheGreenDomeAdapter) {
                $res = $adapter->checkStatus(
                    $provRef,
                    (string)($record['service_key'] ?? ''),
                    $provTxId !== '' ? $provTxId : null,
                    ['search_value' => (string)($record['search_value'] ?? '')]
                );
            } else {
                $res = $adapter->checkStatus($provRef, (string)($record['service_key'] ?? ''), $provTxId !== '' ? $provTxId : null);
            }

            $nested = is_array($res['data'] ?? null) ? $res['data'] : [];
            $statusLower = strtolower(trim((string)($res['status'] ?? $nested['status'] ?? '')));
            [$isBvn, $isNin] = $this->detectRecordDomain((string)($record['service_key'] ?? ''), (string)($record['type'] ?? ''));

            $isStillPending = empty($res['success']) && in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true)
                || (!empty($res['pending']))
                || (!empty($nested['pending']))
                || in_array($statusLower, ['pending', 'processing', 'queued', 'submitted', 'in_progress'], true);

            if ($isStillPending) {
                $pStat = $statusLower !== '' ? $statusLower : 'pending';
                $normPending = StatusNormalizationService::normalizeFromProvider($pStat, ['pending' => true]);
                $sanitizedPollResp = ProviderResponseSanitizer::appendEventHistory(
                    is_string($record['provider_response'] ?? null) ? $record['provider_response'] : null,
                    'status_poll',
                    $res['raw'] ?? $res,
                    $pStat
                );
                try {
                    $this->db->execute(
                        'UPDATE verification_records SET provider_status = :pstat, normalized_status = :nstat, provider_response = :pres, updated_at = NOW() WHERE id = :id',
                        ['pstat' => $pStat, 'nstat' => $normPending, 'pres' => $sanitizedPollResp, 'id' => $record['id']]
                    );
                } catch (Throwable) {
                    $this->db->execute(
                        'UPDATE verification_records SET provider_status = :pstat, updated_at = NOW() WHERE id = :id',
                        ['pstat' => $pStat, 'id' => $record['id']]
                    );
                }
                $routerService->releaseDispatchLock('verification_records', (string)$record['id'], null);
                Response::success([
                    'status' => 'pending',
                    'normalized_status' => $normPending,
                    'status_label' => StatusNormalizationService::getLabel($normPending),
                    'pending' => true,
                    'provider_status' => $isAdmin ? $pStat : 'processing',
                    'record_id' => $record['id'],
                    'reference' => $record['reference'],
                ], 'Request is still being processed by the upstream registry. Please check again shortly.');
                return;
            }

            // Never auto-fail or auto-refund on a lookup miss (HTTP 404 / not_found) when the upstream provider
            // has NOT confirmed a refund — e.g. when a mid-stream HTTP 200 timeout prevented capturing the
            // provider-assigned reference (2SureVerify generates server-side refs and ignores client refs).
            $isLookupNotFound = (!empty($res['lookup_not_found']) || $statusLower === 'not_found')
                && empty($res['provider_refunded']);
            if ($isLookupNotFound) {
                $sanitizedNfResp = ProviderResponseSanitizer::appendEventHistory(
                    is_string($record['provider_response'] ?? null) ? $record['provider_response'] : null,
                    'status_poll_not_found',
                    $res['raw'] ?? $res,
                    'unreconciled_not_found'
                );
                try {
                    $this->db->execute(
                        'UPDATE verification_records SET provider_status = "unreconciled_not_found", provider_response = :pres, updated_at = NOW() WHERE id = :id',
                        ['pres' => $sanitizedNfResp, 'id' => $record['id']]
                    );
                } catch (Throwable) {
                    $this->db->execute(
                        'UPDATE verification_records SET provider_status = "unreconciled_not_found", updated_at = NOW() WHERE id = :id',
                        ['id' => $record['id']]
                    );
                }
                $routerService->releaseDispatchLock('verification_records', (string)$record['id'], 'Status lookup could not match reference; held for reconciliation.');
                Response::success([
                    'status' => 'pending',
                    'normalized_status' => StatusNormalizationService::STATUS_PENDING,
                    'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_PENDING),
                    'pending' => true,
                    'needs_reconciliation' => true,
                    'provider_status' => $isAdmin ? 'unreconciled_not_found' : 'processing',
                    'record_id' => $record['id'],
                    'reference' => $record['reference'],
                ], 'We could not confirm this transaction automatically yet. No duplicate charge was made — please wait for reconciliation or contact support before retrying.');
                return;
            }

            $isConfirmedFail = in_array($statusLower, ['failed', 'rejected', 'no_record', 'cancelled'], true)
                || !empty($res['provider_refunded']);

            if (!empty($res['success'])) {
                $normalized = $this->extractNormalizedIdentity($res, $isBvn, $isNin);
                if ($this->hasSubstantiveIdentityData($normalized, $isBvn)) {
                    $storedAsyncDoc = null;
                    $asyncPdfStatus = 'unavailable';
                    $asyncPdfError = null;
                    try {
                        $hdrs = method_exists($adapter, 'getAuthHeaders') ? $adapter->getAuthHeaders() : [];
                        $syncInput = array_merge($normalized, $res);
                        $asyncSync = ResultDocumentService::syncVerificationPdfFromProvider(
                            $this->db,
                            [
                                'id' => (string)$record['id'],
                                'user_id' => (string)$record['user_id'],
                                'reference' => (string)$record['reference'],
                                'provider' => (string)($record['provider'] ?? ''),
                                'service_key' => (string)($record['service_key'] ?? ''),
                                'provider_reference' => $provRef,
                                'result_document_id' => $record['result_document_id'] ?? null,
                            ],
                            $syncInput,
                            $hdrs,
                            true
                        );
                        $storedAsyncDoc = $asyncSync['document'] ?? null;
                        $asyncPdfStatus = (string)($asyncSync['retrieval_status'] ?? 'unavailable');
                        $asyncPdfError = $asyncSync['retrieval_error'] ?? null;
                    } catch (Throwable $asyncPdfEx) {
                        $asyncPdfStatus = 'failed';
                        $asyncPdfError = $asyncPdfEx->getMessage();
                        Security::logPrivateError('VerificationAsyncPdfPersist', $asyncPdfEx, [
                            'record_id' => $record['id'],
                            'reference' => $record['reference'],
                        ]);
                    }

                    $toStore = $normalized;
                    if ($storedAsyncDoc !== null) {
                        unset($toStore['pdf_base64'], $toStore['pdf_url']);
                    }
                    $encoded = json_encode($toStore, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}';
                    $hasAsyncSlip = ($storedAsyncDoc !== null || !empty($normalized['pdf_base64']) || !empty($normalized['pdf_url'])) ? 1 : 0;
                    $pollCostInfo = ProviderCostExtractor::extract(
                        (string)($record['provider'] ?? '2sureverify'),
                        $res,
                        (float)($record['provider_cost'] ?? 0),
                        (float)($record['cost'] ?? 0)
                    );
                    $pCost = !empty($pollCostInfo['actual_cost_available'])
                        ? (float)$pollCostInfo['external_provider_cost']
                        : (float)($record['provider_cost'] ?? 0);
                    $pollDoneStat = $statusLower !== '' ? $statusLower : 'completed';
                    $sanitizedDoneResp = ProviderResponseSanitizer::appendEventHistory(
                        is_string($record['provider_response'] ?? null) ? $record['provider_response'] : null,
                        'status_poll',
                        $res['raw'] ?? $res,
                        $pollDoneStat
                    );

                    $pollProvRef = trim((string)($res['reference'] ?? $nested['reference'] ?? $provRef));
                    $pollProvTx = trim((string)($res['provider_transaction_id'] ?? $res['transaction_id'] ?? $nested['transaction_id'] ?? $provTxId));
                    try {
                        $this->db->execute(
                            'UPDATE verification_records
                             SET status = "completed", normalized_status = "completed", has_slip = :hslip, provider_cost = :pc,
                                 provider_reference = COALESCE(NULLIF(:pref, ""), provider_reference),
                                 provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id),
                                 result_document_id = COALESCE(:rdid, result_document_id),
                                 result_source = CASE WHEN :rdid2 IS NOT NULL THEN :rsrc ELSE result_source END,
                                 result_retrieval_status = :rstat,
                                 result_retrieval_error = :rerr,
                                 result_retrieved_at = CASE WHEN :rdid3 IS NOT NULL THEN NOW() ELSE result_retrieved_at END,
                                 provider_status = :pstat, provider_response = :pres, result_data = :rd,
                                 completed_at = NOW(), updated_at = NOW()
                             WHERE id = :id',
                            [
                                'hslip' => $hasAsyncSlip,
                                'pc' => $pCost,
                                'pref' => $pollProvRef,
                                'ptx' => $pollProvTx,
                                'rdid' => $storedAsyncDoc['id'] ?? null,
                                'rdid2' => $storedAsyncDoc['id'] ?? null,
                                'rsrc' => $storedAsyncDoc['document_source'] ?? null,
                                'rstat' => $storedAsyncDoc !== null ? 'ready' : $asyncPdfStatus,
                                'rerr' => $storedAsyncDoc !== null ? null : ($asyncPdfError ? substr((string)$asyncPdfError, 0, 500) : null),
                                'rdid3' => $storedAsyncDoc['id'] ?? null,
                                'pstat' => $pollDoneStat,
                                'pres' => $sanitizedDoneResp,
                                'rd' => $encoded,
                                'id' => $record['id'],
                            ]
                        );
                        if ($storedAsyncDoc !== null && !empty($storedAsyncDoc['id'])) {
                            ResultDocumentService::setDocumentReleaseState($this->db, (string)$storedAsyncDoc['id'], 'released');
                        }
                    } catch (Throwable $pollUpdEx) {
                        Security::logPrivateError('VerificationPollUpdateFallback', $pollUpdEx, ['record_id' => $record['id']]);
                        $this->db->execute(
                            'UPDATE verification_records
                             SET status = "completed", has_slip = :hslip, provider_cost = :pc,
                                 provider_status = "completed", result_data = :rd,
                                 completed_at = NOW(), updated_at = NOW()
                             WHERE id = :id',
                            ['hslip' => $hasAsyncSlip, 'pc' => $pCost, 'rd' => $encoded, 'id' => $record['id']]
                        );
                    }
                    $routerService->releaseDispatchLock('verification_records', (string)$record['id'], null);
                    try {
                        (new \HambakTech\Services\AdminOpsWalletService($this->db))->syncVerificationOpsStatus(
                            (string)($record['reference'] ?? ''),
                            'completed',
                            $pCost > 0 ? (float)$pCost : null,
                            (string)$record['id']
                        );
                    } catch (Throwable) {
                    }
                    try {
                        \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('verification_records', (string)$record['id']);
                    } catch (Throwable) {
                    }

                    try {
                        (new ReferralEngineService($this->db))->recordQualifyingTransaction([
                            'user_id' => (string)$record['user_id'],
                            'service_category' => $isBvn ? 'bvn_verification' : 'nin_verification',
                            'service_key' => (string)$record['service_key'],
                            'source_reference' => (string)$record['reference'],
                            'gross_amount' => (float)$record['cost'],
                            'wholesale_cost' => $pCost,
                            'gateway_fee' => 0.0,
                        ]);
                    } catch (Throwable) {
                    }

                    $freshVerRec = $this->db->fetchOne('SELECT * FROM verification_records WHERE id = :id LIMIT 1', ['id' => $record['id']]);
                    $pollRecForNotif = ($storedAsyncDoc === null && is_array($freshVerRec))
                        ? array_merge($freshVerRec, ['has_slip' => 0, 'result_document_id' => null])
                        : ($freshVerRec ?: null);
                    CustomerNotificationDispatcher::dispatch($this->db, [
                        'user_id' => (string)$record['user_id'],
                        'event' => 'application_completed',
                        'event_key' => 'application_completed:verification:' . (string)$record['id'],
                        'domain' => 'verification',
                        'record_id' => (string)$record['id'],
                        'reference' => (string)$record['reference'],
                        'title' => 'Verification Completed',
                        'message' => "Your verification request ({$record['reference']}) is completed and ready to view.",
                        'notif_type' => 'success',
                        'category' => 'service',
                        'action_link' => '#verification?ref=' . urlencode((string)$record['reference']),
                        'action_label' => 'View Result',
                        'service_name' => (string)($record['type'] ?? 'Identity Verification'),
                        'status_label' => 'COMPLETED',
                        'document_id' => $storedAsyncDoc['id'] ?? null,
                        'record' => $pollRecForNotif,
                        'email_subject' => ($record['type'] ?? 'Verification') . " Completed ({$record['reference']}) — HAMBAK TECH",
                        'email_meta_rows' => [
                            'Service' => (string)($record['type'] ?? 'Identity Verification'),
                            'Amount Charged' => '₦' . number_format((float)($record['cost'] ?? 0), 2),
                            'Reference' => (string)$record['reference'],
                            'Status' => 'Completed & Verified',
                        ],
                        'send_in_app' => true,
                        'send_message' => true,
                        'send_email' => true,
                        'audit_action' => 'VERIFICATION_ASYNC_COMPLETED_EMAIL',
                    ]);

                    $asyncMeta = ResultDocumentService::formatResultMetadata(
                        $this->db,
                        $freshVerRec ?: array_merge($record, ['status' => 'completed', 'result_document_id' => $storedAsyncDoc['id'] ?? null]),
                        'verification',
                        $isAdmin
                    );
                    $hasResultDoc = !empty($asyncMeta['has_result_document']) || ($storedAsyncDoc !== null);
                    $hasOriginalPdf = $hasResultDoc || !empty($normalized['pdf_base64']) || !empty($normalized['pdf_url']);
                    $out = $this->sanitizeResultForCustomer($normalized, (string)$record['service_key'], (string)$record['type']);
                    if ($hasOriginalPdf) {
                        $out['pdf_url'] = '/api/verification/record/' . $record['id'] . '/pdf?download=1';
                    }
                    Response::success([
                        'status' => 'completed',
                        'normalized_status' => StatusNormalizationService::STATUS_COMPLETED,
                        'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_COMPLETED),
                        'pending' => false,
                        'verification_id' => $record['id'],
                        'record_id' => $record['id'],
                        'reference' => $record['reference'],
                        'slip_type' => $record['slip_type'] ?? null,
                        'fulfilment_mode' => $record['fulfilment_mode'] ?? 'provider_async',
                        'result' => $out,
                        'has_original_pdf' => $hasOriginalPdf,
                        'has_result_document' => $hasResultDoc,
                        'result_document' => $asyncMeta['result_document'] ?? null,
                        'result_availability_state' => $asyncMeta['result_availability_state'] ?? ($hasOriginalPdf ? 'document_available' : 'result_available'),
                        'result_availability_message' => $asyncMeta['result_availability_message'] ?? null,
                        'result_retrieval_status' => $storedAsyncDoc !== null ? 'ready' : $asyncPdfStatus,
                        'document_status' => $asyncMeta['document_status'] ?? ($storedAsyncDoc !== null ? ResultDocumentService::DOC_STATUS_AVAILABLE : $asyncPdfStatus),
                        'document_status_label' => $asyncMeta['document_status_label'] ?? null,
                        'document_status_message' => $asyncMeta['document_status_message'] ?? null,
                        'provider_supports_slip' => $asyncMeta['provider_supports_slip'] ?? ResultDocumentService::providerSupportsOfficialDocument((string)($record['provider'] ?? ''), (string)($record['service_key'] ?? ''), 'verification'),
                        'document_type' => $asyncMeta['document_type'] ?? 'none',
                    ], 'Verification completed successfully!');
                    return;
                }
            }

            if ($isConfirmedFail) {
                $refundRef = 'REFUND_' . $record['reference'];
                $rawMsg = trim((string)($res['message'] ?? 'Async verification failed upstream.'));
                $sanitizedFailResp = ProviderResponseSanitizer::appendEventHistory(
                    is_string($record['provider_response'] ?? null) ? $record['provider_response'] : null,
                    'status_poll',
                    $res['raw'] ?? $res,
                    $statusLower !== '' ? $statusLower : 'failed'
                );
                $refundOutcome = $this->db->withTransaction(function (Database $db) use ($record, $refundRef, $rawMsg, $statusLower, $sanitizedFailResp) {
                    $lockedRec = $db->fetchOne('SELECT id, user_id, reference, cost, status, refund_reference, service_key FROM verification_records WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $record['id']]);
                    if (!$lockedRec || !empty($lockedRec['refund_reference']) || ($lockedRec['status'] ?? '') !== 'pending') {
                        return [
                            'already_handled' => true,
                            'refund_confirmed' => !empty($lockedRec['refund_reference']),
                            'refund_reference' => $lockedRec['refund_reference'] ?? null,
                        ];
                    }

                    $refundResult = $this->walletService->attemptConfirmedRefund(
                        (string)$lockedRec['user_id'],
                        (float)$lockedRec['cost'],
                        'refund',
                        $refundRef,
                        "Automatic refund for failed async verification {$lockedRec['reference']}",
                        ['reference' => $lockedRec['reference'], 'record_id' => $lockedRec['id'], 'service_key' => $lockedRec['service_key']]
                    );
                    $refundConfirmed = !empty($refundResult['confirmed']);
                    $finalRefundRef = $refundConfirmed ? (string)($refundResult['refund_reference'] ?? $refundRef) : null;
                    $normFail = $refundConfirmed ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;

                    try {
                        $db->execute(
                            'UPDATE verification_records
                             SET status = "failed", normalized_status = :nstat, has_slip = 0, provider_cost = 0.00,
                                 provider_status = :pstat, provider_response = :pres, refund_reference = :rref,
                                 last_dispatch_error = :lerr, updated_at = NOW(), result_data = :rd
                             WHERE id = :id',
                            [
                                'nstat' => $normFail,
                                'pstat' => $statusLower !== '' ? $statusLower : 'failed',
                                'pres' => $sanitizedFailResp,
                                'rref' => $finalRefundRef,
                                'lerr' => substr($rawMsg, 0, 1000),
                                'rd' => json_encode([
                                    'error' => Security::sanitizeCustomerError($rawMsg, Security::ERR_PROVIDER_UNAVAILABLE),
                                    'refund_confirmed' => $refundConfirmed,
                                    'refund_reference' => $finalRefundRef,
                                ]),
                                'id' => $lockedRec['id'],
                            ]
                        );
                    } catch (Throwable) {
                        $db->execute(
                            'UPDATE verification_records
                             SET status = "failed", has_slip = 0, provider_cost = 0.00,
                                 provider_status = :pstat, refund_reference = :rref,
                                 last_dispatch_error = :lerr, updated_at = NOW(), result_data = :rd
                             WHERE id = :id',
                            [
                                'pstat' => $statusLower !== '' ? $statusLower : 'failed',
                                'rref' => $finalRefundRef,
                                'lerr' => substr($rawMsg, 0, 1000),
                                'rd' => json_encode([
                                    'error' => Security::sanitizeCustomerError($rawMsg, Security::ERR_PROVIDER_UNAVAILABLE),
                                    'refund_confirmed' => $refundConfirmed,
                                    'refund_reference' => $finalRefundRef,
                                ]),
                                'id' => $lockedRec['id'],
                            ]
                        );
                    }

                    return [
                        'already_handled' => false,
                        'refund_confirmed' => $refundConfirmed,
                        'refund_reference' => $finalRefundRef,
                    ];
                });
                $refundConfirmed = !empty($refundOutcome['refund_confirmed']);
                $refundRef = (string)($refundOutcome['refund_reference'] ?? $refundRef);
                $routerService->releaseDispatchLock('verification_records', (string)$record['id'], $rawMsg);
                $pollFailRows = [
                    'Service' => (string)($record['type'] ?? 'Identity Verification'),
                    'Reference' => (string)$record['reference'],
                    ($refundConfirmed ? 'Refund Amount' : 'Amount') => '₦' . number_format((float)($record['cost'] ?? 0), 2),
                ];
                if ($refundConfirmed) {
                    $pollFailRows['Refund Reference'] = $refundRef;
                }
                $pollFailRows['Status'] = $refundConfirmed ? 'Failed — Wallet Refunded' : 'Failed — Refund Pending';

                CustomerNotificationDispatcher::dispatch($this->db, [
                    'user_id' => (string)$record['user_id'],
                    'event' => $refundConfirmed ? 'application_refunded' : 'application_failed',
                    'event_key' => ($refundConfirmed ? 'application_refunded' : 'application_failed') . ':verification:' . (string)$record['id'],
                    'domain' => 'verification',
                    'record_id' => (string)$record['id'],
                    'reference' => (string)$record['reference'],
                    'title' => $refundConfirmed ? 'Verification Failed & Refunded' : 'Verification Failed',
                    'message' => $refundConfirmed
                        ? "Your verification request ({$record['reference']}) could not be completed and your wallet has been refunded."
                        : "Your verification request ({$record['reference']}) could not be completed. Your refund is being processed.",
                    'notif_type' => $refundConfirmed ? 'warning' : 'alert',
                    'category' => 'service',
                    'action_link' => '#verification?ref=' . urlencode((string)$record['reference']),
                    'action_label' => 'View Verification',
                    'service_name' => (string)($record['type'] ?? 'Identity Verification'),
                    'status_label' => $refundConfirmed ? 'REFUNDED' : 'FAILED',
                    'email_subject' => ($refundConfirmed ? 'Verification Failed & Refunded' : 'Verification Failed') . " ({$record['reference']}) — HAMBAK TECH",
                    'email_meta_rows' => $pollFailRows,
                    'send_in_app' => true,
                    'send_message' => true,
                    'send_email' => true,
                    'audit_action' => $refundConfirmed ? 'VERIFICATION_ASYNC_REFUND_EMAIL' : 'VERIFICATION_ASYNC_FAILED_EMAIL',
                ]);
                $normFailOut = $refundConfirmed ? StatusNormalizationService::STATUS_REFUNDED : StatusNormalizationService::STATUS_FAILED;
                Response::success([
                    'status' => 'failed',
                    'normalized_status' => $normFailOut,
                    'status_label' => StatusNormalizationService::getLabel($normFailOut),
                    'pending' => false,
                    'refunded' => $refundConfirmed,
                    'refund_reference' => $refundConfirmed ? $refundRef : null,
                    'message' => $refundConfirmed ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING,
                ], $refundConfirmed ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING);
                return;
            }

            // Ambiguous / transient provider response — keep pending and never auto-fail or double-charge
            $isPollUnsupported = !empty($res['poll_unsupported']);
            $routerService->releaseDispatchLock('verification_records', (string)$record['id'], (string)($res['message'] ?? ''));
            Response::success([
                'status' => 'pending',
                'normalized_status' => StatusNormalizationService::STATUS_PENDING,
                'status_label' => StatusNormalizationService::getLabel(StatusNormalizationService::STATUS_PENDING),
                'pending' => true,
                'poll_unsupported' => $isPollUnsupported,
                'needs_reconciliation' => $isPollUnsupported,
                'record_id' => $record['id'],
                'reference' => $record['reference'],
            ], $isPollUnsupported
                ? 'This request requires administrator review because the provider does not offer automated status lookup for this service.'
                : 'Status check complete; request remains pending.');
        } catch (Throwable $e) {
            $lastErr = $e->getMessage();
            $routerService->releaseDispatchLock('verification_records', (string)$record['id'], $lastErr);
            Response::error(Security::ERR_PROVIDER_UNAVAILABLE, 502);
        }
    }

    /**
     * GET /api/verification/recover?idempotency_key=...&reference=...
     */
    public function recover(Request $request): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $ikey = trim((string)$request->query('idempotency_key', ''));
        $ref = trim((string)$request->query('reference', ''));

        if ($ikey === '' && $ref === '') {
            Response::error('Please provide an idempotency_key or reference to check recovery.', 422);
        }

        $record = null;
        if ($ikey !== '') {
            $meta = $this->db->fetchOne(
                'SELECT id FROM verification_records WHERE user_id = :uid AND idempotency_key = :ikey ORDER BY created_at DESC LIMIT 1',
                ['uid' => $user['id'], 'ikey' => substr($ikey, 0, 120)]
            );
            if ($meta) {
                $record = $this->db->fetchOne('SELECT * FROM verification_records WHERE id = :id LIMIT 1', ['id' => $meta['id']]);
            }
        }
        if (!$record && $ref !== '') {
            $meta = $isAdmin
                ? $this->db->fetchOne(
                    'SELECT id FROM verification_records WHERE reference = :ref OR id = :id LIMIT 1',
                    ['ref' => $ref, 'id' => $ref]
                )
                : $this->db->fetchOne(
                    'SELECT id FROM verification_records WHERE user_id = :uid AND (reference = :ref OR id = :id) LIMIT 1',
                    ['uid' => $user['id'], 'ref' => $ref, 'id' => $ref]
                );
            if ($meta) {
                $record = $this->db->fetchOne('SELECT * FROM verification_records WHERE id = :id LIMIT 1', ['id' => $meta['id']]);
            }
        }

        if ($record && (string)$record['user_id'] !== (string)$user['id']) {
            if (!$isAdmin || !Auth::canAccessManualRecord($user, $record)) {
                Response::forbidden('Unauthorized access to verification record.');
            }
        }

        $targetUserId = $record ? (string)$record['user_id'] : (string)$user['id'];
        $wallet = $this->db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid', ['uid' => $targetUserId]);
        $bal = $wallet ? (float)$wallet['balance'] : (float)($user['wallet_balance'] ?? 0);

        if (!$record) {
            Response::success([
                'found' => false,
                'status' => 'not_found',
                'record_status' => 'not_found',
                'balance_after' => $bal,
                'newBalance' => $bal,
                'record' => null,
                'result' => null,
            ], 'No matching verification transaction was recorded for this attempt.');
            return;
        }

        $record = $this->enrichAndSanitizeVerificationRecord($record, $isAdmin, true, false);
        $decodedRes = $record['result'] ?? null;
        $hasOriginalPdf = (bool)($record['has_original_pdf'] ?? false);
        $availabilityState = (string)($record['result_availability_state'] ?? 'none');

        $slipName = null;
        if (!empty($record['slip_type'])) {
            try {
                $tpl = $this->db->fetchOne(
                    'SELECT name FROM slip_templates WHERE slip_code = :c OR id = :id LIMIT 1',
                    ['c' => $record['slip_type'], 'id' => $record['slip_type']]
                );
                if ($tpl) {
                    $slipName = (string)$tpl['name'];
                }
            } catch (Throwable) {
            }
        }

        $ledgerTx = [];
        try {
            $ledgerTx = $this->db->fetchAll(
                'SELECT id, type, amount, balance_before, balance_after, category, reference, status, description, created_at
                 FROM transactions WHERE user_id = :uid AND (reference = :ref1 OR reference = :ref2) ORDER BY created_at DESC',
                [
                    'uid' => $targetUserId,
                    'ref1' => $record['reference'],
                    'ref2' => 'REFUND_' . $record['reference'],
                ]
            );
        } catch (Throwable) {
        }

        Response::success([
            'found' => true,
            'status' => $record['status'],
            'record_status' => $record['status'],
            'fulfilment_mode' => $record['fulfilment_mode'],
            'sla_due_at' => $record['sla_due_at'] ?? null,
            'recordId' => $record['id'],
            'reference' => $record['reference'],
            'slip_type' => $record['slip_type'],
            'slip_name' => $slipName,
            'has_original_pdf' => $hasOriginalPdf,
            'has_result_document' => $record['has_result_document'],
            'result_document' => $record['result_document'] ?? null,
            'result_availability_state' => $availabilityState,
            'balance_after' => $bal,
            'newBalance' => $bal,
            'record' => $record,
            'result' => $decodedRes,
            'ledger_transactions' => $ledgerTx,
        ], 'Verification recovery status retrieved.');
    }

    /**
     * GET /api/verification/record/:id
     */
    public function getRecord(Request $request, array $params): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        $record = $this->db->fetchOne('SELECT * FROM verification_records WHERE id = :id OR reference = :ref LIMIT 1', ['id' => $id, 'ref' => $id]);
        if (!$record) {
            Response::notFound('Verification record not found.');
        }
        $isOwner = (string)$record['user_id'] === (string)$user['id'];
        if (!$isOwner && (!$isAdmin || !Auth::canAccessManualRecord($user, $record))) {
            Response::forbidden('Unauthorized access to verification record.');
        }

        $record = $this->enrichAndSanitizeVerificationRecord($record, $isAdmin, true, false);

        Response::success([
            'has_original_pdf' => $record['has_original_pdf'],
            'has_result_document' => $record['has_result_document'],
            'result_document' => $record['result_document'] ?? null,
            'result_availability_state' => $record['result_availability_state'],
            'record' => $record,
        ]);
    }

    /**
     * POST /api/verification/upload-document
     */
    public function uploadDocument(Request $request): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $docKey = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$request->input('doc_key', 'supporting_doc')) ?: 'supporting_doc';
        $serviceKey = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$request->input('service_key', ''));
        $rawAppId = trim((string)($request->input('application_id') ?? $request->input('record_id', '')));
        $linkedAppId = null;
        if ($rawAppId !== '') {
            $recRow = $this->db->fetchOne(
                'SELECT id, user_id FROM verification_records WHERE id = :id OR reference = :ref LIMIT 1',
                ['id' => $rawAppId, 'ref' => $rawAppId]
            );
            if (!$recRow || ((string)$recRow['user_id'] !== (string)$user['id'] && !Auth::isAdmin($user))) {
                Response::forbidden('Referenced verification order was not found or belongs to another customer.');
            }
            $linkedAppId = (string)$recRow['id'];
        }

        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            Response::error('Please attach a valid supporting document file.', 422);
        }

        $maxSizeMb = 5;
        $configuredFormats = ['JPG', 'PNG', 'WEBP', 'PDF'];
        if ($serviceKey !== '') {
            $srv = $this->db->fetchOne(
                'SELECT required_documents FROM service_catalogue WHERE service_key = :sk LIMIT 1',
                ['sk' => $serviceKey]
            );
            if ($srv) {
                $docsSpec = $this->decodeJsonValue($srv['required_documents'] ?? null, []);
                foreach ($docsSpec as $ds) {
                    if (is_array($ds) && (string)($ds['key'] ?? '') === $docKey) {
                        if (!empty($ds['accepted_formats']) && is_array($ds['accepted_formats'])) {
                            $configuredFormats = array_values(array_filter(array_map('strtoupper', $ds['accepted_formats'])));
                        }
                        if (!empty($ds['max_size_mb']) && is_numeric($ds['max_size_mb'])) {
                            $maxSizeMb = max(1, min(25, (int)$ds['max_size_mb']));
                        }
                        break;
                    }
                }
            }
        }

        $safeExtMap = [
            'jpg'  => ['jpg', 'jpeg'],
            'jpeg' => ['jpg', 'jpeg'],
            'png'  => ['png'],
            'webp' => ['webp'],
            'pdf'  => ['pdf'],
        ];
        $allowedExts = [];
        foreach ($configuredFormats as $fmt) {
            $lf = strtolower(trim((string)$fmt));
            if (isset($safeExtMap[$lf])) {
                foreach ($safeExtMap[$lf] as $e) {
                    $allowedExts[] = $e;
                }
            }
        }
        $allowedExts = array_values(array_unique($allowedExts ?: ['jpg', 'jpeg', 'png', 'webp', 'pdf']));

        try {
            $stored = ResultDocumentService::storeUploadedDocument($this->db, $_FILES['file'], (string)$user['id'], [
                'document_type' => 'verification_' . $docKey,
                'application_domain' => $linkedAppId !== null ? 'verification' : null,
                'application_id' => $linkedAppId,
                'subdir' => 'uploads',
                'prefix' => 'ver_' . $docKey,
                'file_url_prefix' => '/api/verification/document/',
                'max_bytes' => $maxSizeMb * 1024 * 1024,
                'allowed_exts' => $allowedExts,
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Security::logPrivateError('VerificationDocUpload', $e, ['user_id' => $user['id'], 'doc_key' => $docKey]);
            Response::error('Failed to store uploaded document securely.', 500);
        }

        ResultDocumentService::recordDocumentAudit($this->db, $user, 'VERIFICATION_DOCUMENT_UPLOADED', [
            'document_id' => $stored['id'],
            'doc_key' => $docKey,
            'service_key' => $serviceKey ?: null,
            'application_id' => $linkedAppId,
            'sha256_hash' => $stored['sha256_hash'],
            'file_size' => $stored['file_size'],
        ], $request->getIp());

        Response::success([
            'document' => [
                'id' => $stored['id'],
                'doc_key' => $docKey,
                'original_name' => $stored['original_name'],
                'mime_type' => $stored['mime_type'],
                'file_size' => $stored['file_size'],
                'sha256_hash' => $stored['sha256_hash'],
                'file_url' => $stored['file_url'],
            ],
        ], 'Supporting document uploaded securely.');
    }

    /**
     * GET /api/verification/document/:id
     */
    public function getDocument(Request $request, array $params): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $docId = trim((string)($params['id'] ?? ''));

        $doc = $this->db->fetchOne('SELECT * FROM uploaded_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        if (!$doc) {
            Response::notFound('Supporting document not found.');
        }

        $isOwner = (string)$doc['user_id'] === (string)$user['id'];
        if (!$isOwner) {
            $authorizedStaff = false;
            if (Auth::isAdmin($user)) {
                if (Auth::hasPermission($user, 'services') || Auth::isManualFulfilmentSupervisor($user)) {
                    $authorizedStaff = true;
                } elseif (Auth::hasPermission($user, 'manual_fulfilment.view')) {
                    if (!empty($doc['application_id']) && ($doc['application_domain'] ?? '') === 'verification') {
                        $linkedRec = $this->db->fetchOne(
                            'SELECT id, user_id, fulfilment_mode, provider, assigned_to, claimed_by, result_verification_status
                             FROM verification_records WHERE id = :id LIMIT 1',
                            ['id' => $doc['application_id']]
                        );
                        if ($linkedRec && Auth::canAccessManualRecord($user, $linkedRec)) {
                            $authorizedStaff = true;
                        }
                    }
                    if (!$authorizedStaff) {
                        $vrRows = $this->db->fetchAll(
                            'SELECT id, user_id, fulfilment_mode, provider, assigned_to, claimed_by, result_verification_status
                             FROM verification_records WHERE user_id = :uid AND supporting_documents LIKE :doclike LIMIT 10',
                            ['uid' => $doc['user_id'], 'doclike' => '%' . $docId . '%']
                        );
                        foreach ($vrRows as $vr) {
                            if (Auth::canAccessManualRecord($user, $vr)) {
                                $authorizedStaff = true;
                                break;
                            }
                        }
                    }
                }
            }
            if (!$authorizedStaff) {
                Response::forbidden('Unauthorized access to document.');
            }
        }

        $resolved = ResultDocumentService::resolveStoredFilePath($doc);
        if ($resolved === null) {
            Response::notFound('Document file missing from storage.');
        }

        ResultDocumentService::streamUploadedFile($doc, $resolved['path'], 'inline');
    }

    /**
     * POST /api/verification/:id/submit-info
     */
    public function submitAdditionalInfo(Request $request, array $params): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne(
            'SELECT * FROM verification_records WHERE (id = :id1 OR reference = :id2) AND user_id = :uid LIMIT 1',
            ['id1' => $id, 'id2' => $id, 'uid' => $user['id']]
        );
        if (!$row) {
            Response::notFound('Verification record not found.');
        }
        if (strtolower(trim((string)($row['status'] ?? ''))) !== 'query_required') {
            Response::error('Additional information can only be submitted when the status is Query / Info Required.', 422);
        }

        $deadlineRaw = trim((string)($row['clarification_deadline'] ?? ''));
        if ($deadlineRaw !== '') {
            $deadlineTs = strtotime($deadlineRaw);
            if ($deadlineTs !== false && $deadlineTs < time()) {
                Response::error('The clarification submission deadline has passed.', 422);
            }
        }

        $existingResult = $this->decodeJsonValue($row['result_data'] ?? null, []);
        if (($existingResult['query_review_status'] ?? '') === 'submitted_for_admin_review') {
            Response::error('Additional clarification has already been submitted and is queued for review.', 409);
        }

        $note = trim((string)($body['note'] ?? $body['response_note'] ?? ''));
        $newDocIds = [];
        if (is_array($body['document_ids'] ?? null)) {
            foreach ($body['document_ids'] as $k => $v) {
                if (is_string($v) && trim($v) !== '') {
                    $newDocIds[] = ['id' => trim($v), 'doc_key' => is_string($k) ? $k : 'query_response'];
                } elseif (is_array($v) && !empty($v['id'])) {
                    $newDocIds[] = ['id' => trim((string)$v['id']), 'doc_key' => (string)($v['doc_key'] ?? 'query_response')];
                }
            }
        }

        if ($note === '' && empty($newDocIds)) {
            Response::error('Please provide an explanation note or attach the requested document.', 422);
        }

        $now = date('Y-m-d H:i:s');
        $existingResult['query_review_status'] = 'submitted_for_admin_review';
        $existingResult['customer_query_responded_at'] = $now;
        if ($note !== '') {
            $existingResult['customer_query_response'] = $note;
        }

        $existingDocs = $this->decodeJsonValue($row['supporting_documents'] ?? null, []);
        $attachedDocMeta = [];
        if (!empty($newDocIds)) {
            $onlyIds = array_values(array_unique(array_column($newDocIds, 'id')));
            try {
                $docRows = ResultDocumentService::linkUploadedDocuments(
                    $this->db,
                    (string)$user['id'],
                    $onlyIds,
                    'verification',
                    (string)$row['id'],
                    true
                );
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
                return;
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
                return;
            }
            $existingDocIds = array_column($existingDocs, 'id');
            foreach ($docRows as $dr) {
                $docEntry = [
                    'id' => $dr['id'],
                    'doc_key' => str_replace('verification_', '', (string)$dr['document_type']),
                    'original_name' => $dr['original_name'],
                    'mime_type' => $dr['mime_type'],
                    'file_size' => (int)($dr['file_size'] ?? 0),
                    'sha256_hash' => $dr['sha256_hash'] ?? null,
                    'file_url' => '/api/verification/document/' . $dr['id'],
                ];
                $attachedDocMeta[] = ['id' => $dr['id'], 'original_name' => $dr['original_name']];
                if (!in_array($dr['id'], $existingDocIds, true)) {
                    $existingDocs[] = $docEntry;
                }
            }
            ResultDocumentService::recordDocumentAudit($this->db, $user, 'VERIFICATION_QUERY_DOCUMENTS_SUBMITTED', [
                'record_id' => $row['id'],
                'document_ids' => array_column($docRows, 'id'),
            ], $request->getIp());
        }

        $infoHistory = $this->decodeJsonValue($row['additional_info_history'] ?? null, []);
        $infoHistory[] = [
            'id' => Security::generateUuid(),
            'submitted_at' => $now,
            'note' => $note,
            'documents' => $attachedDocMeta,
            'review_state' => 'submitted_for_admin_review',
        ];

        $this->db->execute(
            'UPDATE verification_records
             SET result_data = :rd,
                 supporting_documents = :sd,
                 additional_info_history = :aih,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'rd' => json_encode($existingResult, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'sd' => json_encode($existingDocs, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'aih' => json_encode($infoHistory, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'id' => $row['id'],
            ]
        );

        try {
            $this->db->execute(
                'INSERT INTO verification_status_history
                 (id, record_id, previous_status, new_status, actor_type, actor_id, remarks, is_customer_visible, created_at)
                 VALUES (:id, :rid, :prev, :next, "customer", :aid, :rem, 1, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'rid' => $row['id'],
                    'prev' => (string)$row['status'],
                    'next' => (string)$row['status'],
                    'aid' => $user['id'],
                    'rem' => $note !== '' ? 'Customer clarification submitted: ' . mb_substr($note, 0, 220) : 'Customer submitted requested clarification document(s)',
                ]
            );
        } catch (Throwable) {
        }

        FootprintService::record([
            'user_id' => $user['id'],
            'user_email' => $user['email'] ?? null,
            'user_name' => $user['full_name'] ?? null,
            'category' => 'services',
            'action' => 'CUSTOMER_VERIFICATION_QUERY_RESPONDED',
            'service_type' => $row['service_key'] ?? 'verification',
            'reference' => $row['reference'] ?? $row['id'],
            'status' => 'processing',
            'metadata' => [
                'review_state' => 'submitted_for_admin_review',
                'documents_attached' => count($attachedDocMeta),
            ],
        ]);

        try {
            $assignedId = trim((string)($row['assigned_to'] ?? $row['claimed_by'] ?? ''));
            $notifyIds = [];
            if ($assignedId !== '') {
                $notifyIds[] = $assignedId;
            }
            $adminRow = $this->db->fetchOne('SELECT id FROM users WHERE role IN ("superadmin", "admin") ORDER BY created_at ASC LIMIT 1');
            if ($adminRow && !in_array((string)$adminRow['id'], $notifyIds, true)) {
                $notifyIds[] = (string)$adminRow['id'];
            }
            foreach ($notifyIds as $nUid) {
                $this->db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, created_at)
                     VALUES (:id, :uid, :title, :msg, "info", 0, "#manual-fulfilment", NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $nUid,
                        'title' => 'Customer Clarification Submitted: ' . ($row['reference'] ?? $row['id']),
                        'msg' => 'Customer submitted additional clarification/documents for verification order ' . ($row['reference'] ?? $row['id']) . '. Staff review required.',
                    ]
                );
            }
        } catch (Throwable) {
        }

        $updated = $this->db->fetchOne('SELECT * FROM verification_records WHERE id = :id LIMIT 1', ['id' => $row['id']]);
        Response::success([
            'review_state' => 'submitted_for_admin_review',
            'record' => $updated ? $this->enrichAndSanitizeVerificationRecord($updated, false, true, false) : null,
        ], 'Additional clarification submitted and queued for review.');
    }

    /**
     * GET /api/verification/record/:id/pdf
     */
    public function downloadPdf(Request $request, array $params): void
    {
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $isStaff = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        $record = $this->db->fetchOne(
            'SELECT id, user_id, type, service_key, reference, provider_reference, status, result_document_id, result_data,
                    fulfilment_mode, provider, assigned_to, claimed_by, result_verification_status, awaiting_admin_review,
                    result_retrieval_status, result_retrieval_error, result_retrieved_at
             FROM verification_records WHERE id = :id OR reference = :ref LIMIT 1',
            ['id' => $id, 'ref' => $id]
        );
        if (!$record) {
            Response::notFound('Verification record not found.');
        }
        $isOwner = (string)$record['user_id'] === (string)$user['id'];
        $hasStaffAccess = $isStaff && Auth::canAccessManualRecord($user, $record);
        if (!$isOwner && !$hasStaffAccess) {
            Response::forbidden('Unauthorized access to verification document.');
        }
        if (!$hasStaffAccess && !ResultDocumentService::isCustomerResultReleased($record)) {
            Response::forbidden('Official result document is not released until verification and final completion approval are complete.');
        }

        $forceDownload = filter_var($request->query('download', false), FILTER_VALIDATE_BOOLEAN);
        $existingDocRow = null;
        if (!empty($record['result_document_id'])) {
            $existingDocRow = $this->db->fetchOne(
                'SELECT id FROM identity_result_documents WHERE id = :id AND domain = "verification" AND record_id = :rid AND retrieval_status = "ready" LIMIT 1',
                ['id' => $record['result_document_id'], 'rid' => $record['id']]
            );
        }
        if (!$existingDocRow) {
            $existingDocRow = $this->db->fetchOne(
                'SELECT id FROM identity_result_documents WHERE domain = "verification" AND record_id = :rid AND retrieval_status = "ready" ORDER BY created_at DESC LIMIT 1',
                ['rid' => $record['id']]
            );
        }
        if ($existingDocRow) {
            ResultDocumentService::streamResultDocument($this->db, $user, 'verification', (string)$record['id'], $forceDownload);
            return;
        }

        $decoded = !empty($record['result_data']) ? json_decode((string)$record['result_data'], true) : null;
        $extracted = is_array($decoded) ? ResultDocumentService::extractProviderResult($decoded) : ['extracted_files' => [], 'result_urls' => []];
        $binary = null;

        // If stored result_data still carries a valid provider PDF/URL, persist it once privately so future reads stream from disk.
        $recProv = strtolower(trim((string)($record['provider'] ?? '')));
        if (is_array($decoded) && (!empty($extracted['extracted_files']) || !empty($extracted['result_urls']))) {
            try {
                $hdrs = $this->getProviderAuthHeaders($recProv);
                $lazySync = ResultDocumentService::syncVerificationPdfFromProvider(
                    $this->db,
                    [
                        'id' => (string)$record['id'],
                        'user_id' => (string)$record['user_id'],
                        'reference' => (string)($record['reference'] ?: $record['id']),
                        'provider' => $recProv,
                        'service_key' => (string)($record['service_key'] ?? ''),
                        'provider_reference' => (string)($record['provider_reference'] ?? $record['reference'] ?? ''),
                        'result_document_id' => null,
                    ],
                    $decoded,
                    $hdrs,
                    true
                );
                if (!empty($lazySync['document']['id'])) {
                    $this->db->execute(
                        'UPDATE verification_records
                         SET result_document_id = :docid, result_source = :rsrc, has_slip = 1,
                             result_retrieval_status = "ready", result_retrieval_error = NULL, result_retrieved_at = NOW()
                         WHERE id = :id',
                        [
                            'docid' => $lazySync['document']['id'],
                            'rsrc' => $lazySync['document']['document_source'] ?? 'provider_base64',
                            'id' => $record['id'],
                        ]
                    );
                    ResultDocumentService::streamResultDocument($this->db, $user, 'verification', (string)$record['id'], $forceDownload);
                    return;
                }
            } catch (Throwable $lazyEx) {
                Security::logPrivateError('VerificationPdfLazyPersist', $lazyEx, ['record_id' => $record['id']]);
            }
        }

        foreach ($extracted['extracted_files'] ?? [] as $ef) {
            if (!empty($ef['base64']) && is_string($ef['base64'])) {
                $validated = ResultDocumentService::decodeAndValidatePdfBase64($ef['base64'], (string)($ef['mime'] ?? 'application/pdf'));
                if (!empty($validated['ok']) && is_string($validated['bytes'])) {
                    $binary = $validated['bytes'];
                    break;
                }
            }
        }

        if ($binary === null && !empty($extracted['result_urls'])) {
            $hdrs = $this->getProviderAuthHeaders($recProv);
            foreach ($extracted['result_urls'] as $rUrl) {
                $fetched = ResultDocumentService::downloadRemotePdfSafely((string)$rUrl, $hdrs);
                if (!empty($fetched['ok']) && is_string($fetched['bytes'])) {
                    $binary = $fetched['bytes'];
                    break;
                }
            }
        }

        if ($binary === null) {
            if (!ResultDocumentService::providerSupportsOfficialDocument($recProv, (string)($record['service_key'] ?? ''), 'verification')) {
                Response::notFound('The verification provider for this order does not issue a downloadable PDF slip. Your verified record details remain available in the report view.');
            }
            Response::notFound('The official PDF slip is not available for this record.');
        }

        [$isBvnDoc] = $this->detectRecordDomain((string)($record['service_key'] ?? ''), (string)($record['type'] ?? ''));
        $prefix = $isBvnDoc ? 'HAMBAKTECH_BVN_SLIP_' : 'HAMBAKTECH_NIN_SLIP_';
        $safeFilename = ResultDocumentService::sanitizePdfFilename($prefix . (string)($record['reference'] ?: $record['id']) . '.pdf');
        $disposition = $forceDownload ? 'attachment' : 'inline';

        header('Content-Type: application/pdf');
        header('Content-Disposition: ' . $disposition . '; filename="' . $safeFilename . '"');
        header('Content-Length: ' . strlen($binary));
        header('Cache-Control: private, no-store, no-cache, must-revalidate');
        header('Pragma: no-cache');
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        echo $binary;
        exit;
    }

    /**
     * Returns authentication headers strictly for the matching verification provider adapter.
     * Never sends one provider's API key to another provider's URL.
     */
    private function getProviderAuthHeaders(string $provider): array
    {
        return match (strtolower(trim($provider))) {
            '2sureverify' => (new TwoSureVerifyAdapter())->getAuthHeaders(),
            'thegreendome' => (new TheGreenDomeAdapter())->getAuthHeaders(),
            'veripine' => (new VeripineAdapter())->getAuthHeaders(),
            default => [],
        };
    }

    public function banks(Request $request): void
    {
        $banks = [
            ['name' => 'Access Bank', 'code' => '044'],
            ['name' => 'First Bank of Nigeria', 'code' => '011'],
            ['name' => 'Guaranty Trust Bank (GTBank)', 'code' => '058'],
            ['name' => 'United Bank for Africa (UBA)', 'code' => '033'],
            ['name' => 'Zenith Bank', 'code' => '057'],
            ['name' => 'Moniepoint Microfinance Bank', 'code' => '50515'],
            ['name' => 'OPay (PayCom)', 'code' => '999992'],
            ['name' => 'Kuda Bank', 'code' => '50211'],
            ['name' => 'Palmpay', 'code' => '999991'],
            ['name' => 'Fidelity Bank', 'code' => '070'],
            ['name' => 'Stanbic IBTC Bank', 'code' => '221'],
            ['name' => 'Union Bank', 'code' => '032'],
            ['name' => 'Sterling Bank', 'code' => '232'],
            ['name' => 'Wema Bank (ALAT)', 'code' => '035'],
        ];
        Response::success(['banks' => $banks]);
    }
}
