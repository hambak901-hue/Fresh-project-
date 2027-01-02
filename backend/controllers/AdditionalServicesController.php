<?php
/**
 * @file AdditionalServicesController.php
 * Phase 4 — Verified Async NIMC Clearance, Validation, Personalisation, NPC Attestation & Delinking Controller
 *
 * Strictly isolates `identity_type = "ADDITIONAL"` workflows inside modification_requests while reusing
 * WalletService, PinSecurityService, ResultDocumentService, uploaded_documents, modification_status_history,
 * and identity_webhook_deliveries with atomic single-refund & non-refundable service enforcement.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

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
use HambakTech\Services\CustomerNotificationDispatcher;
use HambakTech\Services\PinSecurityService;
use HambakTech\Services\ReferralEngineService;
use HambakTech\Services\ResultDocumentService;
use HambakTech\Services\FulfilmentRouterService;
use HambakTech\Services\StatusNormalizationService;
use HambakTech\Services\ProviderCostExtractor;
use HambakTech\Services\ProviderResponseSanitizer;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\AdminOpsWalletService;
use HambakTech\Services\ExpressSlipChainService;
use HambakTech\Services\ProviderRevenueAllocationService;
use HambakTech\Services\ServiceVisibilityService;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;
use HambakTech\Adapters\Verification\TheGreenDomeAdapter;

class AdditionalServicesController
{
    private Database $db;
    private WalletService $walletService;

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->walletService = new WalletService();
    }

    private function resolveAdapter(?string $providerId): TwoSureVerifyAdapter|TheGreenDomeAdapter
    {
        return strtolower(trim((string)$providerId)) === 'thegreendome'
            ? new TheGreenDomeAdapter()
            : new TwoSureVerifyAdapter();
    }

    private function getMappingSpec(string $serviceKey, ?string $providerId = null): ?array
    {
        if (strtolower(trim((string)$providerId)) === 'thegreendome') {
            return TheGreenDomeAdapter::getAdditionalMappingSpec($serviceKey);
        }
        return TwoSureVerifyAdapter::getAdditionalMappingSpec($serviceKey);
    }

    /**
     * Unverified / Unsupported services MUST NOT be fabricated or purchasable.
     */
    public static function getUnverifiedServiceNotices(): array
    {
        return [
            [
                'service_key' => 'nin_tracking',
                'name' => 'NIN Tracking Lookup / Retrieval',
                'supported' => false,
                'status' => 'not_yet_supported',
                'label' => 'Not Yet Supported',
                'description' => 'Direct Tracking-ID-to-NIN lookup without Personalisation/IPE clearance does not have a verified endpoint on the active provider API.',
                'alternative_service_key' => 'ipe_clearance',
                'alternative_label' => 'Use IPE Clearance or NIN Personalisation',
            ],
            [
                'service_key' => 'bvn_enrolment',
                'name' => 'BVN Enrolment (New Registration)',
                'supported' => false,
                'status' => 'not_yet_supported',
                'label' => 'Not Yet Supported',
                'description' => 'New BVN Enrolment submission requires verified NIBSS/2SureVerify enrollment bank endpoints not yet active in the provider catalog.',
                'alternative_service_key' => null,
                'alternative_label' => 'Visit an accredited physical BVN enrolment center',
            ],
            [
                'service_key' => 'nin_bvn_arrangement',
                'name' => 'NIN / BVN Arrangement Service',
                'supported' => false,
                'status' => 'not_yet_supported',
                'label' => 'Not Yet Supported',
                'description' => 'Standalone NIN/BVN Arrangement does not have a verified automated or manual provider fulfillment endpoint.',
                'alternative_service_key' => 'nin_validation',
                'alternative_label' => 'Check NIN Validation or Self-MOD IPE',
            ],
        ];
    }

    private function maskIdentifier(string $val): string
    {
        $clean = preg_replace('/\s+/', '', trim($val)) ?? '';
        if ($clean === '') {
            return 'N/A';
        }
        $len = strlen($clean);
        if ($len <= 5) {
            return str_repeat('•', $len);
        }
        return substr($clean, 0, 3) . str_repeat('•', max(3, $len - 6)) . substr($clean, -3);
    }

    private function decodeJsonColumn(mixed $val, array $default = []): array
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

    private function sanitizeCustomerError(string $message): string
    {
        return Security::sanitizeCustomerError($message);
    }

    /**
     * Produces a clear, professional, HAMBAK-branded status remark for customer-facing responses.
     * Raw provider remarks are NEVER exposed to customers; they remain strictly in admin views
     * and Super Admin Technical Diagnostics (system_error_diagnostics).
     */
    private function buildCustomerStatusRemark(string $status, bool $refunded = false): string
    {
        $st = strtolower(trim($status));
        if ($st === 'refunded' || ($refunded && in_array($st, ['failed', 'rejected', 'cancelled'], true))) {
            return 'This HAMBAK request could not be completed and your wallet has been refunded in full. Please confirm the required service category before retrying or contact HAMBAK Support.';
        }
        return match ($st) {
            'completed', 'successful', 'success' => 'Your HAMBAK request has been completed successfully.',
            'processing', 'in_progress' => 'Your HAMBAK request is currently being processed. Please check back shortly for updates.',
            'under_review', 'assigned' => 'Your HAMBAK request is under review by our processing team. Please check back shortly.',
            'query_required' => 'Additional information is required to continue processing your HAMBAK request. Please check the query details below.',
            'cancelled', 'canceled' => 'This HAMBAK request was cancelled. Contact HAMBAK Support if you need assistance.',
            'failed', 'rejected' => 'This HAMBAK request could not be completed. Please review your request details or contact HAMBAK Support.',
            default => 'Your HAMBAK request has been received and is queued for processing. Please check back shortly.',
        };
    }

    private function isFieldConditionMet(array $fDef, array $values): bool
    {
        $cond = $fDef['conditional_on'] ?? null;
        if (!is_array($cond) || empty($cond['field']) || !is_array($cond['values'] ?? null)) {
            return true;
        }
        $targetVal = trim((string)($values[$cond['field']] ?? ''));
        if ($targetVal === '') {
            return false;
        }
        $allowed = array_map(static fn ($v) => (string)$v, $cond['values']);
        return in_array($targetVal, $allowed, true);
    }

    private function normalizeFormSchema(array $schema, bool $includeProviderParams = false): array
    {
        $out = [];
        foreach ($schema as $f) {
            if (!is_array($f) || empty($f['key'])) {
                continue;
            }
            $item = $f;
            if (isset($item['helper']) && empty($item['help_text'])) {
                $item['help_text'] = $item['helper'];
            }
            unset($item['helper']);
            if (!$includeProviderParams) {
                unset($item['provider_param']);
            }
            $out[] = $item;
        }
        return $out;
    }

    private function normalizeRequiredDocuments(array $docs, bool $includeProviderParams = false): array
    {
        $out = [];
        foreach ($docs as $d) {
            if (!is_array($d) || empty($d['key'])) {
                continue;
            }
            $item = $d;
            if (empty($item['accepted_formats']) || !is_array($item['accepted_formats'])) {
                $item['accepted_formats'] = ['JPG', 'PNG', 'WEBP', 'PDF'];
            }
            if (empty($item['max_size_mb'])) {
                $item['max_size_mb'] = 5;
            }
            if (!$includeProviderParams) {
                unset($item['provider_file_param']);
            }
            $out[] = $item;
        }
        return $out;
    }

    /**
     * Authoritative 2SureVerify category/subtype definitions from https://2sureverify.com/api_docs.php
     * (ipe_clearance, nin_validation, nin_personalization_2, modification_clearance, nin_delinking).
     */
    public static function getTwoSureVerifySubtypes(string $serviceKey): array
    {
        $sk = strtolower(trim($serviceKey));
        if (in_array($sk, ['nin_validation', 'validation'], true)) {
            return [
                ['key' => 'fast', 'label' => 'Fast Validation', 'description' => 'Priority NIMC record validation (1–2 hours).'],
                ['key' => 'no_record', 'label' => 'No Record Found', 'description' => 'Resolve NIN records returning "No Record Found" on NIMC portal.'],
                ['key' => 'sim', 'label' => 'SIM Validation', 'description' => 'Validate NIN for telecommunications SIM registration linkage.'],
                ['key' => 'v.nin_validation', 'label' => 'VNIN Validation', 'description' => 'Validate Virtual NIN / Tokenized NIN against NIMC registry.'],
                ['key' => 'update_records', 'label' => 'Update Records', 'description' => 'Revalidate recently updated NIMC demographic fields.'],
                ['key' => 'bank_validation', 'label' => 'Bank Validation', 'description' => 'Validate NIN for commercial bank / CBN / BVN tier linkage.'],
                ['key' => 'modification', 'label' => 'Modification Validation', 'description' => 'Post-modification validation sync across NIMC nodes.'],
                ['key' => 'photo_error', 'label' => 'Photograph Error', 'description' => 'Resolve missing, corrupted, or blurred NIMC photograph.'],
            ];
        }
        if (in_array($sk, ['ipe_clearance', 'ipe'], true)) {
            return [
                ['key' => 'normal', 'label' => 'Normal IPE Clearance', 'description' => 'Standard NIMC In-Processing Error (IPE) clearance.'],
                ['key' => 'nc_or_hit', 'label' => 'No Record / Biometric Hit (NC or Hit)', 'description' => 'Clear No-Center or Biometric Hit IPE flags.'],
                ['key' => 'block', 'label' => 'Blocked / Suspended IPE', 'description' => 'Clear blocked or suspended NIMC enrolment tracking ID.'],
                ['key' => 'modification', 'label' => 'Modification IPE', 'description' => 'Clear IPE stuck after a NIN modification submission.'],
            ];
        }
        if (in_array($sk, ['nin_personalization', 'personalization', 'nin_personalization_2', 'personalization_2'], true)) {
            // Live 2SureVerify /api_docs.php (/api/v1/personalization_2.php): standard (HAMBAK default), info, premium
            return [
                ['key' => 'standard', 'label' => 'Standard Slip', 'description' => 'Standard printable NIMC slip format (default).'],
                ['key' => 'info', 'label' => 'Information Slip', 'description' => 'NIMC information slip layout.'],
                ['key' => 'premium', 'label' => 'Premium Slip', 'description' => 'Premium improved NIN card slip format.'],
            ];
        }
        if ($sk === 'modification_clearance') {
            return [
                ['key' => 'name', 'label' => 'Name Correction', 'description' => 'Clear completed name modification.'],
                ['key' => 'dob', 'label' => 'Date of Birth Correction', 'description' => 'Clear completed date of birth modification.'],
                ['key' => 'phone', 'label' => 'Phone Number Correction', 'description' => 'Clear completed phone number modification.'],
                ['key' => 'address', 'label' => 'Residential Address', 'description' => 'Clear completed residential address modification.'],
                ['key' => 'gender', 'label' => 'Gender Correction', 'description' => 'Clear completed gender modification.'],
                ['key' => 'over_age', 'label' => 'Over-Age DOB Adjustment', 'description' => 'Clear completed over-age DOB modification.'],
                ['key' => 'dob_name', 'label' => 'DOB & Name Combination', 'description' => 'Clear combined DOB & name modification.'],
                ['key' => 'name_phone', 'label' => 'Name & Phone Combination', 'description' => 'Clear combined name & phone modification.'],
            ];
        }
        if (in_array($sk, ['nin_delinking', 'delinking'], true)) {
            return [
                ['key' => 'email_retrieval', 'label' => 'Email Retrieval Only', 'description' => 'Retrieve the email address linked to your NIN.'],
                ['key' => 'delinking', 'label' => 'Delink & Link New Email', 'description' => 'Unlink existing email and link a new email address.'],
            ];
        }
        return [];
    }

    private static function getCategoryFieldMeta(string $serviceKey): ?array
    {
        $sk = strtolower(trim($serviceKey));
        return match (true) {
            in_array($sk, ['ipe_clearance', 'ipe'], true) => [
                'key' => 'sub_type',
                'label' => 'Clearance Category',
                'required' => true,
                'help_text' => 'Choose the category that matches your NIMC IPE issue. Normal IPE is ₦500; specialized categories are priced per category.',
                'provider_only_2sv' => false,
            ],
            in_array($sk, ['nin_validation', 'validation'], true) => [
                'key' => 'sub_type',
                'label' => 'Validation Type',
                'required' => true,
                'help_text' => 'Select the specific NIMC validation channel required.',
                'provider_only_2sv' => true,
            ],
            in_array($sk, ['nin_express_personalization', 'express_personalization', 'expresspersonalization'], true) => [
                'key' => 'type',
                'label' => 'Official NIN Slip Format',
                'required' => true,
                'help_text' => 'Express personalisation runs on TheGreenDome, then generates your genuine original PDF slip via 2SureVerify (default: Standard Slip).',
                'provider_only_2sv' => false,
                'strip_for_thegreendome' => false,
                'is_express_chain' => true,
            ],
            in_array($sk, ['nin_personalization', 'personalization', 'nin_personalization_2', 'personalization_2'], true) => [
                'key' => 'type',
                'label' => 'Personalisation Slip Type',
                'required' => true,
                'help_text' => 'Choose the output slip format returned directly by 2SureVerify once personalisation succeeds (default: Standard Slip).',
                'provider_only_2sv' => true,
                'strip_for_thegreendome' => true,
            ],
            $sk === 'modification_clearance' => [
                'key' => 'modification_type',
                'label' => 'Modification Category',
                'required' => true,
                'help_text' => 'Select the modification type that was completed.',
                'provider_only_2sv' => false,
            ],
            in_array($sk, ['nin_delinking', 'delinking'], true) => [
                'key' => 'sub_type',
                'label' => 'Service Mode',
                'required' => true,
                'help_text' => 'Choose between retrieving the linked email or delinking and replacing it.',
                'provider_only_2sv' => false,
            ],
            default => null,
        };
    }

    /**
     * Loads active IPE Clearance subtype prices from provider_service_option_prices.
     * Strictly enforces positive margin (never returns a category priced at a loss).
     *
     * @return array<string, array{selling_price: float, wholesale_cost: float, sync_status: string}>
     */
    private function loadActiveIpeSubtypePrices(float $normalSell, float $normalWholesale): array
    {
        $map = [
            'normal' => [
                'selling_price' => max(0.0, round($normalSell, 2)),
                'wholesale_cost' => max(0.0, round($normalWholesale, 2)),
                'sync_status' => 'verified',
            ],
        ];
        try {
            $rows = $this->db->fetchAll(
                'SELECT option_key, wholesale_cost, documented_price, customer_selling_price, customer_price_override, is_active, sync_status
                 FROM provider_service_option_prices
                 WHERE LOWER(provider_id) = "2sureverify"
                   AND service_key = "ipe_clearance"
                   AND option_group = "sub_type"'
            );
            foreach ($rows as $row) {
                $key = strtolower(trim((string)($row['option_key'] ?? '')));
                if ($key === '') {
                    continue;
                }
                if (empty($row['is_active'])) {
                    if ($key !== 'normal') {
                        unset($map[$key]);
                    }
                    continue;
                }
                $wc = (float)($row['wholesale_cost'] ?? $row['documented_price'] ?? 0);
                $sell = (float)(
                    $row['customer_price_override'] !== null && (float)$row['customer_price_override'] > 0
                        ? $row['customer_price_override']
                        : ($row['customer_selling_price'] ?? 0)
                );
                if ($key === 'normal') {
                    // Always preserve normal IPE selling price from service_catalogue (₦500.00)
                    $map['normal'] = [
                        'selling_price' => max(0.0, round($normalSell, 2)),
                        'wholesale_cost' => max(0.0, round($normalWholesale > 0 ? $normalWholesale : $wc, 2)),
                        'sync_status' => (string)($row['sync_status'] ?? 'verified'),
                    ];
                    continue;
                }
                // Never activate any specialized IPE category at a loss or unpriced!
                if ($sell <= 0 || ($wc > 0 && $sell < $wc)) {
                    continue;
                }
                $map[$key] = [
                    'selling_price' => round($sell, 2),
                    'wholesale_cost' => round($wc, 2),
                    'sync_status' => (string)($row['sync_status'] ?? 'unverified'),
                ];
            }
        } catch (Throwable $e) {
            error_log('[AdditionalServicesController::loadActiveIpeSubtypePrices] ' . $e->getMessage());
        }
        return $map;
    }

    /**
     * Resolves an exact active IPE subtype price (returns null if unavailable or priced at a loss).
     *
     * @return array{selling_price: float, wholesale_cost: float, sync_status: string}|null
     */
    private function resolveActiveIpeSubtypePrice(string $subType, float $normalSell, float $normalWholesale): ?array
    {
        $key = strtolower(trim($subType));
        if ($key === '') {
            $key = 'normal';
        }
        $map = $this->loadActiveIpeSubtypePrices($normalSell, $normalWholesale);
        return $map[$key] ?? null;
    }

    private function applyProviderSchemaMetadata(
        string $serviceKey,
        string $effectiveProviderId,
        string $fulfilmentMode,
        array $formSchema,
        array $requiredFields,
        float $sellingPrice,
        float $wholesalePrice,
        bool $isAdmin
    ): array {
        $sk = strtolower(trim($serviceKey));
        $pid = strtolower(trim($effectiveProviderId));
        $mode = strtolower(trim($fulfilmentMode));
        $catMeta = self::getCategoryFieldMeta($sk);
        $is2svSubtypeService = in_array($sk, [
            'nin_validation',
            'validation',
            'ipe_clearance',
            'ipe',
            'nin_personalization',
            'personalization',
            'nin_personalization_2',
            'personalization_2',
            'modification_clearance',
            'nin_delinking',
            'delinking',
        ], true);
        $isProviderSpecificSubtype = in_array($sk, [
            'nin_validation',
            'validation',
            'ipe_clearance',
            'ipe',
            'nin_personalization',
            'personalization',
            'nin_personalization_2',
            'personalization_2',
            'nin_express_personalization',
            'express_personalization',
            'expresspersonalization',
        ], true);
        $isIpeService = in_array($sk, ['ipe_clearance', 'ipe'], true);
        $isTgdExpressChain = ($mode !== 'internal_manual' && $pid === 'thegreendome' && ExpressSlipChainService::isExpressServiceKey($sk));
        $supportsSubtypes = ($mode !== 'internal_manual' && $pid === '2sureverify' && $is2svSubtypeService)
            || ($mode !== 'internal_manual' && $isIpeService)
            || $isTgdExpressChain;

        $subtypeOptions = [];
        if ($isTgdExpressChain) {
            foreach (ExpressSlipChainService::getSlipOptions() as $st) {
                $opt = [
                    'key' => $st['key'],
                    'label' => $st['label'],
                    'description' => $st['description'],
                    'price' => $sellingPrice,
                ];
                if ($isAdmin) {
                    $opt['base_provider_cost'] = $wholesalePrice;
                    $opt['slip_addon_cost'] = ExpressSlipChainService::SLIP_COST;
                    $opt['wholesale_cost'] = round($wholesalePrice + ExpressSlipChainService::SLIP_COST, 2);
                }
                $subtypeOptions[] = $opt;
            }
        } elseif ($supportsSubtypes && $isIpeService) {
            $ipePriceMap = $this->loadActiveIpeSubtypePrices($sellingPrice, $wholesalePrice);
            foreach (self::getTwoSureVerifySubtypes($sk) as $st) {
                $sKey = (string)$st['key'];
                if (!isset($ipePriceMap[$sKey])) {
                    continue;
                }
                $pMeta = $ipePriceMap[$sKey];
                $opt = [
                    'key' => $sKey,
                    'label' => $st['label'],
                    'description' => $st['description'],
                    'price' => $pMeta['selling_price'],
                    'total_charge' => $pMeta['selling_price'],
                ];
                if ($isAdmin) {
                    $opt['wholesale_cost'] = $pMeta['wholesale_cost'];
                    $opt['provider_hint'] = $sKey === 'normal' ? 'thegreendome' : '2sureverify';
                    $opt['sync_status'] = $pMeta['sync_status'];
                }
                $subtypeOptions[] = $opt;
            }
        } elseif ($supportsSubtypes) {
            foreach (self::getTwoSureVerifySubtypes($sk) as $st) {
                $opt = [
                    'key' => $st['key'],
                    'label' => $st['label'],
                    'description' => $st['description'],
                    'price' => $sellingPrice,
                ];
                if ($isAdmin) {
                    $opt['wholesale_cost'] = $wholesalePrice;
                }
                $subtypeOptions[] = $opt;
            }
        }

        $fieldKey = $catMeta['key'] ?? null;
        if ($catMeta !== null && $fieldKey !== null) {
            $shouldStrip = ($isProviderSpecificSubtype && !$supportsSubtypes)
                || (!empty($catMeta['strip_for_thegreendome']) && $pid === 'thegreendome');

            if ($shouldStrip) {
                $formSchema = array_values(array_filter(
                    $formSchema,
                    static fn ($f) => is_array($f) && strtolower(trim((string)($f['key'] ?? ''))) !== $fieldKey
                ));
                $requiredFields = array_values(array_filter(
                    $requiredFields,
                    static fn ($rk) => strtolower(trim((string)$rk)) !== $fieldKey
                ));
            } elseif ($supportsSubtypes && !empty($subtypeOptions)) {
                $selectOptions = array_map(
                    static fn ($o) => ['label' => (string)$o['label'], 'value' => (string)$o['key']],
                    $subtypeOptions
                );
                $foundIdx = null;
                foreach ($formSchema as $idx => $f) {
                    if (is_array($f) && strtolower(trim((string)($f['key'] ?? ''))) === $fieldKey) {
                        $foundIdx = $idx;
                        break;
                    }
                }
                if ($foundIdx !== null) {
                    $formSchema[$foundIdx]['options'] = $selectOptions;
                } else {
                    $formSchema[] = [
                        'key' => $fieldKey,
                        'provider_param' => $fieldKey,
                        'label' => $catMeta['label'],
                        'type' => 'select',
                        'required' => (bool)$catMeta['required'],
                        'help_text' => $catMeta['help_text'],
                        'options' => $selectOptions,
                    ];
                }
                if (!empty($catMeta['required']) && !in_array($fieldKey, $requiredFields, true)) {
                    $requiredFields[] = $fieldKey;
                }
            }
        }

        return [
            'supports_subtypes' => $supportsSubtypes,
            'subtype_options' => $subtypeOptions,
            'form_schema' => $formSchema,
            'required_fields' => $requiredFields,
        ];
    }

    /**
     * Checks whether a provider payload contains real completed details or documents
     * rather than initial/in-progress pending placeholders ("New", "Validation inprogress", "Request still pending.").
     */
    private function hasSubstantiveProviderResult(array $providerRes): bool
    {
        $raw = is_array($providerRes['raw'] ?? null) ? $providerRes['raw'] : [];
        $data = is_array($providerRes['data'] ?? null) ? $providerRes['data'] : [];
        $deepResp = is_array($data['response'] ?? null) ? $data['response'] : [];
        $merged = array_merge($raw, $data, $deepResp);

        foreach (['pdf_base64', 'report_pdf_base64', 'premium_slip_base64', 'slip_pdf_base64', 'document_base64', 'certificate_base64', 'publication_base64', 'report_image_base64', 'pdf_url', 'slip_url', 'report_url', 'document_url', 'certificate_url', 'publication_url', 'file_url', 'result_url', 'download_url'] as $docKey) {
            if (!empty($merged[$docKey]) && is_string($merged[$docKey]) && trim($merged[$docKey]) !== '') {
                return true;
            }
        }
        foreach (['tracking_id', 'trackingId', 'new_tracking_id', 'old_tracking_id', 'nimc_tracking_id', 'name', 'full_name', 'fullname', 'firstname', 'first_name', 'surname', 'last_name', 'dob', 'birthdate', 'date_of_birth'] as $subKey) {
            if (!empty($merged[$subKey]) && is_string($merged[$subKey]) && trim($merged[$subKey]) !== '') {
                return true;
            }
        }
        return false;
    }

    private function formatServiceRow(array $row, bool $isAdmin = false): array
    {
        $selling = (float)($row['selling_price'] ?? $row['price'] ?? 0);
        $wholesale = (float)($row['wholesale_cost'] ?? 0);
        $serviceKey = (string)($row['service_key'] ?? $row['key'] ?? '');
        $providerId = strtolower(trim((string)($row['provider_id'] ?? '2sureverify')));
        $fulfilmentMode = strtolower(trim((string)($row['fulfilment_mode'] ?? '')));
        if (!in_array($fulfilmentMode, FulfilmentRouterService::VALID_MODES, true)) {
            $fulfilmentMode = ($row['provider_id'] ?? '') === 'hambak_manual' ? 'internal_manual' : 'provider_async';
        }
        if ($fulfilmentMode === 'internal_manual' || $providerId === 'hambak_manual') {
            $spec = [
                'service_key' => $serviceKey,
                'endpoint' => 'internal://hambak-manual',
                'method' => 'INTERNAL',
                'provider_schema_verified' => true,
                'verification_note' => 'Routed to HAMBAK Internal Fulfilment Desk (internal_manual). External provider payload mapping does not apply.',
                'fields' => [],
                'files' => [],
            ];
        } elseif ($providerId === 'veripine') {
            $spec = [
                'service_key' => $serviceKey,
                'endpoint' => (string)($row['endpoint'] ?? ''),
                'method' => 'UNSUPPORTED',
                'provider_schema_verified' => false,
                'verification_note' => 'Veripine does not support verified additional/clearance request schemas.',
                'fields' => [],
                'files' => [],
            ];
        } else {
            $spec = $this->getMappingSpec($serviceKey, $providerId) ?? TwoSureVerifyAdapter::getAdditionalMappingSpec($serviceKey);
        }
        $isRefundable = array_key_exists('is_refundable', $row)
            ? (bool)(int)$row['is_refundable']
            : (bool)($spec['is_refundable'] ?? true);

        $rawDocs = $this->decodeJsonColumn($row['required_documents'] ?? null, []);
        $rawSchema = $this->decodeJsonColumn($row['form_schema'] ?? null, []);
        $rawReqFields = $this->decodeJsonColumn($row['required_fields'] ?? null, []);
        $slaHours = isset($row['sla_hours']) && $row['sla_hours'] !== null ? (int)$row['sla_hours'] : null;
        $internalCost = (float)($row['internal_fulfilment_cost'] ?? 0);

        $schemaAdapted = $this->applyProviderSchemaMetadata(
            $serviceKey,
            $providerId,
            $fulfilmentMode,
            $this->normalizeFormSchema($rawSchema, $isAdmin),
            $rawReqFields,
            $selling,
            $wholesale,
            $isAdmin
        );

        $isPersonalizationService = in_array(strtolower(trim($serviceKey)), [
            'nin_personalization',
            'personalization',
            'nin_personalization_2',
            'personalization_2',
            'nin_express_personalization',
            'express_personalization',
            'expresspersonalization',
        ], true);
        $isTgdPersonalization = ($providerId === 'thegreendome' && $isPersonalizationService);
        $isExpressSlipChain = ($isTgdPersonalization && ExpressSlipChainService::isExpressServiceKey($serviceKey));
        $noRecordCharge = 0.0;
        if ($fulfilmentMode !== 'internal_manual' && $providerId !== '' && $providerId !== 'hambak_manual') {
            try {
                $fcRow = $this->db->fetchOne(
                    'SELECT failed_charge FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk LIMIT 1',
                    ['pid' => $providerId, 'sk' => $serviceKey]
                );
                if ($fcRow && isset($fcRow['failed_charge']) && is_numeric($fcRow['failed_charge'])) {
                    $noRecordCharge = max(0.0, round((float)$fcRow['failed_charge'], 2));
                }
            } catch (Throwable) {
            }
        }
        $categoryLabel = $isPersonalizationService
            ? 'NIN Personalisation'
            : (in_array($serviceKey, ['ipe_clearance', 'ipe', 'modification_clearance'], true)
                ? 'Clearance & IPE'
                : (in_array($serviceKey, ['nin_validation', 'validation'], true)
                    ? 'NIN Validation'
                    : 'Clearance & Additional Services'));

        $formatted = [
            'id' => (string)($row['id'] ?? ''),
            'key' => $serviceKey,
            'service_key' => $serviceKey,
            'category' => 'additional_services',
            'category_label' => $categoryLabel,
            'identity_type' => 'ADDITIONAL',
            'name' => (string)($row['name'] ?? ''),
            'description' => $isExpressSlipChain
                ? 'Fast-track NIN personalisation processed on TheGreenDome, with your genuine original PDF slip generated via 2SureVerify upon completion. Select Standard Slip (default), Regular, Basic, Premium, VNIN, or Special Slip. Note: Strictly non-refundable once submitted.'
                : ($isTgdPersonalization
                    ? 'Retrieve NIN personalisation details using your NIMC enrolment Tracking ID. This provider returns a single response format (verified biodata and portrait photo — no selectable slip tiers or PDF slip). Note: Non-refundable once submitted.'
                    : ($isPersonalizationService
                        ? 'Retrieve NIN personalisation details and the original PDF slip directly from the provider. Select Standard Slip (default), Information Slip, or Premium Slip. Note: Non-refundable once submitted.'
                        : (string)($row['description'] ?? ''))),
            'selling_price' => $selling,
            'price' => $selling,
            'is_active' => (bool)($row['is_active'] ?? true),
            'enabled' => (bool)($row['is_active'] ?? true),
            'is_refundable' => $isRefundable,
            'no_record_charge' => $noRecordCharge,
            'processing_type' => (string)($row['processing_type'] ?? 'manual'),
            'fulfilment_mode' => $fulfilmentMode,
            'sla_hours' => $slaHours,
            'manual_label' => (string)(!empty($row['manual_label']) ? $row['manual_label'] : 'Provider Async Processing'),
            'estimated_turnaround' => (string)(!empty($row['estimated_turnaround']) ? $row['estimated_turnaround'] : '24 – 72 Hours'),
            'supported_notes' => (string)($row['supported_notes'] ?? ''),
            'supports_subtypes' => $schemaAdapted['supports_subtypes'],
            'supports_slip_type' => ($isExpressSlipChain || ($isPersonalizationService && $providerId === '2sureverify' && !empty($schemaAdapted['supports_subtypes']))),
            'default_slip_type' => $isExpressSlipChain
                ? ExpressSlipChainService::DEFAULT_SLIP_TYPE
                : (($isPersonalizationService && $providerId === '2sureverify') ? 'standard' : null),
            'supports_pdf_slip' => $isExpressSlipChain || !$isTgdPersonalization,
            'tracking_id_min_length' => $providerId === 'thegreendome' ? 5 : 1,
            'tracking_id_max_length' => $providerId === 'thegreendome' ? 60 : 20,
            'subtype_options' => $schemaAdapted['subtype_options'],
            'required_fields' => $schemaAdapted['required_fields'],
            'required_documents' => $this->normalizeRequiredDocuments($rawDocs, $isAdmin),
            'form_schema' => $schemaAdapted['form_schema'],
            'updated_at' => $row['updated_at'] ?? null,
        ];
        if ($isAdmin && $isExpressSlipChain) {
            $formatted['slip_addon_applied'] = true;
            $formatted['slip_addon_cost'] = ExpressSlipChainService::SLIP_COST;
            $formatted['slip_addon_provider_id'] = ExpressSlipChainService::SLIP_PROVIDER_ID;
            $formatted['slip_addon_endpoint'] = ExpressSlipChainService::SLIP_ENDPOINT;
        }

        if ($isAdmin) {
            $formatted['provider_id'] = (string)($row['provider_id'] ?? '2sureverify');
            $formatted['provider'] = $formatted['provider_id'];
            $formatted['endpoint'] = (string)($row['endpoint'] ?? ($spec['endpoint'] ?? ''));
            $defaultStatusEp = $fulfilmentMode === 'internal_manual' || $providerId === 'hambak_manual'
                ? 'internal://hambak-manual'
                : ($providerId === 'thegreendome'
                    ? TheGreenDomeAdapter::getStatusEndpointForService($serviceKey)
                    : TwoSureVerifyAdapter::getStatusEndpointForService($serviceKey));
            $formatted['status_endpoint'] = (string)($spec['status_endpoint'] ?? $defaultStatusEp);
            $formatted['wholesale_cost'] = $wholesale;
            $formatted['internal_fulfilment_cost'] = $internalCost;
            $effectiveCost = $fulfilmentMode === 'internal_manual' ? $internalCost : $wholesale;
            $formatted['profit'] = round($selling - $effectiveCost, 2);
            $formatted['margin_percent'] = $selling > 0 ? round((($selling - $effectiveCost) / $selling) * 100, 1) : 0.0;
            $formatted['internal_manual_eligible'] = !empty($row['internal_manual_eligible']);
            $formatted['provider_schema_verified'] = array_key_exists('provider_schema_verified', $spec ?? [])
                ? !empty($spec['provider_schema_verified'])
                : !empty($row['provider_schema_verified']);
            $formatted['payload_mapping'] = $spec;
        }

        if (\HambakTech\Services\AdminOpsContext::isActive()) {
            $opsWalletSvc = new \HambakTech\Services\AdminOpsWalletService($this->db);
            $isSuperAdminOps = \HambakTech\Services\AdminOpsWalletService::isSuperAdmin(\HambakTech\Services\AdminOpsContext::getActor());
            $defaultPid = (string)($row['provider_id'] ?? '2sureverify');
            $formatted['provider_options'] = $opsWalletSvc->listProviderCostOptions($serviceKey, $isSuperAdminOps, $defaultPid);
            try {
                $opsCostSpec = $opsWalletSvc->resolveStrictProviderCost($serviceKey);
                $opsCharge = round((float)($opsCostSpec['total_charge'] ?? $opsCostSpec['unit_cost']), 2);
                $formatted['selling_price'] = $opsCharge;
                $formatted['price'] = $opsCharge;
                $formatted['provider_id'] = (string)$opsCostSpec['provider_id'];
                $formatted['provider'] = $formatted['provider_id'];
                $formatted['selected_provider_id'] = $formatted['provider_id'];
                $formatted['fulfilment_mode'] = (string)($opsCostSpec['fulfilment_mode'] ?? $fulfilmentMode);
                $formatted['provider_cost'] = $isSuperAdminOps ? (float)$opsCostSpec['base_provider_cost'] : $opsCharge;
                $formatted['cost_configured'] = true;
                $formatted['cost_error'] = null;
                $opsSchemaAdapted = $this->applyProviderSchemaMetadata(
                    $serviceKey,
                    $formatted['provider_id'],
                    $formatted['fulfilment_mode'],
                    $this->normalizeFormSchema($rawSchema, $isAdmin),
                    $rawReqFields,
                    $opsCharge,
                    (float)$opsCostSpec['base_provider_cost'],
                    $isAdmin
                );
                $formatted['supports_subtypes'] = $opsSchemaAdapted['supports_subtypes'];
                $formatted['subtype_options'] = $opsSchemaAdapted['subtype_options'];
                $formatted['form_schema'] = $opsSchemaAdapted['form_schema'];
                $formatted['required_fields'] = $opsSchemaAdapted['required_fields'];
            } catch (Throwable $opsEx) {
                $formatted['selling_price'] = 0.0;
                $formatted['price'] = 0.0;
                $formatted['provider_id'] = $defaultPid;
                $formatted['provider'] = $defaultPid;
                $formatted['selected_provider_id'] = $defaultPid;
                $formatted['provider_cost'] = null;
                $formatted['cost_configured'] = false;
                $formatted['cost_error'] = $opsEx->getMessage();
            }
            $formatted['execution_context'] = 'ADMIN_INTERNAL';
            unset($formatted['profit'], $formatted['margin_percent']);
        }

        return $formatted;
    }

    private function formatRequestRow(array $row, bool $isAdmin = false): array
    {
        $fields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
        foreach (['password', 'pin', 'transaction_pin'] as $secKey) {
            if (isset($fields[$secKey]) && $fields[$secKey] !== '') {
                $fields[$secKey] = '[PROTECTED]';
            }
        }
        $clarReq = is_array($fields['clarification_request'] ?? null) ? $fields['clarification_request'] : null;
        if (!$isAdmin && is_array($clarReq)) {
            unset($clarReq['requested_by_id'], $clarReq['requested_by_name']);
            $fields['clarification_request'] = $clarReq;
        }
        $docs = $this->decodeJsonColumn($row['supporting_documents'] ?? null, []);
        $customerPrice = (float)($row['customer_price'] ?? 0);
        $providerCost = (float)($row['provider_cost'] ?? 0);
        $internalFulfilmentCost = (float)($row['internal_fulfilment_cost'] ?? 0);
        $fulfilmentMode = strtolower(trim((string)($row['fulfilment_mode'] ?? '')));
        if (!in_array($fulfilmentMode, FulfilmentRouterService::VALID_MODES, true)) {
            $fulfilmentMode = FulfilmentRouterService::isInternalManualOrder($row) ? 'internal_manual' : 'provider_async';
        }
        $effectiveCost = $fulfilmentMode === 'internal_manual' ? $internalFulfilmentCost : $providerCost;
        $profit = (float)($row['profit'] ?? ($customerPrice - $effectiveCost));

        $resultMeta = ResultDocumentService::formatResultMetadata($this->db, $row, 'modification', $isAdmin);
        if (!empty($resultMeta['result_document']) && is_array($resultMeta['result_document'])) {
            $ep = '/api/additional-services/' . $row['id'] . '/result-document';
            $resultMeta['result_document']['preview_url'] = $ep;
            $resultMeta['result_document']['download_url'] = $ep . '?download=1';
        }
        if (!empty($resultMeta['secondary_result_document']) && is_array($resultMeta['secondary_result_document'])) {
            $secDocId = (string)($resultMeta['secondary_result_document']['id'] ?? '');
            $ep = '/api/additional-services/' . $row['id'] . '/result-document';
            if ($secDocId !== '') {
                $resultMeta['secondary_result_document']['preview_url'] = $ep . '?doc_id=' . urlencode($secDocId);
                $resultMeta['secondary_result_document']['download_url'] = $ep . '?download=1&doc_id=' . urlencode($secDocId);
            }
        }
        if (!empty($resultMeta['result_photo_document']) && is_array($resultMeta['result_photo_document'])) {
            $photoDocId = (string)($resultMeta['result_photo_document']['id'] ?? '');
            $ep = '/api/additional-services/' . $row['id'] . '/result-document';
            if ($photoDocId !== '') {
                $resultMeta['result_photo_document']['preview_url'] = $ep . '?doc_id=' . urlencode($photoDocId);
                $resultMeta['result_photo_document']['download_url'] = $ep . '?download=1&doc_id=' . urlencode($photoDocId);
                $resultMeta['result_photo_document']['file_url'] = $ep . '?download=1&doc_id=' . urlencode($photoDocId);
            }
        }

        $infoHistory = $this->decodeJsonColumn($row['additional_info_history'] ?? null, []);
        if (!$isAdmin && is_array($infoHistory)) {
            $infoHistory = array_map(static function ($entry) {
                if (!is_array($entry)) {
                    return $entry;
                }
                unset($entry['reviewed_by'], $entry['staff_name'], $entry['assigned_staff_name'], $entry['actor_id']);
                return $entry;
            }, $infoHistory);
        }
        $queryReviewStatus = (string)($fields['query_review_status'] ?? '');

        $statusHistory = [];
        try {
            $histSql = $isAdmin
                ? 'SELECT id, request_id, previous_status, new_status, actor_type, actor_id, remarks, is_customer_visible, created_at FROM modification_status_history WHERE request_id = :rid ORDER BY created_at ASC'
                : 'SELECT id, request_id, previous_status, new_status, actor_type, remarks, created_at FROM modification_status_history WHERE request_id = :rid AND is_customer_visible = 1 ORDER BY created_at ASC';
            $histRows = $this->db->fetchAll($histSql, ['rid' => (string)($row['id'] ?? '')]);
            foreach ($histRows as $hr) {
                $remarkText = (string)($hr['remarks'] ?? '');
                if (!$isAdmin && $remarkText !== '') {
                    $remarkText = $this->sanitizeCustomerError($remarkText);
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

        $checklist = $this->decodeJsonColumn($row['document_review_checklist'] ?? null, []);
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
        $isRefundable = array_key_exists('is_refundable', $row) ? (bool)(int)$row['is_refundable'] : true;
        $svcKeyLower = strtolower(trim((string)($row['service_key'] ?? '')));
        $rowProviderLower = strtolower(trim((string)($row['provider_id'] ?? '')));
        $isPersonalizationKey = in_array($svcKeyLower, [
            'nin_personalization',
            'personalization',
            'nin_personalization_2',
            'personalization_2',
            'nin_express_personalization',
            'express_personalization',
            'expresspersonalization',
        ], true);
        $isExpressReport = in_array($svcKeyLower, [
            'nin_express_personalization',
            'express_personalization',
            'expresspersonalization',
        ], true);
        $reportLayout = ($rowProviderLower === 'thegreendome' && $isPersonalizationKey)
            ? 'thegreendome_personalization'
            : null;
        $slipTypeRaw = strtolower(trim((string)($fields['type'] ?? $fields['slip_type'] ?? '')));
        $slipLabelMap = [
            'standard' => 'Standard Slip',
            'info' => 'Information Slip',
            'premium' => 'Premium Slip',
        ];
        // TheGreenDome standard personalization has one fixed format.
        // NEW Express orders chained with 2SureVerify nin_v1.php store an express_slip_fulfilments row.
        $expressSlip = ($isExpressReport && $rowProviderLower === 'thegreendome')
            ? ExpressSlipChainService::getSlipStatusForOrder($this->db, (string)($row['id'] ?? ''))
            : null;
        if ($expressSlip !== null) {
            $slipTypeClean = (string)$expressSlip['slip_type'];
            $slipLabelClean = (string)$expressSlip['slip_label'];
        } else {
            $slipTypeClean = ($isPersonalizationKey && $rowProviderLower !== 'thegreendome' && isset($slipLabelMap[$slipTypeRaw])) ? $slipTypeRaw : null;
            $slipLabelClean = $slipTypeClean !== null ? $slipLabelMap[$slipTypeClean] : null;
        }

        $item = array_merge([
            'id' => (string)($row['id'] ?? ''),
            'request_number' => (string)($row['request_number'] ?? ''),
            'user_id' => (string)($row['user_id'] ?? ''),
            'identity_type' => 'ADDITIONAL',
            'service_key' => (string)($row['service_key'] ?? ''),
            'service_name' => (string)($row['service_name'] ?? ''),
            'report_layout' => $reportLayout,
            'is_express_report' => $isExpressReport,
            'slip_type' => $slipTypeClean,
            'slip_label' => $slipLabelClean,
            'express_slip' => $expressSlip,
            'masked_identifier' => (string)($row['masked_identifier'] ?? ''),
            'submitted_fields' => $fields,
            'supporting_documents' => $docs,
            'document_review_checklist' => is_array($checklist) ? $checklist : [],
            'customer_price' => $customerPrice,
            'amount_charged' => $customerPrice,
            'is_refundable' => $isRefundable,
            'fulfilment_mode' => $fulfilmentMode,
            'sla_due_at' => $row['sla_due_at'] ?? null,
            'awaiting_admin_review' => !empty($row['awaiting_admin_review']),
            'payment_reference' => (string)($row['payment_reference'] ?? ''),
            'refund_reference' => $row['refund_reference'] ?? null,
            'provider_remarks' => $row['provider_remarks'] ?? null,
            'requested_corrections' => $row['requested_corrections'] ?? null,
            'clarification_request' => $clarReq,
            'clarification_deadline' => $row['clarification_deadline'] ?? ($clarReq['submission_deadline'] ?? null),
            'cancelled_at' => $row['cancelled_at'] ?? null,
            'cancellation_reason' => $row['cancellation_reason'] ?? null,
            'estimated_completion_text' => (string)($row['estimated_completion_text'] ?? 'Provider Async Processing'),
            'status' => (string)($row['status'] ?? 'pending'),
            'provider_refunded' => isset($row['provider_refunded']) && $row['provider_refunded'] !== null ? (bool)(int)$row['provider_refunded'] : null,
            'query_review_status' => $queryReviewStatus !== '' ? $queryReviewStatus : null,
            'additional_info_history' => $infoHistory,
            'status_history' => $statusHistory,
            'reviewed_at' => $row['reviewed_at'] ?? null,
            'completed_at' => $row['completed_at'] ?? null,
            'created_at' => $row['created_at'] ?? null,
            'updated_at' => $row['updated_at'] ?? null,
        ], $resultMeta);

        if ($isAdmin) {
            $item['claimed_by'] = $row['claimed_by'] ?? null;
            $item['claimed_at'] = $row['claimed_at'] ?? null;
            $item['assigned_by'] = $row['assigned_by'] ?? null;
            $item['assigned_to'] = $row['assigned_to'] ?? null;
            $item['assigned_staff_name'] = $row['assigned_staff_name'] ?? null;
            $item['assigned_at'] = $row['assigned_at'] ?? null;
            $item['assignment_accepted_at'] = $row['assignment_accepted_at'] ?? null;
            $item['provider_reference'] = $row['provider_reference'] ?? null;
            $item['provider_transaction_id'] = $row['provider_transaction_id'] ?? null;
            $item['provider_status'] = $row['provider_status'] ?? null;
            $item['provider_refunded'] = isset($row['provider_refunded']) ? (bool)(int)$row['provider_refunded'] : null;
            $item['provider_refunded_amount'] = (float)($row['provider_refunded_amount'] ?? 0);
            $item['customer_name'] = $row['customer_name'] ?? null;
            $item['customer_email'] = $row['customer_email'] ?? null;
            $item['customer_phone'] = $row['customer_phone'] ?? null;
            $item['provider_cost'] = $providerCost;
            $item['internal_fulfilment_cost'] = $internalFulfilmentCost;
            $item['routing_snapshot'] = FulfilmentRouterService::extractOrderRoutingSnapshot($row);
            $item['profit'] = round($profit, 2);
            $item['provider_id'] = (string)($row['provider_id'] ?? '2sureverify');
            $item['endpoint'] = (string)($row['endpoint'] ?? '');
            $item['admin_notes'] = $row['admin_notes'] ?? null;
            $item['reviewed_by'] = $row['reviewed_by'] ?? null;
            $item['result_verification_status'] = $row['result_verification_status'] ?? 'none';
            $item['result_verified_by'] = $row['result_verified_by'] ?? null;
            $item['result_verified_at'] = $row['result_verified_at'] ?? null;
            $item['result_verification_notes'] = $row['result_verification_notes'] ?? null;
            $item['completion_approved_by'] = $row['completion_approved_by'] ?? null;
            $item['completion_approved_at'] = $row['completion_approved_at'] ?? null;
            $item['cancelled_by'] = $row['cancelled_by'] ?? null;
            $decodedProvResp = $this->decodeJsonColumn($row['provider_response'] ?? null, []);
            $item['provider_response'] = !empty($decodedProvResp)
                ? ProviderResponseSanitizer::sanitizePayload($decodedProvResp)
                : [];
            $item['cost_breakdown'] = ProviderCostExtractor::buildOrderCostBreakdown($row, 'additional_services');
            if (!empty($item['provider_remarks']) && Security::isInternalErrorMessage((string)$item['provider_remarks'])) {
                $item['provider_remarks'] = $this->sanitizeCustomerError((string)$item['provider_remarks']);
            }
        } else {
            $statusForMsg = (string)($row['status'] ?? 'pending');
            $wasRefunded = !empty($item['refund_reference']) || !empty($item['provider_refunded']);
            $item['provider_remarks'] = $this->buildCustomerStatusRemark($statusForMsg, $wasRefunded);
            if (!empty($item['status_history']) && is_array($item['status_history'])) {
                foreach ($item['status_history'] as &$sh) {
                    if (is_array($sh) && !empty($sh['remarks'])) {
                        $sh['remarks'] = Security::sanitizeCustomerError(
                            (string)$sh['remarks'],
                            $this->buildCustomerStatusRemark((string)($sh['new_status'] ?? $statusForMsg), $wasRefunded)
                        );
                    }
                }
                unset($sh);
            }
        }

        return StatusNormalizationService::attachStatusFields($item, 'additional_services', $row, $isAdmin);
    }

    private function appendStatusHistory(
        string $requestId,
        ?string $previousStatus,
        string $newStatus,
        string $actorType = 'system',
        ?string $actorId = null,
        ?string $remarks = null,
        bool $isCustomerVisible = true
    ): void {
        try {
            $this->db->execute(
                'INSERT INTO modification_status_history
                    (id, request_id, previous_status, new_status, actor_type, actor_id, remarks, is_customer_visible, created_at)
                 VALUES (:id, :rid, :prev, :newst, :atype, :aid, :rem, :vis, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'rid' => $requestId,
                    'prev' => $previousStatus,
                    'newst' => $newStatus,
                    'atype' => in_array($actorType, ['customer', 'provider', 'admin', 'system'], true) ? $actorType : 'system',
                    'aid' => $actorId,
                    'rem' => $remarks !== null && trim($remarks) !== '' ? trim($remarks) : null,
                    'vis' => $isCustomerVisible ? 1 : 0,
                ]
            );
            $reqRow = $this->db->fetchOne(
                'SELECT request_number FROM modification_requests WHERE id = :id LIMIT 1',
                ['id' => $requestId]
            );
            if (!empty($reqRow['request_number'])) {
                FootprintService::syncStatusByReference(
                    (string)$reqRow['request_number'],
                    $newStatus,
                    in_array($newStatus, ['refunded', 'failed', 'rejected', 'completed'], true)
                        ? $this->buildCustomerStatusRemark($newStatus, $newStatus === 'refunded')
                        : null
                );
            }
        } catch (Throwable) {
        }
    }

    private function recordAudit(array $admin, string $action, array $details, ?Request $request = null): void
    {
        try {
            $this->db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, action, details, ip_address, created_at)
                 VALUES (:id, :uid, :email, :act, :det, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => (string)($admin['id'] ?? ''),
                    'email' => (string)($admin['email'] ?? ''),
                    'act' => $action,
                    'det' => json_encode($details, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    'ip' => $request ? $request->getIp() : ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'),
                ]
            );
        } catch (Throwable) {
        }
    }

    private function notifyCustomer(string $userId, string $title, string $body, string $notifType, string $reference, array $emailMeta = []): void
    {
        $statusVal = strtolower(trim((string)($emailMeta['status'] ?? 'pending')));
        $event = strtolower(trim((string)($emailMeta['event'] ?? match ($statusVal) {
            'completed' => 'application_completed',
            'query_required' => 'additional_info_required',
            'rejected' => 'application_rejected',
            'refunded' => 'application_refunded',
            'failed' => 'application_failed',
            'processing', 'under_review', 'assigned' => 'status_updated',
            default => 'application_received',
        })));
        $rec = is_array($emailMeta['record'] ?? null) ? $emailMeta['record'] : null;
        $recordId = trim((string)($emailMeta['record_id'] ?? ($rec['id'] ?? '')));
        $scope = $recordId !== '' ? $recordId : $reference;
        $defaultKey = "{$event}:additional_service:{$scope}" . ($event === 'status_updated' ? ":{$statusVal}" : '');

        CustomerNotificationDispatcher::dispatch($this->db, [
            'user_id' => $userId,
            'event' => $event,
            'event_key' => (string)($emailMeta['event_key'] ?? $defaultKey),
            'domain' => 'additional_service',
            'record_id' => $recordId !== '' ? $recordId : null,
            'reference' => (string)($emailMeta['request_number'] ?? $reference),
            'title' => $title,
            'message' => $body,
            'notif_type' => $notifType,
            'category' => 'service',
            'action_link' => (string)($emailMeta['action_link'] ?? ($reference !== '' ? '#services?ref=' . urlencode($reference) : '#services')),
            'action_label' => (string)($emailMeta['action_label'] ?? 'View Request'),
            'service_name' => (string)($emailMeta['service_name'] ?? 'Clearance & NIN Service'),
            'status_label' => strtoupper(str_replace('_', ' ', $statusVal ?: 'PENDING')),
            'email_subject' => "HAMBAKTECH: {$title} (" . (string)($emailMeta['request_number'] ?? $reference) . ")",
            'email_heading' => 'HAMBAKTECH Identity & Clearance Services',
            'audit_action' => 'ADDITIONAL_SERVICE_NOTIFICATION_EMAIL',
            'document_id' => $emailMeta['document_id'] ?? ($rec['result_document_id'] ?? null),
            'document_version' => $emailMeta['document_version'] ?? null,
            'record' => $rec,
            'require_released_document' => !empty($emailMeta['require_released_document']),
            'send_in_app' => !array_key_exists('send_in_app', $emailMeta) || !empty($emailMeta['send_in_app']),
            'send_message' => !array_key_exists('send_message', $emailMeta) || !empty($emailMeta['send_message']),
            'send_email' => !array_key_exists('send_email', $emailMeta) || !empty($emailMeta['send_email']),
        ]);
    }

    /**
     * Issue AT MOST ONE atomic refund for an eligible failed or rejected additional service request.
     */
    private function issueSingleAtomicRefund(string $requestId, string $reason, ?string $actorId = null, string $targetStatus = 'refunded'): array
    {
        return $this->db->withTransaction(function (Database $db) use ($requestId, $reason, $actorId, $targetStatus) {
            $req = $db->fetchOne('SELECT * FROM modification_requests WHERE id = :id AND identity_type = "ADDITIONAL" FOR UPDATE', ['id' => $requestId]);
            if (!$req) {
                throw new RuntimeException('Service request not found for refund.');
            }

            if (!empty($req['refund_reference']) || $req['status'] === 'refunded') {
                $wallet = $db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid', ['uid' => $req['user_id']]);
                return [
                    'refunded' => false,
                    'already_refunded' => true,
                    'refund_reference' => $req['refund_reference'],
                    'balance_after' => $wallet ? (float)$wallet['balance'] : null,
                ];
            }

            if ($req['status'] === 'completed') {
                throw new RuntimeException('Completed requests cannot be auto-refunded.');
            }

            $refundRef = 'REFUND_' . $req['payment_reference'];
            $amount = (float)$req['customer_price'];

            $refundRes = $this->walletService->attemptConfirmedRefund(
                (string)$req['user_id'],
                $amount,
                'additional_service_refund',
                $refundRef,
                "Refund for {$req['service_name']} ({$req['request_number']})",
                [
                    'modification_request_id' => $req['id'],
                    'request_number' => $req['request_number'],
                    'payment_reference' => $req['payment_reference'],
                    'actor_id' => $actorId,
                ],
                [
                    'original_reference' => (string)$req['payment_reference'],
                    'idempotency_key' => 'refund:' . mb_substr((string)$req['payment_reference'], 0, 90),
                ]
            );

            if (!empty($refundRes['blocked'])) {
                $wallet = $db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid', ['uid' => $req['user_id']]);
                $isDirectProvWallet = !empty($refundRes['direct_provider_wallet']);
                $isAlreadyRefunded = !empty($refundRes['already_refunded']) && !empty($refundRes['refund_reference']);
                $safeBlockRem = Security::sanitizeCustomerError(
                    $reason !== '' ? $reason : (string)($refundRes['reason'] ?? 'Provider confirmed failure.'),
                    'Provider confirmed this request could not be completed.'
                );
                if ($isDirectProvWallet) {
                    $blockedStatus = 'failed';
                    $suffix = ' (Charged directly to provider merchant wallet — check provider wallet for credit.)';
                    if (!str_contains(strtolower($safeBlockRem), 'provider') || !str_contains(strtolower($safeBlockRem), 'wallet')) {
                        $safeBlockRem = rtrim($safeBlockRem, '.') . '.' . $suffix;
                    }
                    $db->execute(
                        'UPDATE modification_requests
                         SET status = :st,
                             provider_remarks = COALESCE(NULLIF(:rem, ""), provider_remarks),
                             provider_cost = CASE WHEN provider_refunded = 1 THEN 0.00 ELSE provider_cost END,
                             profit = 0.00,
                             updated_at = NOW()
                         WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                        ['st' => $blockedStatus, 'rem' => $safeBlockRem, 'id' => $req['id']]
                    );
                } elseif (!empty($refundRes['already_reversed'])) {
                    $db->execute(
                        'UPDATE modification_requests
                         SET status = "failed",
                             provider_remarks = COALESCE(NULLIF(:rem, ""), provider_remarks),
                             provider_cost = 0.00,
                             profit = 0.00,
                             updated_at = NOW()
                         WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                        ['rem' => $safeBlockRem, 'id' => $req['id']]
                    );
                } elseif ($isAlreadyRefunded) {
                    $db->execute(
                        'UPDATE modification_requests
                         SET status = "refunded",
                             refund_reference = COALESCE(NULLIF(refund_reference, ""), :rref),
                             refunded_at = COALESCE(refunded_at, NOW()),
                             provider_remarks = COALESCE(NULLIF(:rem, ""), provider_remarks),
                             provider_cost = 0.00,
                             profit = 0.00,
                             updated_at = NOW()
                         WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                        ['rref' => (string)$refundRes['refund_reference'], 'rem' => $safeBlockRem, 'id' => $req['id']]
                    );
                } else {
                    $db->execute(
                        'UPDATE modification_requests
                         SET status = "failed",
                             provider_remarks = COALESCE(NULLIF(:rem, ""), provider_remarks),
                             updated_at = NOW()
                         WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                        ['rem' => $safeBlockRem, 'id' => $req['id']]
                    );
                }
                return [
                    'refunded' => $isAlreadyRefunded,
                    'blocked' => true,
                    'direct_provider_wallet' => $isDirectProvWallet,
                    'already_reversed' => !empty($refundRes['already_reversed']),
                    'already_refunded' => $isAlreadyRefunded,
                    'refund_reference' => $refundRes['refund_reference'] ?? null,
                    'reason' => (string)($refundRes['reason'] ?? $safeBlockRem),
                    'balance_after' => $wallet ? (float)$wallet['balance'] : null,
                ];
            }

            $refundConfirmed = !empty($refundRes['confirmed']) && empty($refundRes['blocked']);
            $balanceAfter = $refundRes['balance_after'] ?? null;
            if ($refundConfirmed && !empty($refundRes['refund_reference'])) {
                $refundRef = (string)$refundRes['refund_reference'];
            }

            $finalStatus = $refundConfirmed
                ? (in_array($targetStatus, ['failed', 'rejected', 'refunded'], true) ? $targetStatus : 'refunded')
                : 'failed';
            $safeRem = Security::sanitizeCustomerError($reason, '');
            $db->execute(
                'UPDATE modification_requests
                 SET status = :st,
                     refund_reference = :rref,
                     refunded_at = CASE WHEN :raf = 1 THEN COALESCE(refunded_at, NOW()) ELSE refunded_at END,
                     provider_remarks = COALESCE(NULLIF(:rem, ""), provider_remarks),
                     provider_cost = 0.00,
                     profit = 0.00,
                     reviewed_by = COALESCE(:rby, reviewed_by),
                     reviewed_at = CASE WHEN :rby2 IS NOT NULL THEN NOW() ELSE reviewed_at END,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'st' => $finalStatus,
                    'rref' => $refundConfirmed ? $refundRef : null,
                    'raf' => ($refundConfirmed && $finalStatus === 'refunded') ? 1 : 0,
                    'rem' => $safeRem,
                    'rby' => $actorId,
                    'rby2' => $actorId,
                    'id' => $req['id'],
                ]
            );

            FootprintService::syncStatusByReference(
                (string)($req['request_number'] ?? ''),
                $finalStatus,
                $this->buildCustomerStatusRemark($finalStatus, $refundConfirmed)
            );

            return [
                'refunded' => $refundConfirmed,
                'refund_pending' => !$refundConfirmed,
                'already_refunded' => !empty($refundRes['already_refunded']),
                'refund_reference' => $refundConfirmed ? $refundRef : null,
                'balance_after' => $balanceAfter,
            ];
        });
    }

    /**
     * GET /api/additional-services/catalog
     */
    public function catalog(Request $request): void
    {
        SchemaSync::syncAdditionalServicesCatalog($this->db);
        $user = Auth::user($request);
        $isAdmin = $user && Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));

        $rows = $this->db->fetchAll(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE c.code = "additional_services"
               AND s.is_active = 1
             ORDER BY s.selling_price ASC, s.name ASC'
        );

        $services = [];
        foreach ($rows as $row) {
            $sk = strtolower(trim((string)($row['service_key'] ?? '')));
            $pid = strtolower(trim((string)($row['provider_id'] ?? '')));
            $spec = $this->getMappingSpec($sk, $row['provider_id'] ?? null) ?? TwoSureVerifyAdapter::getAdditionalMappingSpec($sk);
            if ($spec === null) {
                continue;
            }
            if (
                in_array($sk, ['nin_express_personalization', 'express_personalization', 'expresspersonalization'], true)
                && (!empty($spec['unconfirmed']) || (float)($row['selling_price'] ?? 0) <= 0)
            ) {
                continue;
            }
            $services[] = $this->formatServiceRow($row, $isAdmin);
        }

        ServiceVisibilityService::sendNoCacheHeaders();
        $services = ServiceVisibilityService::filterServicesForUser($this->db, $user, 'additional_services', $services);

        Response::success([
            'services' => $services,
            'count' => count($services),
            'unverified_services' => self::getUnverifiedServiceNotices(),
            'execution_context' => \HambakTech\Services\AdminOpsContext::isActive() ? 'ADMIN_INTERNAL' : 'CUSTOMER',
        ]);
    }

    /**
     * POST /api/additional-services/upload
     */
    public function uploadDocument(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $docKey = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$request->input('doc_key', 'supporting_doc')) ?: 'supporting_doc';
        $serviceKey = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$request->input('service_key', ''));
        $rawAppId = trim((string)($request->input('application_id', $request->input('request_id', ''))));

        if (!isset($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Response::error('Please attach a valid supporting document file.', 422);
        }

        $linkedAppId = null;
        if ($rawAppId !== '') {
            $appRow = $this->db->fetchOne(
                'SELECT id, user_id FROM modification_requests WHERE (id = :id1 OR request_number = :id2) AND identity_type = "ADDITIONAL" LIMIT 1',
                ['id1' => $rawAppId, 'id2' => $rawAppId]
            );
            if (!$appRow) {
                Response::notFound('Referenced service order not found.');
            }
            if ((string)$appRow['user_id'] !== (string)$user['id']) {
                Response::forbidden('You do not have permission to attach documents to this service order.');
            }
            $linkedAppId = (string)$appRow['id'];
        }

        $maxSizeMb = 5;
        $configuredFormats = ['JPG', 'PNG', 'WEBP', 'PDF'];
        if ($serviceKey !== '') {
            $srv = $this->db->fetchOne(
                'SELECT s.required_documents FROM service_catalogue s
                 JOIN service_categories c ON c.id = s.category_id
                 WHERE s.service_key = :sk AND c.code = "additional_services"
                 LIMIT 1',
                ['sk' => $serviceKey]
            );
            if ($srv) {
                $docsSpec = $this->decodeJsonColumn($srv['required_documents'] ?? null, []);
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
                'document_type' => 'additional_' . $docKey,
                'application_domain' => $linkedAppId !== null ? 'additional_service' : null,
                'application_id' => $linkedAppId,
                'subdir' => 'uploads',
                'prefix' => 'add_' . $docKey,
                'file_url_prefix' => '/api/additional-services/document/',
                'max_bytes' => $maxSizeMb * 1024 * 1024,
                'allowed_exts' => $allowedExts,
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Security::logPrivateError('AdditionalServiceDocUpload', $e, ['user_id' => $user['id'], 'doc_key' => $docKey]);
            Response::error('Failed to store uploaded document securely.', 500);
        }

        ResultDocumentService::recordDocumentAudit($this->db, $user, 'ADDITIONAL_SERVICE_DOCUMENT_UPLOADED', [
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
     * GET /api/additional-services/document/:id
     */
    public function getDocument(Request $request, array $params): void
    {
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
                    if (!empty($doc['application_id']) && in_array((string)($doc['application_domain'] ?? ''), ['additional_service', 'modification'], true)) {
                        $linkedRec = $this->db->fetchOne(
                            'SELECT id, user_id, fulfilment_mode, provider_id, assigned_to, claimed_by, result_verification_status
                             FROM modification_requests WHERE id = :id AND identity_type = "ADDITIONAL" LIMIT 1',
                            ['id' => $doc['application_id']]
                        );
                        if ($linkedRec && Auth::canAccessManualRecord($user, $linkedRec)) {
                            $authorizedStaff = true;
                        }
                    }
                    if (!$authorizedStaff) {
                        $reqRows = $this->db->fetchAll(
                            'SELECT id, user_id, fulfilment_mode, provider_id, assigned_to, claimed_by, result_verification_status
                             FROM modification_requests WHERE user_id = :uid AND identity_type = "ADDITIONAL" AND supporting_documents LIKE :doclike LIMIT 10',
                            ['uid' => $doc['user_id'], 'doclike' => '%' . $docId . '%']
                        );
                        foreach ($reqRows as $rr) {
                            if (Auth::canAccessManualRecord($user, $rr)) {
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
     * GET /api/additional-services/:id/result-document
     */
    public function downloadResultDocument(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $forceDownload = in_array((string)$request->query('download', ''), ['1', 'true', 'yes'], true);
        $docId = trim((string)$request->query('doc_id', ''));
        ResultDocumentService::streamResultDocument($this->db, $user, 'modification', $id, $forceDownload, $docId !== '' ? $docId : null);
    }

    /**
     * POST /api/additional-services/submit
     */
    public function submit(Request $request): void
    {
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $user = Auth::requireVerifiedEmail($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $body = $request->getBody();

        if (empty($body['consent'])) {
            Response::error('You must accept the legal authorization and declaration checkbox before submitting.', 422);
        }

        $rawIdempotencyKey = trim((string)($request->header('x-idempotency-key') ?? $body['idempotency_key'] ?? $body['idempotencyKey'] ?? ''));
        $idempKeyNorm = $rawIdempotencyKey !== '' ? mb_substr($rawIdempotencyKey, 0, 120) : null;
        if ($idempKeyNorm !== null) {
            $existingIdemp = $this->db->fetchOne(
                'SELECT * FROM modification_requests WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1',
                ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
            );
            if ($existingIdemp) {
                $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
                Response::success([
                    'idempotent_replay' => true,
                    'request' => $this->formatRequestRow($existingIdemp, $isAdmin),
                    'balance_after' => $bal,
                ], 'Service request already submitted.');
                return;
            }
        }

        $serviceKey = strtolower(trim((string)($body['service_key'] ?? '')));
        if ($serviceKey === '') {
            Response::error('Please select a verified clearance or additional NIN service.', 422);
        }

        // Enforce visibility restriction immediately on canonical key & aliases before any
        // catalogue/active lookup, wallet touch, or provider call.
        ServiceVisibilityService::assertAllowedOrForbidden(
            $this->db,
            $user,
            'additional_services',
            'additional_services',
            $serviceKey
        );
        $earlyOptKey = trim((string)($body['type'] ?? ($body['slip_type'] ?? ($body['fields']['type'] ?? ($body['fields']['slip_type'] ?? '')))));
        if ($earlyOptKey !== '') {
            ServiceVisibilityService::assertAllowedOrForbidden(
                $this->db,
                $user,
                'additional_services',
                'additional_services',
                $serviceKey,
                $earlyOptKey
            );
        }

        // Explicitly block unverified / unsupported service keys
        $unverifiedKeys = array_column(self::getUnverifiedServiceNotices(), 'service_key');
        if (in_array($serviceKey, $unverifiedKeys, true)) {
            Response::error('This service is not currently available. Please check back later or contact support for assistance.', 422);
        }

        $mappingSpec = TwoSureVerifyAdapter::getAdditionalMappingSpec($serviceKey)
            ?? TheGreenDomeAdapter::getAdditionalMappingSpec($serviceKey);
        if (!$mappingSpec) {
            Response::error('Selected service is not a supported async additional/clearance service.', 422);
        }

        $serviceRow = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :sk AND c.code = "additional_services"
             LIMIT 1',
            ['sk' => $serviceKey]
        );
        if (!$serviceRow) {
            Response::error('Selected service does not exist in active catalog.', 404);
        }
        if (empty($serviceRow['is_active'])) {
            Response::error('This service is currently paused by administration.', 503);
        }
        ServiceVisibilityService::assertAllowedOrForbidden(
            $this->db,
            $user,
            'additional_services',
            (string)($serviceRow['category_code'] ?? 'additional_services'),
            $serviceKey
        );
        $requestedOptKey = trim((string)($body['type'] ?? ($body['slip_type'] ?? ($body['fields']['type'] ?? ($body['fields']['slip_type'] ?? '')))));
        if ($requestedOptKey !== '') {
            ServiceVisibilityService::assertAllowedOrForbidden(
                $this->db,
                $user,
                'additional_services',
                (string)($serviceRow['category_code'] ?? 'additional_services'),
                $serviceKey,
                $requestedOptKey
            );
        }

        // Field validation BEFORE wallet debit
        $rawFields = is_array($body['fields'] ?? null) ? $body['fields'] : $body;
        $formSchema = $this->decodeJsonColumn($serviceRow['form_schema'] ?? null, []);
        $requiredFieldKeys = $this->decodeJsonColumn($serviceRow['required_fields'] ?? null, []);
        $requiredDocsSchema = $this->decodeJsonColumn($serviceRow['required_documents'] ?? null, []);

        $effectiveSubmitProvider = strtolower(trim((string)(
            (\HambakTech\Services\AdminOpsContext::isActive() ? \HambakTech\Services\AdminOpsContext::getRequestedProviderId() : null)
            ?? ($serviceRow['provider_id'] ?? '2sureverify')
        )));
        $effectiveSubmitMode = ($effectiveSubmitProvider === 'hambak_manual')
            ? 'internal_manual'
            : (strtolower(trim((string)($serviceRow['fulfilment_mode'] ?? 'provider_async'))) === 'internal_manual'
                ? 'provider_async'
                : strtolower(trim((string)($serviceRow['fulfilment_mode'] ?? 'provider_async'))));
        if ($serviceKey === 'ipe_clearance') {
            if (empty($rawFields['ticket_id']) && !empty($rawFields['tracking_id'])) {
                $rawFields['ticket_id'] = $rawFields['tracking_id'];
            }
            if (empty($rawFields['tracking_id']) && !empty($rawFields['ticket_id'])) {
                $rawFields['tracking_id'] = $rawFields['ticket_id'];
            }
        }
        $submitSchemaAdapted = $this->applyProviderSchemaMetadata(
            $serviceKey,
            $effectiveSubmitProvider,
            $effectiveSubmitMode,
            $formSchema,
            $requiredFieldKeys,
            (float)($serviceRow['selling_price'] ?? 0),
            (float)($serviceRow['wholesale_cost'] ?? 0),
            $isAdmin
        );
        $formSchema = $submitSchemaAdapted['form_schema'];
        $requiredFieldKeys = $submitSchemaAdapted['required_fields'];

        $submittedFields = [];
        $visibleFieldKeys = [];

        foreach ($formSchema as $fDef) {
            if (!is_array($fDef) || empty($fDef['key'])) {
                continue;
            }
            $fk = (string)$fDef['key'];
            if (!$this->isFieldConditionMet($fDef, $rawFields)) {
                continue;
            }
            $visibleFieldKeys[$fk] = true;
            $val = isset($rawFields[$fk]) ? trim((string)$rawFields[$fk]) : '';
            if (!empty($fDef['required']) && $val === '') {
                Response::error(($fDef['label'] ?? $fk) . ' is required.', 422);
            }
            if ($val !== '') {
                if (in_array($fk, ['nin', 'father_nin', 'mother_nin'], true)) {
                    $digits = preg_replace('/\D/', '', $val) ?? '';
                    if (strlen($digits) !== 11) {
                        Response::error(($fDef['label'] ?? strtoupper($fk)) . ' must be exactly 11 digits.', 422);
                    }
                    $val = $digits;
                } elseif (in_array($fk, ['tracking_id', 'ticket_id'], true)) {
                    $valClean = preg_replace('/\s+/', '', $val) ?? '';
                    $trkMin = $effectiveSubmitProvider === 'thegreendome' ? 5 : 1;
                    $trkMax = $effectiveSubmitProvider === 'thegreendome' ? 60 : 20;
                    if (!preg_match('/^[A-Za-z0-9\-_]{' . $trkMin . ',' . $trkMax . '}$/', $valClean)) {
                        Response::error(($fDef['label'] ?? 'Tracking / Ticket ID') . " must be {$trkMin} to {$trkMax} alphanumeric characters.", 422);
                    }
                    $val = $valClean;
                } elseif ($fk === 'phone') {
                    $digits = preg_replace('/\D/', '', $val) ?? '';
                    if (strlen($digits) < 10 || strlen($digits) > 13) {
                        Response::error('Please enter a valid Nigerian phone number.', 422);
                    }
                    $val = $digits;
                } elseif ($fk === 'email' && !filter_var($val, FILTER_VALIDATE_EMAIL)) {
                    Response::error('Please provide a valid email address.', 422);
                } elseif (($fDef['type'] ?? '') === 'date') {
                    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $val)) {
                        Response::error(($fDef['label'] ?? 'Date') . ' must be in YYYY-MM-DD format.', 422);
                    }
                    $parts = explode('-', $val);
                    if (!checkdate((int)$parts[1], (int)$parts[2], (int)$parts[0]) || $val > date('Y-m-d')) {
                        Response::error(($fDef['label'] ?? 'Date') . ' must be a valid calendar date not in the future.', 422);
                    }
                } elseif (($fDef['type'] ?? '') === 'select' && !empty($fDef['options']) && is_array($fDef['options'])) {
                    $allowedOptions = array_map(static fn ($opt) => (string)($opt['value'] ?? ''), $fDef['options']);
                    if (!in_array($val, $allowedOptions, true)) {
                        Response::error('Invalid selection for ' . ($fDef['label'] ?? $fk) . '.', 422);
                    }
                }
                $submittedFields[$fk] = $val;
            }
        }

        // Normalize & persist selected slip type strictly for providers that support it (2SureVerify only; default: standard)
        if (in_array(strtolower(trim($serviceKey)), [
            'nin_personalization',
            'personalization',
            'nin_personalization_2',
            'personalization_2',
            'nin_express_personalization',
            'express_personalization',
            'expresspersonalization',
        ], true)) {
            if ($effectiveSubmitProvider === '2sureverify') {
                $chosenSlipType = strtolower(trim((string)($submittedFields['type'] ?? $rawFields['type'] ?? $rawFields['slip_type'] ?? 'standard')));
                if ($chosenSlipType === '') {
                    $chosenSlipType = 'standard';
                }
                if (!in_array($chosenSlipType, ['standard', 'info', 'premium'], true)) {
                    Response::error('Invalid personalisation slip type selected. Choose Standard, Information, or Premium.', 422);
                }
                $submittedFields['type'] = $chosenSlipType;
                $submittedFields['slip_type'] = $chosenSlipType;
            } else {
                // TheGreenDome only has a single fixed response format — never attach a fake slip_type
                unset($submittedFields['type'], $submittedFields['slip_type']);
            }
        }

        // Enforce conditional email for nin_delinking delinking mode
        if ($serviceKey === 'nin_delinking' && ($submittedFields['sub_type'] ?? '') === 'delinking' && empty($submittedFields['email'])) {
            Response::error('New Email Address is required when selecting NIN Delinking.', 422);
        }

        $schemaByKey = [];
        foreach ($formSchema as $fDef) {
            if (is_array($fDef) && !empty($fDef['key'])) {
                $schemaByKey[(string)$fDef['key']] = $fDef;
            }
        }
        foreach ($requiredFieldKeys as $rk) {
            $rkStr = (string)$rk;
            if (isset($schemaByKey[$rkStr]) && empty($visibleFieldKeys[$rkStr])) {
                continue;
            }
            if (!isset($submittedFields[$rkStr]) || trim((string)$submittedFields[$rkStr]) === '') {
                Response::error("Missing required field: {$rkStr}.", 422);
            }
        }

        $primaryIdRaw = (string)($submittedFields['nin'] ?? $submittedFields['tracking_id'] ?? $submittedFields['ticket_id'] ?? '');
        $maskedIdentifier = $primaryIdRaw !== '' ? $this->maskIdentifier($primaryIdRaw) : 'N/A';

        // Supporting documents ownership validation
        $docIds = [];
        $docKeyMap = [];
        if (is_array($body['document_ids'] ?? null)) {
            foreach ($body['document_ids'] as $k => $v) {
                if (is_string($v) && trim($v) !== '') {
                    $cleanId = trim($v);
                    $docIds[] = $cleanId;
                    if (is_string($k) && $k !== '') {
                        $docKeyMap[$cleanId] = preg_replace('/[^a-zA-Z0-9_-]/', '', $k) ?: 'supporting_doc';
                    }
                } elseif (is_array($v) && !empty($v['id'])) {
                    $cleanId = trim((string)$v['id']);
                    $docIds[] = $cleanId;
                    $docKeyMap[$cleanId] = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)($v['doc_key'] ?? 'supporting_doc')) ?: 'supporting_doc';
                }
            }
        }
        $docIds = array_values(array_unique(array_filter($docIds)));

        $attachedFiles = [];
        $storedDocsMeta = [];
        if (!empty($docIds)) {
            try {
                $docRows = ResultDocumentService::validateDocumentsForLinking(
                    $this->db,
                    (string)$user['id'],
                    $docIds,
                    'additional_service',
                    null,
                    true
                );
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
            }
            foreach ($docRows as $dr) {
                $filePath = (string)($dr['_resolved_path'] ?? '');
                $dKey = $docKeyMap[$dr['id']] ?? str_replace('additional_', '', (string)$dr['document_type']);
                $attachedFiles[$dKey] = [
                    'id' => $dr['id'],
                    'doc_key' => $dKey,
                    'original_name' => $dr['original_name'],
                    'mime_type' => $dr['mime_type'],
                    'file_path' => $filePath,
                    'file_url' => '/api/additional-services/document/' . $dr['id'],
                ];
                $storedDocsMeta[] = [
                    'id' => $dr['id'],
                    'doc_key' => $dKey,
                    'original_name' => $dr['original_name'],
                    'mime_type' => $dr['mime_type'],
                    'file_size' => (int)($dr['file_size'] ?? 0),
                    'file_url' => '/api/additional-services/document/' . $dr['id'],
                ];
            }
        }

        $uploadedDocKeys = array_column($storedDocsMeta, 'doc_key');
        foreach ($requiredDocsSchema as $reqDoc) {
            if (!empty($reqDoc['required'])) {
                $rKey = (string)($reqDoc['key'] ?? '');
                if ($rKey !== '' && !in_array($rKey, $uploadedDocKeys, true)) {
                    Response::error('Please upload required supporting document: ' . ($reqDoc['label'] ?? $rKey), 422);
                }
            }
        }

        $userRow = $this->db->fetchOne(
            'SELECT id, email, full_name, status, kyc_level, tier, transaction_pin_hash FROM users WHERE id = :id LIMIT 1',
            ['id' => $user['id']]
        );
        if (!$userRow || ($userRow['status'] ?? 'active') !== 'active') {
            Response::forbidden('Your account is currently not permitted to submit service requests.');
        }

        (new PinSecurityService($this->db))->requireValidPin($userRow, $body, 'identity_modification', $serviceKey);

        $customerPrice = (float)$serviceRow['selling_price'];
        $expectedWholesale = (float)$serviceRow['wholesale_cost'];
        $opsProviderOverride = \HambakTech\Services\AdminOpsContext::isActive()
            ? \HambakTech\Services\AdminOpsContext::getRequestedProviderId()
            : null;
        if (\HambakTech\Services\AdminOpsContext::isActive()) {
            $customerPrice = \HambakTech\Services\AdminOpsContext::requireUnitCost($serviceKey, $opsProviderOverride);
            $costSpec = \HambakTech\Services\AdminOpsContext::getCostSpec() ?? [];
            $expectedWholesale = round((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? $customerPrice), 2);
        } elseif ($serviceKey === 'ipe_clearance') {
            $ipeSub = strtolower(trim((string)($submittedFields['sub_type'] ?? $rawFields['sub_type'] ?? 'normal')));
            if ($ipeSub === '') {
                $ipeSub = 'normal';
            }
            $submittedFields['sub_type'] = $ipeSub;
            $ipeResolved = $this->resolveActiveIpeSubtypePrice($ipeSub, $customerPrice, $expectedWholesale);
            if ($ipeResolved === null) {
                Response::error('This IPE clearance category is currently unavailable. No funds were charged. Please try again shortly or contact HAMBAK Support.', 503);
            }
            $customerPrice = $ipeResolved['selling_price'];
            $expectedWholesale = $ipeResolved['wholesale_cost'];
            if ($ipeResolved['selling_price'] < $ipeResolved['wholesale_cost']) {
                \HambakTech\Services\DiagnosticErrorService::record([
                    'user_id' => (string)$user['id'],
                    'service_key' => 'ipe_clearance',
                    'provider_id' => $ipeSub === 'normal' ? 'thegreendome' : '2sureverify',
                    'http_status' => 503,
                    'error_code' => 'MARGIN_SAFEGUARD_BLOCKED',
                    'failure_origin' => 'configuration',
                    'request_outcome' => 'failed',
                    'debit_status' => 'not_debited',
                    'refund_status' => 'none',
                    'final_outcome' => 'blocked_pre_debit',
                    'original_error' => "IPE subtype {$ipeSub} retail ₦{$customerPrice} < wholesale ₦{$expectedWholesale}",
                    'severity' => 'critical',
                ], $this->db);
                Response::error('This IPE clearance category is temporarily unavailable. No funds were charged.', 503);
            }
        }
        if ($customerPrice <= 0) {
            Response::error('Service pricing is not yet configured. Please contact support.', 422);
        }

        // Unified Routing Check BEFORE touching wallet
        $routerService = new FulfilmentRouterService($this->db);
        $route = $routerService->resolveRoute($serviceKey, $opsProviderOverride);
        if (!$route) {
            Response::error(Security::ERR_NO_SUPPORTED_PROVIDER, 503);
        }

        $routingDecision = null;
        $isManualRoute = (($route['fulfilment_mode'] ?? '') === 'internal_manual');
        if ($isManualRoute) {
            $check = $routerService->canRouteManual($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('AdditionalServiceRouting', (string)($check['reason'] ?? 'Manual routing rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? Security::ERR_SERVICE_UNAVAILABLE), (int)($check['code'] ?? 503));
            }
        } else {
            // Option-aware intelligent routing (subtype, live balance, margin safeguard) before wallet debit
            if ($opsProviderOverride === null && !in_array($serviceKey, ['nin_express_personalization', 'express_personalization', 'expresspersonalization'], true)) {
                $routingDecision = \HambakTech\Services\IntelligentRoutingService::evaluateOptionRouting(
                    $this->db,
                    $serviceKey,
                    'additional_services',
                    $submittedFields,
                    (float)$customerPrice,
                    false,
                    (string)($route['provider_id'] ?? null),
                    true
                );
                if (empty($routingDecision['ok'])) {
                    \HambakTech\Services\IntelligentRoutingService::recordDecision(
                        $this->db,
                        $routingDecision,
                        null,
                        'blocked_pre_debit',
                        (string)($routingDecision['error_code'] ?? 'NO_ELIGIBLE_PROVIDER'),
                        'Pre-debit intelligent routing blocked request before charging wallet.'
                    );
                    \HambakTech\Services\IntelligentRoutingService::notifyAdminRoutingIssue(
                        $this->db,
                        $routingDecision,
                        "Additional service routing blocked ({$serviceKey})",
                        (string)($routingDecision['error_code'] ?? 'NO_ELIGIBLE_PROVIDER')
                    );
                    $httpStatus = ($routingDecision['error_code'] ?? '') === 'OPTION_UNSUPPORTED' ? 422 : 503;
                    Response::error(
                        (string)($routingDecision['customer_message'] ?? \HambakTech\Services\IntelligentRoutingService::SAFE_MSG_NOT_CHARGED),
                        $httpStatus
                    );
                }
                if (!empty($routingDecision['selected_provider'])) {
                    $selPid = (string)$routingDecision['selected_provider'];
                    if (strtolower($selPid) !== strtolower((string)($route['provider_id'] ?? ''))) {
                        $switchedRoute = $routerService->resolveRoute($serviceKey, $selPid);
                        if ($switchedRoute) {
                            $route = $switchedRoute;
                        }
                    }
                    if (!empty($routingDecision['resolved_wholesale_cost']) && (float)$routingDecision['resolved_wholesale_cost'] > 0) {
                        $expectedWholesale = (float)$routingDecision['resolved_wholesale_cost'];
                    }
                }
            }
            $check = $routerService->canDispatchExternal($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('AdditionalServiceRouting', (string)($check['reason'] ?? 'External dispatch rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? Security::ERR_SERVICE_UNAVAILABLE), (int)($check['code'] ?? 503));
            }
        }

        $orderMeta = $routerService->buildOrderRoutingMetadata($route);

        $isRefundable = array_key_exists('is_refundable', $serviceRow)
            ? (int)(bool)(int)$serviceRow['is_refundable']
            : (int)(bool)($mappingSpec['is_refundable'] ?? true);

        $requestId = Security::generateUuid();
        $requestNumber = 'ADD-' . strtoupper(substr(preg_replace('/[^A-Za-z]/', '', $serviceKey), 0, 4)) . '-' . date('ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $paymentRef = $idempKeyNorm !== null
            ? 'ADDPAY_' . strtoupper(substr(hash('sha256', (string)$user['id'] . '|add|' . $idempKeyNorm), 0, 12))
            : 'ADDPAY_' . date('YmdHis') . '_' . strtoupper(bin2hex(random_bytes(4)));
        $txIdempKey = $idempKeyNorm !== null
            ? 'add:' . hash('sha256', (string)$user['id'] . '|' . $idempKeyNorm)
            : null;
        $etaText = (string)(!empty($serviceRow['estimated_turnaround']) ? $serviceRow['estimated_turnaround'] : '24 – 72 Hours');
        $providerId = strtolower(trim((string)$orderMeta['provider_id']));
        $providerSpec = $this->getMappingSpec($serviceKey, $providerId) ?? $mappingSpec;
        $orderEp = trim((string)($orderMeta['endpoint'] ?? ''));
        if ($orderEp !== '' && ($providerId !== 'thegreendome' || !str_contains(strtolower($orderEp), '/api/v1/'))) {
            $endpoint = $orderEp;
        } else {
            $endpoint = (string)($providerSpec['endpoint'] ?? $mappingSpec['endpoint']);
        }
        $persistedCost = $isManualRoute ? (float)$orderMeta['internal_fulfilment_cost'] : $expectedWholesale;
        $initialProfit = max(0.0, round($customerPrice - $persistedCost, 2));

        $pricingSafeguard = new \HambakTech\Services\PricingSafeguardService($this->db);
        $sgEval = $pricingSafeguard->enforceOrRespond([
            'service_domain' => 'service_catalogue',
            'service_key' => (string)$serviceKey,
            'service_name' => (string)($serviceRow['name'] ?? $serviceKey),
            'provider_id' => $providerId,
            'fulfilment_mode' => $isManualRoute ? 'internal_manual' : (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
            'is_active' => true,
            'customer_price' => (float)$customerPrice,
            'provider_cost' => (float)$expectedWholesale,
            'internal_fulfilment_cost' => (float)($orderMeta['internal_fulfilment_cost'] ?? $serviceRow['internal_fulfilment_cost'] ?? 0),
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        try {
            $debitResult = $this->db->withTransaction(function (Database $db) use (
                $user,
                $customerPrice,
                $paymentRef,
                $txIdempKey,
                $serviceRow,
                $maskedIdentifier,
                $requestNumber,
                $requestId,
                $serviceKey,
                $submittedFields,
                $storedDocsMeta,
                $docIds,
                $isManualRoute,
                $expectedWholesale,
                $initialProfit,
                $isRefundable,
                $providerId,
                $endpoint,
                $idempKeyNorm,
                $etaText,
                $orderMeta
            ) {
                if ($idempKeyNorm !== null) {
                    $lockedExisting = $db->fetchOne(
                        'SELECT * FROM modification_requests WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                        ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                    );
                    if ($lockedExisting) {
                        return ['existing_record' => $lockedExisting];
                    }
                }

                $debitRes = $this->walletService->debit(
                    (string)$user['id'],
                    $customerPrice,
                    'additional_services',
                    $paymentRef,
                    "{$serviceRow['name']} ({$maskedIdentifier}) [{$requestNumber}]",
                    'internal',
                    [
                        'modification_request_id' => $requestId,
                        'request_number' => $requestNumber,
                        'service_key' => $serviceKey,
                        'identity_type' => 'ADDITIONAL',
                        'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                    ],
                    $txIdempKey
                );

                try {
                    $db->execute(
                        'INSERT INTO modification_requests
                         (id, request_number, user_id, identity_type, service_key, service_name, masked_identifier, submitted_fields, supporting_documents,
                          customer_price, provider_cost, internal_fulfilment_cost, profit, is_refundable, provider_id, endpoint,
                          fulfilment_mode, routing_snapshot, sla_due_at,
                          payment_reference, idempotency_key, estimated_completion_text, status, created_at)
                         VALUES
                         (:id, :rno, :uid, "ADDITIONAL", :sk, :snm, :mid, :sfields, :sdocs,
                          :cprice, :pcost, :icost, :profit, :iref, :pid, :ep,
                          :fmode, :rsnap, :sladue,
                          :pref, :ikey, :eta, "pending", NOW())',
                        [
                            'id' => $requestId,
                            'rno' => $requestNumber,
                            'uid' => $user['id'],
                            'sk' => $serviceKey,
                            'snm' => $serviceRow['name'],
                            'mid' => $maskedIdentifier,
                            'sfields' => json_encode($submittedFields),
                            'sdocs' => json_encode($storedDocsMeta),
                            'cprice' => $customerPrice,
                            'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                            'icost' => $orderMeta['internal_fulfilment_cost'],
                            'profit' => $initialProfit,
                            'iref' => $isRefundable,
                            'pid' => $providerId,
                            'ep' => $endpoint,
                            'fmode' => $orderMeta['fulfilment_mode'],
                            'rsnap' => $orderMeta['routing_snapshot_json'],
                            'sladue' => $orderMeta['sla_due_at'],
                            'pref' => $paymentRef,
                            'ikey' => $idempKeyNorm,
                            'eta' => $etaText,
                        ]
                    );
                } catch (Throwable $insEx) {
                    $isDup = ($insEx instanceof \PDOException && ((string)$insEx->getCode() === '23000' || (int)($insEx->errorInfo[1] ?? 0) === 1062))
                        || str_contains(strtolower($insEx->getMessage()), 'duplicate entry');
                    if ($isDup) {
                        throw $insEx;
                    }
                    $db->execute(
                        'INSERT INTO modification_requests
                         (id, request_number, user_id, identity_type, service_key, service_name, masked_identifier, submitted_fields, supporting_documents,
                          customer_price, provider_cost, profit, is_refundable, provider_id, endpoint, payment_reference, idempotency_key, estimated_completion_text, status, created_at)
                         VALUES
                         (:id, :rno, :uid, "ADDITIONAL", :sk, :snm, :mid, :sfields, :sdocs,
                          :cprice, :pcost, :profit, :iref, :pid, :ep, :pref, :ikey, :eta, "pending", NOW())',
                        [
                            'id' => $requestId,
                            'rno' => $requestNumber,
                            'uid' => $user['id'],
                            'sk' => $serviceKey,
                            'snm' => $serviceRow['name'],
                            'mid' => $maskedIdentifier,
                            'sfields' => json_encode($submittedFields),
                            'sdocs' => json_encode($storedDocsMeta),
                            'cprice' => $customerPrice,
                            'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                            'profit' => $initialProfit,
                            'iref' => $isRefundable,
                            'pid' => $providerId,
                            'ep' => $endpoint,
                            'pref' => $paymentRef,
                            'ikey' => $idempKeyNorm,
                            'eta' => $etaText,
                        ]
                    );
                }

                if (!empty($docIds)) {
                    ResultDocumentService::linkUploadedDocuments($db, (string)$user['id'], $docIds, 'additional_service', $requestId, true);
                }

                return $debitRes;
            });
        } catch (\RuntimeException $e) {
            if ((int)$e->getCode() === 409) {
                Response::error($e->getMessage(), 409);
            }
            if (str_contains($e->getMessage(), 'already linked')) {
                Response::error($e->getMessage(), 409);
            }
            if (\HambakTech\Services\AdminOpsContext::isActive() && in_array((int)$e->getCode(), [402, 503], true)) {
                Response::error($e->getMessage(), (int)$e->getCode());
            }
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 500;
            Response::error($errMsg, $status);
        } catch (Throwable $e) {
            $isDupRace = $idempKeyNorm !== null && (
                ($e instanceof \PDOException && ((string)$e->getCode() === '23000' || (int)($e->errorInfo[1] ?? 0) === 1062))
                || str_contains(strtolower($e->getMessage()), 'duplicate entry')
            );
            if ($isDupRace) {
                $existingIdemp = $this->db->fetchOne(
                    'SELECT * FROM modification_requests WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1',
                    ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                );
                if ($existingIdemp) {
                    $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
                    Response::success([
                        'idempotent_replay' => true,
                        'request' => $this->formatRequestRow($existingIdemp, $isAdmin),
                        'balance_after' => $bal,
                    ], 'Service order already submitted.');
                    return;
                }
            }
            if (\HambakTech\Services\AdminOpsContext::isActive() && in_array((int)$e->getCode(), [402, 503], true)) {
                Response::error($e->getMessage(), (int)$e->getCode());
            }
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 500;
            Response::error($errMsg, $status);
        }

        if (!empty($debitResult['existing_record'])) {
            $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
            Response::success([
                'idempotent_replay' => true,
                'request' => $this->formatRequestRow($debitResult['existing_record'], $isAdmin),
                'balance_after' => $bal,
            ], 'Service order already submitted.');
            return;
        }

        // Internal Manual Path: Queue directly for HAMBAK MANUAL desk without calling external APIs
        if ($isManualRoute) {
            $this->appendStatusHistory(
                $requestId,
                null,
                'pending',
                'customer',
                (string)$user['id'],
                'Request submitted for manual processing',
                true
            );

            FootprintService::record([
                'user_id' => $user['id'],
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => 'ADDITIONAL_SERVICE_MANUAL_SUBMITTED',
                'service_type' => $serviceKey,
                'reference' => $requestNumber,
                'provider' => 'hambak_manual',
                'status' => 'pending',
                'amount' => $customerPrice,
                'metadata' => [
                    'payment_reference' => $paymentRef,
                    'fulfilment_mode' => 'internal_manual',
                    'sla_due_at' => $orderMeta['sla_due_at'],
                    'is_refundable' => (bool)$isRefundable,
                ],
            ]);

            try {
                \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('modification_requests', (string)$requestId);
            } catch (Throwable) {
            }

            $this->notifyCustomer(
                (string)$user['id'],
                "{$serviceRow['name']} Queued",
                "Your {$serviceRow['name']} request ({$requestNumber}) has been received by our internal fulfilment desk. Estimated turnaround: {$etaText}.",
                'info',
                $requestNumber,
                ['request_number' => $requestNumber, 'status' => 'pending', 'service_name' => $serviceRow['name'], 'record_id' => $requestId, 'event' => 'application_received']
            );

            $savedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $requestId]);
            Response::success([
                'request' => $savedRow ? $this->formatRequestRow($savedRow, $isAdmin) : null,
                'pending' => true,
                'status' => 'pending',
                'fulfilment_mode' => 'internal_manual',
                'sla_due_at' => $orderMeta['sla_due_at'],
                'balance_after' => $debitResult['balance_after'] ?? null,
                'newBalance' => $debitResult['balance_after'] ?? null,
                'payment_reference' => $paymentRef,
            ], "{$serviceRow['name']} queued with our fulfilment desk. Track live status updates below.");
            return;
        }

        // Dispatch to 2SureVerify official endpoint
        if (!$routerService->acquireDispatchLock('modification_requests', $requestId)) {
            $savedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $requestId]);
            Response::success([
                'request' => $savedRow ? $this->formatRequestRow($savedRow, $isAdmin) : null,
                'pending' => true,
                'dispatch_locked' => true,
                'status' => $savedRow['status'] ?? 'pending',
                'balance_after' => $debitResult['balance_after'] ?? null,
                'newBalance' => $debitResult['balance_after'] ?? null,
                'payment_reference' => $paymentRef,
            ], 'Service request recorded and awaiting upstream dispatch.');
            return;
        }
        $allowProviderFailover = !(\HambakTech\Services\AdminOpsContext::isActive() && \HambakTech\Services\AdminOpsContext::getRequestedProviderId() !== null);
        $dispatchPlan = ($allowProviderFailover && is_array($routingDecision) && !empty($routingDecision['eligible_details']))
            ? $routingDecision
            : [
                'service_key' => $serviceKey,
                'primary_provider' => $providerId,
                'selected_provider' => $providerId,
                'customer_price' => (float)$customerPrice,
                'resolved_wholesale_cost' => (float)$expectedWholesale,
                'eligible_details' => [[
                    'provider_id' => $providerId,
                    'endpoint' => $endpoint,
                    'wholesale_cost' => (float)$expectedWholesale,
                ]],
            ];

        $execRes = \HambakTech\Services\IntelligentRoutingService::executeWithFailover(
            $this->db,
            $dispatchPlan,
            $paymentRef,
            function (string $candPid, array $cand, string $attemptRef) use ($serviceKey, $submittedFields, $attachedFiles, $endpoint, $pricingSafeguard, $serviceRow, $orderMeta, $customerPrice, $user, $expectedWholesale): array {
                $candEp = trim((string)($cand['endpoint'] ?? '')) ?: $endpoint;
                $candSpec = $this->getMappingSpec($serviceKey, $candPid);
                if ($candSpec && !empty($candSpec['endpoint']) && ($candPid !== 'thegreendome' || !str_contains(strtolower($candEp), '/api/v1/'))) {
                    $candEp = (string)$candSpec['endpoint'];
                }
                $candWc = (float)($cand['wholesale_cost'] ?? $expectedWholesale);
                if ($candWc > 0) {
                    $sg = $pricingSafeguard->evaluate([
                        'service_domain' => 'service_catalogue',
                        'service_key' => (string)$serviceKey,
                        'service_name' => (string)($serviceRow['name'] ?? $serviceKey),
                        'provider_id' => $candPid,
                        'fulfilment_mode' => (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
                        'is_active' => true,
                        'customer_price' => (float)$customerPrice,
                        'provider_cost' => $candWc,
                        'internal_fulfilment_cost' => 0.0,
                        'user_id' => (string)$user['id'],
                        'include_referral_commission' => true,
                    ]);
                    if (empty($sg['allowed'])) {
                        return [
                            'success' => false,
                            'pending' => false,
                            'accepted' => false,
                            'pre_acceptance_failure' => true,
                            'code' => 422,
                            'message' => 'Pricing safeguard blocked fallback candidate.',
                        ];
                    }
                }
                $candAdapter = $this->resolveAdapter($candPid);
                return $candAdapter->submitAdditionalService(
                    $serviceKey,
                    array_merge($submittedFields, ['reference' => $attemptRef]),
                    $attachedFiles,
                    $candEp
                );
            },
            'AdditionalServiceSubmit:' . $serviceKey
        );

        $providerId = (string)$execRes['provider_id'];
        $endpoint = (string)($execRes['endpoint'] ?: $endpoint);
        $expectedWholesale = (float)($execRes['expected_wholesale'] ?: $expectedWholesale);
        $providerRes = (array)$execRes['provider_res'];
        $failoverTrace = (array)$execRes['failover_trace'];
        $adapter = $this->resolveAdapter($providerId);

        $isUncertain = !empty($providerRes['uncertain_outcome']);
        $routerService->releaseDispatchLock(
            'modification_requests',
            $requestId,
            (!$isUncertain && empty($providerRes['success']) && empty($providerRes['pending']))
                ? (string)($providerRes['message'] ?? '')
                : null
        );

        $provRef = (string)($providerRes['reference'] ?? $paymentRef);
        $provTxId = !empty($providerRes['provider_transaction_id']) ? (string)$providerRes['provider_transaction_id'] : null;
        $costInfo = ProviderCostExtractor::extract($providerId, $providerRes, $expectedWholesale, $customerPrice, $orderMeta);
        $actualCost = $isUncertain ? 0.0 : (float)$costInfo['external_provider_cost'];
        $actualProfit = $isUncertain ? 0.0 : (float)$costInfo['hambak_margin'];
        $provMsgRaw = (string)($providerRes['message'] ?? '');
        $provMsg = ($isUncertain || ($provMsgRaw !== '' && Security::isInternalErrorMessage($provMsgRaw)))
            ? Security::ERR_COMM_UNKNOWN
            : $provMsgRaw;
        $provRefunded = $providerRes['provider_refunded'] ?? null;
        $rawForHistory = $providerRes['raw'] ?? $providerRes;
        if (!is_array($rawForHistory)) {
            $rawForHistory = ['raw_value' => (string)$rawForHistory];
        }
        if ($isUncertain) {
            $rawForHistory['_uncertain_outcome'] = true;
            if (!empty($providerRes['diagnostic_message'])) {
                $rawForHistory['_diagnostic_message'] = (string)$providerRes['diagnostic_message'];
            }
        }
        if (!empty($failoverTrace)) {
            $rawForHistory['_failover_trace'] = $failoverTrace;
        }
        $sanitizedInitResp = ProviderResponseSanitizer::appendEventHistory(
            null,
            $isUncertain ? 'initial_submit_uncertain' : 'initial_submit',
            $rawForHistory,
            $isUncertain ? 'unknown_pending_reconciliation' : (string)($providerRes['provider_status'] ?? $providerRes['status'] ?? 'pending')
        );

        if (!empty($providerRes['pending']) || !empty($providerRes['success']) || $isUncertain) {
            if ($isUncertain) {
                $newStatus = 'pending';
                $provStatus = 'unknown_pending_reconciliation';
            } else {
                $normSubmit = StatusNormalizationService::normalizeFromProvider(
                    (string)($providerRes['status'] ?? $providerRes['provider_status'] ?? 'pending'),
                    ['pending' => !empty($providerRes['pending'])]
                );
                $newStatus = in_array($normSubmit, ['completed', 'processing', 'pending'], true) ? $normSubmit : 'pending';
                $provStatus = (string)($providerRes['provider_status'] ?? $newStatus);
            }

            $this->db->execute(
                'UPDATE modification_requests
                 SET provider_id = :pid,
                     endpoint = :ep,
                     provider_reference = :pr,
                     provider_transaction_id = COALESCE(:ptx, provider_transaction_id),
                     provider_status = :pst,
                     provider_remarks = :prem,
                     provider_response = :pres,
                     provider_cost = :pcost,
                     profit = :profit,
                     status = :st,
                     completed_at = CASE WHEN :st2 = "completed" THEN NOW() ELSE completed_at END,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'pid' => $providerId,
                    'ep' => $endpoint,
                    'pr' => $provRef,
                    'ptx' => $provTxId,
                    'pst' => $provStatus,
                    'prem' => $provMsg,
                    'pres' => $sanitizedInitResp,
                    'pcost' => $actualCost,
                    'profit' => $actualProfit,
                    'st' => $newStatus,
                    'st2' => $newStatus,
                    'id' => $requestId,
                ]
            );

            if ($providerId === 'thegreendome' && ExpressSlipChainService::isExpressServiceKey($serviceKey)) {
                $initOrderRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $requestId]);
                if ($initOrderRow) {
                    $selectedExpressSlip = ExpressSlipChainService::normalizeSlipType(
                        (string)($submittedFields['type'] ?? $submittedFields['slip_type'] ?? $rawFields['type'] ?? $rawFields['slip_type'] ?? ExpressSlipChainService::DEFAULT_SLIP_TYPE)
                    );
                    $execCtx = \HambakTech\Services\AdminOpsContext::isActive() ? 'ADMIN_INTERNAL' : 'CUSTOMER';
                    ExpressSlipChainService::registerPendingOrder($this->db, $initOrderRow, $selectedExpressSlip, $execCtx);
                }
            }

            if ($newStatus === 'completed') {
                $freshForDoc = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $requestId]);
                if ($freshForDoc) {
                    ResultDocumentService::syncFromProviderPayload($this->db, 'modification', $freshForDoc, $providerRes, $adapter->getAuthHeaders());
                    if ($providerId === 'thegreendome' && ExpressSlipChainService::isExpressServiceKey($serviceKey)) {
                        ExpressSlipChainService::fulfilAfterPrimaryCompletion($this->db, $freshForDoc, $providerRes, false);
                    }
                }
            }

            $this->appendStatusHistory(
                $requestId,
                null,
                $newStatus,
                'customer',
                (string)$user['id'],
                $newStatus === 'completed' ? 'Submitted and completed immediately' : 'Submitted to verification gateway queue',
                true
            );

            FootprintService::record([
                'user_id' => $user['id'],
                'user_email' => $user['email'] ?? null,
                'user_name' => $user['full_name'] ?? null,
                'category' => 'service',
                'action' => 'ADDITIONAL_SERVICE_SUBMITTED',
                'service_type' => $serviceKey,
                'reference' => $requestNumber,
                'provider' => $providerId,
                'status' => $newStatus,
                'amount' => $customerPrice,
                'metadata' => [
                    'payment_reference' => $paymentRef,
                    'provider_reference' => $provRef,
                    'provider_transaction_id' => $provTxId,
                    'is_refundable' => (bool)$isRefundable,
                    'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                ],
            ]);

            try {
                \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('modification_requests', (string)$requestId);
            } catch (Throwable) {
            }

            $savedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $requestId]);

            $this->notifyCustomer(
                (string)$user['id'],
                $newStatus === 'completed' ? "{$serviceRow['name']} Completed" : "{$serviceRow['name']} Submitted",
                $newStatus === 'completed'
                    ? "Your {$serviceRow['name']} request ({$requestNumber}) has been completed immediately." . (!empty($savedRow['result_document_id']) ? ' View details and official slip in your request tracker.' : '')
                    : "Your {$serviceRow['name']} request ({$requestNumber}) has been queued for processing. Estimated turnaround: {$etaText}.",
                $newStatus === 'completed' ? 'success' : 'info',
                $requestNumber,
                [
                    'request_number' => $requestNumber,
                    'status' => $newStatus,
                    'service_name' => $serviceRow['name'],
                    'record_id' => $requestId,
                    'record' => $savedRow ?: null,
                    'document_id' => $savedRow['result_document_id'] ?? null,
                    'event' => $newStatus === 'completed' ? 'application_completed' : 'application_received',
                ]
            );

            if ($newStatus === 'completed') {
                try {
                    (new ReferralEngineService($this->db))->recordQualifyingTransaction([
                        'user_id' => (string)$user['id'],
                        'service_category' => 'additional_services',
                        'service_key' => $serviceKey,
                        'source_reference' => $paymentRef,
                        'gross_amount' => $customerPrice,
                        'wholesale_cost' => $actualCost,
                        'gateway_fee' => 0.0,
                    ]);
                } catch (Throwable) {
                }
            }

            $submitPayload = [
                'request' => $savedRow ? $this->formatRequestRow($savedRow, $isAdmin) : null,
                'pending' => $newStatus !== 'completed',
                'status' => $newStatus,
                'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                'sla_due_at' => $orderMeta['sla_due_at'],
                'balance_after' => $debitResult['balance_after'] ?? null,
                'newBalance' => $debitResult['balance_after'] ?? null,
                'payment_reference' => $paymentRef,
            ];
            if ($isAdmin) {
                $submitPayload['provider_reference'] = $provRef;
                $submitPayload['provider_transaction_id'] = $provTxId;
            }

            Response::success($submitPayload, $newStatus === 'completed'
                ? "{$serviceRow['name']} completed successfully."
                : ($isUncertain
                    ? Security::ERR_COMM_UNKNOWN
                    : "{$serviceRow['name']} submitted for processing. Track live status updates below."));
        }

        // Immediate failure: if provider NEVER accepted/charged ($accepted === false), ALWAYS refund safely.
        // When upstream accepted/charged the attempt, enforce strict local is_refundable=1 before auto-refunding customer wallet.
        $wasAccepted = !empty($providerRes['accepted']);
        $shouldRefund = !$wasAccepted || ($isRefundable === 1);

        if ($shouldRefund) {
            $refundRes = $this->issueSingleAtomicRefund(
                $requestId,
                $provMsg ?: 'Service submission rejected by provider.',
                null,
                'refunded'
            );
            $refundConfirmed = !empty($refundRes['refunded']);
            $finalSt = $refundConfirmed ? 'refunded' : 'failed';

            $this->appendStatusHistory(
                $requestId,
                'pending',
                $finalSt,
                'provider',
                null,
                $refundConfirmed ? 'Rejected by provider and refunded automatically' : 'Rejected by provider; refund pending',
                true
            );

            $this->notifyCustomer(
                (string)$user['id'],
                $refundConfirmed ? "{$serviceRow['name']} Failed & Refunded" : "{$serviceRow['name']} Failed",
                $refundConfirmed
                    ? "Your {$serviceRow['name']} request ({$requestNumber}) could not be completed. Your wallet has been refunded."
                    : "Your {$serviceRow['name']} request ({$requestNumber}) could not be completed. Your refund is being processed.",
                'warning',
                $requestNumber,
                ['request_number' => $requestNumber, 'status' => $finalSt, 'service_name' => $serviceRow['name'], 'record_id' => $requestId]
            );

            \HambakTech\Services\DiagnosticErrorService::record([
                'reference' => $requestNumber,
                'user_id' => (string)$user['id'],
                'service_key' => $serviceKey,
                'provider_id' => $providerId,
                'endpoint_path' => $endpoint,
                'http_status' => 502,
                'error_code' => $refundConfirmed ? 'FAILED_REFUNDED' : 'FAILED_REFUND_PENDING',
                'request_outcome' => 'failed',
                'debit_status' => 'debited',
                'refund_status' => $refundConfirmed ? 'refunded' : 'refund_pending',
                'final_outcome' => $finalSt,
                'original_error' => $provMsgRaw ?: ($provMsg ?: 'Service submission rejected.'),
                'redacted_provider_response' => $rawForHistory,
                'failover_trace' => $failoverTrace,
                'providers_attempted' => array_column($failoverTrace, 'provider_id') ?: [$providerId],
                'severity' => 'error',
            ], $this->db);

            Response::error(
                $refundConfirmed ? Security::ERR_TXN_REFUNDED : Security::ERR_TXN_REFUND_PENDING,
                502,
                [
                    'refunded' => $refundConfirmed,
                    'refund_pending' => !$refundConfirmed,
                    'refund_reference' => $refundRes['refund_reference'] ?? null,
                    'balance_after' => $refundRes['balance_after'] ?? null,
                    'request_number' => $requestNumber,
                ]
            );
        }

        // Accepted by upstream + Non-refundable rule
        $this->db->execute(
            'UPDATE modification_requests
             SET provider_reference = :pr,
                 provider_transaction_id = COALESCE(:ptx, provider_transaction_id),
                 provider_status = "failed",
                 provider_refunded = :pref,
                 provider_remarks = :prem,
                 provider_response = :pres,
                 status = "failed",
                 updated_at = NOW()
             WHERE id = :id',
            [
                'pr' => $provRef,
                'ptx' => $provTxId,
                'pref' => $provRefunded !== null ? ($provRefunded ? 1 : 0) : 0,
                'prem' => $provMsg ?: 'Failed upstream (Non-refundable service)',
                'pres' => $sanitizedInitResp,
                'id' => $requestId,
            ]
        );
        $this->appendStatusHistory(
            $requestId,
            'pending',
            'failed',
            'provider',
            null,
            'Provider processed attempt and returned failed (Non-refundable service)',
            true
        );
        $this->notifyCustomer(
            (string)$user['id'],
            "{$serviceRow['name']} Failed",
            "Your {$serviceRow['name']} request ({$requestNumber}) failed after submission. Per service terms, {$serviceRow['name']} fees are non-refundable once processed.",
            'warning',
            $requestNumber,
            ['request_number' => $requestNumber, 'status' => 'failed', 'service_name' => $serviceRow['name'], 'record_id' => $requestId]
        );
        \HambakTech\Services\DiagnosticErrorService::record([
            'reference' => $requestNumber,
            'user_id' => (string)$user['id'],
            'service_key' => $serviceKey,
            'provider_id' => $providerId,
            'endpoint_path' => $endpoint,
            'http_status' => 422,
            'error_code' => 'FAILED_NON_REFUNDABLE',
            'request_outcome' => 'failed',
            'debit_status' => 'debited',
            'refund_status' => 'non_refundable',
            'final_outcome' => 'failed',
            'original_error' => $provMsgRaw ?: ($provMsg ?: 'Failed upstream (Non-refundable service)'),
            'redacted_provider_response' => $rawForHistory,
            'failover_trace' => $failoverTrace,
            'providers_attempted' => array_column($failoverTrace, 'provider_id') ?: [$providerId],
            'severity' => 'error',
        ], $this->db);

        Response::error(
            'Submission failed after processing. This service is non-refundable once submitted.',
            422,
            [
                'refunded' => false,
                'is_refundable' => false,
                'request_number' => $requestNumber,
            ]
        );
    }

    /**
     * GET /api/additional-services/history
     */
    public function history(Request $request): void
    {
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $status = strtolower(trim((string)$request->query('status', 'all')));
        $serviceKey = trim((string)$request->query('service_key', 'all'));
        $search = trim((string)$request->query('search', ''));
        $limit = min(500, max(1, (int)$request->query('limit', 40)));

        $where = 'WHERE user_id = :uid AND identity_type = "ADDITIONAL" ';
        $params = ['uid' => $user['id']];

        if ($status !== '' && $status !== 'all') {
            $where .= 'AND status = :st ';
            $params['st'] = $status;
        }
        if ($serviceKey !== '' && $serviceKey !== 'all') {
            $where .= 'AND service_key = :sk ';
            $params['sk'] = $serviceKey;
        }
        if ($search !== '') {
            $where .= 'AND (request_number LIKE :q1 OR service_name LIKE :q2 OR masked_identifier LIKE :q3 OR payment_reference LIKE :q4) ';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
        }

        $idRows = $this->db->fetchAll(
            "SELECT id FROM modification_requests {$where} ORDER BY created_at DESC LIMIT " . (int)$limit,
            $params
        );

        $rows = [];
        if (!empty($idRows)) {
            $ids = array_column($idRows, 'id');
            $phs = [];
            $idParams = [];
            foreach ($ids as $idx => $id) {
                $ph = ':aid_' . $idx;
                $phs[] = $ph;
                $idParams['aid_' . $idx] = $id;
            }
            $rows = $this->db->fetchAll(
                'SELECT * FROM modification_requests WHERE id IN (' . implode(', ', $phs) . ') ORDER BY created_at DESC',
                $idParams
            );
        }

        $formatted = [];
        foreach ($rows as $r) {
            $formatted[] = $this->formatRequestRow($r, $isAdmin);
        }

        Response::success([
            'count' => count($formatted),
            'requests' => $formatted,
        ]);
    }

    /**
     * GET /api/additional-services/:id/status
     */
    public function requestStatus(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (id = :id1 OR request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        $isOwner = ((string)($row['user_id'] ?? '') === (string)($user['id'] ?? ''));
        $canStaffAccess = $isAdmin && Auth::canAccessManualRecord($user, $row);
        if (!$isOwner && !$canStaffAccess) {
            Response::forbidden('Unauthorized access to service request.');
        }

        Response::success(['request' => $this->formatRequestRow($row, $canStaffAccess)]);
    }

    private function syncProviderStatusForRow(array $row, ?string $actorId = null): array
    {
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            return ['updated' => false, 'message' => 'This request is handled via manual processing and cannot be polled against external providers.', 'row' => $row];
        }

        $lookupRef = trim((string)($row['provider_reference'] ?: $row['payment_reference']));
        $lookupTxId = trim((string)($row['provider_transaction_id'] ?? ''));
        if ($lookupRef === '' && $lookupTxId === '') {
            return ['updated' => false, 'message' => 'No provider reference or transaction_id attached.', 'row' => $row];
        }

        $adapter = $this->resolveAdapter((string)($row['provider_id'] ?? '2sureverify'));
        if (!$adapter->hasCredentials()) {
            return ['updated' => false, 'message' => Security::ERR_PROVIDER_AUTH, 'row' => $row];
        }

        if ($adapter instanceof TheGreenDomeAdapter) {
            $submittedFields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
            $res = $adapter->checkStatus($lookupRef, (string)($row['service_key'] ?? ''), $lookupTxId !== '' ? $lookupTxId : null, $submittedFields);
        } else {
            $res = $adapter->checkStatus($lookupRef, (string)($row['service_key'] ?? ''), $lookupTxId !== '' ? $lookupTxId : null);
        }
        $rawStatus = strtolower(trim((string)($res['status'] ?? $res['data']['status'] ?? '')));
        $rawRemarks = trim((string)($res['message'] ?? $res['remarks'] ?? $res['data']['remarks'] ?? $res['data']['admin_note'] ?? $res['data']['message'] ?? ''));
        $remarks = ($rawRemarks !== '' && Security::isInternalErrorMessage($rawRemarks)) ? '' : $rawRemarks;
        $existingRemIsInternal = !empty($row['provider_remarks']) && Security::isInternalErrorMessage((string)$row['provider_remarks']);
        $resolvedTxId = trim((string)($res['provider_transaction_id'] ?? $res['transaction_id'] ?? $res['data']['transaction_id'] ?? $lookupTxId));
        $provRefundedVal = array_key_exists('provider_refunded', $res) && $res['provider_refunded'] !== null
            ? ($res['provider_refunded'] ? 1 : 0)
            : null;
        $provRefundedAmt = (float)($res['provider_refunded_amount'] ?? 0);

        if (!empty($res['upstream_unavailable']) || !empty($res['check_error'])) {
            $pollErrResp = ProviderResponseSanitizer::appendEventHistory(
                is_string($row['provider_response'] ?? null) ? $row['provider_response'] : null,
                'status_poll_error',
                is_array($res['raw'] ?? null) ? $res['raw'] : ['message' => (string)($res['diagnostic_message'] ?? $rawRemarks ?: 'Status check unavailable')],
                'check_unavailable'
            );
            $this->db->execute(
                'UPDATE modification_requests SET provider_response = :pres, updated_at = NOW() WHERE id = :id',
                ['pres' => $pollErrResp, 'id' => $row['id']]
            );
            $safeRow = $row;
            $safeRow['provider_response'] = $pollErrResp;
            return ['updated' => false, 'message' => Security::ERR_COMM_UNKNOWN, 'row' => $safeRow];
        }

        if (!empty($res['lookup_not_found']) || $rawStatus === 'not_found') {
            $pollNfResp = ProviderResponseSanitizer::appendEventHistory(
                is_string($row['provider_response'] ?? null) ? $row['provider_response'] : null,
                'status_poll_not_found',
                is_array($res['raw'] ?? null) ? $res['raw'] : ['status' => 'not_found', 'message' => $rawRemarks],
                'not_found'
            );
            $nfSql = 'UPDATE modification_requests SET provider_response = :pres, updated_at = NOW()';
            $nfParams = ['pres' => $pollNfResp, 'id' => $row['id']];
            if ($existingRemIsInternal) {
                $nfSql .= ', provider_remarks = :prem';
                $nfParams['prem'] = 'We are currently verifying the status of your request with the provider. Please check back shortly.';
            }
            $nfSql .= ' WHERE id = :id';
            $this->db->execute($nfSql, $nfParams);
            $updatedNfRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
            return ['updated' => false, 'message' => 'Your request is still being verified with the service provider. No new order was created — please check again shortly.', 'row' => $updatedNfRow];
        }
        if ($rawStatus === '' && empty($res['success'])) {
            return ['updated' => false, 'message' => Security::ERR_COMM_UNKNOWN, 'row' => $row];
        }

        $prevStatus = (string)$row['status'];
        $isTerminal = StatusNormalizationService::isTerminalStatus($prevStatus);
        $newStatus = $prevStatus;

        if (!$isTerminal && $rawStatus !== '') {
            $normProv = StatusNormalizationService::normalizeFromProvider($rawStatus);
            if ($normProv === StatusNormalizationService::STATUS_COMPLETED) {
                $newStatus = 'completed';
            } elseif ($normProv === StatusNormalizationService::STATUS_PROCESSING) {
                $newStatus = 'processing';
            } elseif ($normProv === StatusNormalizationService::STATUS_QUERY_REQUIRED) {
                $newStatus = 'query_required';
            } elseif ($normProv === StatusNormalizationService::STATUS_PENDING) {
                $newStatus = 'pending';
            } elseif (in_array($normProv, [
                StatusNormalizationService::STATUS_REFUNDED,
                StatusNormalizationService::STATUS_FAILED,
                StatusNormalizationService::STATUS_REJECTED,
                StatusNormalizationService::STATUS_CANCELLED,
            ], true)) {
                $newStatus = $normProv === StatusNormalizationService::STATUS_FAILED ? 'failed' : 'rejected';
            }
        }

        $pollCostInfo = ProviderCostExtractor::extract(
            (string)($row['provider_id'] ?? '2sureverify'),
            $res,
            (float)($row['provider_cost'] ?? 0),
            (float)($row['customer_price'] ?? 0)
        );
        $updatedProvCost = !empty($pollCostInfo['actual_cost_available'])
            ? (float)$pollCostInfo['external_provider_cost']
            : (float)($row['provider_cost'] ?? 0);
        $updatedProfit = round((float)($row['customer_price'] ?? 0) - $updatedProvCost, 2);
        $sanitizedPollResp = ProviderResponseSanitizer::appendEventHistory(
            is_string($row['provider_response'] ?? null) ? $row['provider_response'] : null,
            'status_poll',
            $res['raw'] ?? $res,
            $rawStatus ?: ($row['provider_status'] ?? null)
        );

        $refundInfo = null;
        $rowIsRefundable = !array_key_exists('is_refundable', $row) || (int)$row['is_refundable'] === 1;
        // Strict local policy: NEVER credit customer wallet automatically when is_refundable = 0
        $shouldRefund = in_array($newStatus, ['failed', 'rejected'], true)
            && empty($row['refund_reference'])
            && $rowIsRefundable;

        if (!$isTerminal && $shouldRefund) {
            $refundInfo = $this->issueSingleAtomicRefund(
                (string)$row['id'],
                $remarks ?: 'Provider marked request as ' . $newStatus,
                $actorId,
                'refunded'
            );
            $newStatus = !empty($refundInfo['refunded']) ? 'refunded' : 'failed';
            $postRem = Security::sanitizeCustomerError(
                $remarks !== '' ? $remarks : (string)($refundInfo['reason'] ?? ('Provider marked request as ' . $newStatus)),
                'Provider confirmed this request could not be completed.'
            );
            if (!empty($refundInfo['direct_provider_wallet']) && (!str_contains(strtolower($postRem), 'provider') || !str_contains(strtolower($postRem), 'wallet'))) {
                $postRem = rtrim($postRem, '.') . '. (Charged directly to provider merchant wallet — check provider wallet for credit.)';
            }
            $this->db->execute(
                'UPDATE modification_requests
                 SET status = CASE WHEN status IN ("completed", "refunded", "cancelled") THEN status ELSE :st END,
                     provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id),
                     provider_status = COALESCE(NULLIF(:pst, ""), provider_status),
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                     provider_response = :pres,
                     provider_refunded = COALESCE(:pref, provider_refunded),
                     provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END,
                     provider_cost = CASE WHEN :pref2 = 1 THEN 0.00 ELSE provider_cost END,
                     profit = CASE WHEN :pref3 = 1 THEN 0.00 ELSE profit END,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'st' => $newStatus,
                    'ptx' => $resolvedTxId,
                    'pst' => $rawStatus ?: ($row['provider_status'] ?? ''),
                    'prem' => $postRem,
                    'pres' => $sanitizedPollResp,
                    'pref' => $provRefundedVal,
                    'prefa' => $provRefundedAmt,
                    'prefa2' => $provRefundedAmt,
                    'pref2' => $provRefundedVal ?? 0,
                    'pref3' => $provRefundedVal ?? 0,
                    'id' => $row['id'],
                ]
            );
            if ($newStatus === 'refunded' || $newStatus === 'failed') {
                ExpressSlipChainService::cancelOnPrimaryFailure($this->db, (string)$row['id'], $postRem);
            }
        } elseif (!$isTerminal) {
            $effectiveRemarks = $remarks;
            if ($effectiveRemarks === '' && $existingRemIsInternal) {
                $effectiveRemarks = $newStatus === 'completed'
                    ? 'Completed successfully.'
                    : 'Your request is currently being processed by the provider.';
            }
            $this->db->execute(
                'UPDATE modification_requests
                 SET status = :st,
                     provider_status = :pst,
                     provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id),
                     provider_refunded = COALESCE(:pref, provider_refunded),
                     provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END,
                     provider_remarks = CASE WHEN :prem != "" THEN :prem2 ELSE provider_remarks END,
                     provider_response = :pres,
                     provider_cost = :pcost,
                     profit = :profit,
                     completed_at = CASE WHEN :st2 = "completed" AND completed_at IS NULL THEN NOW() ELSE completed_at END,
                     updated_at = NOW()
                 WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                [
                    'st' => $newStatus,
                    'pst' => $rawStatus ?: $row['provider_status'],
                    'ptx' => $resolvedTxId,
                    'pref' => $provRefundedVal,
                    'prefa' => $provRefundedAmt,
                    'prefa2' => $provRefundedAmt,
                    'prem' => $effectiveRemarks,
                    'prem2' => $effectiveRemarks,
                    'pres' => $sanitizedPollResp,
                    'pcost' => $updatedProvCost,
                    'profit' => $updatedProfit,
                    'st2' => $newStatus,
                    'id' => $row['id'],
                ]
            );
        } elseif ($resolvedTxId !== '' && empty($row['provider_transaction_id'])) {
            $this->db->execute('UPDATE modification_requests SET provider_transaction_id = :ptx, provider_response = :pres WHERE id = :id', ['ptx' => $resolvedTxId, 'pres' => $sanitizedPollResp, 'id' => $row['id']]);
        }

        $hasPhotoCandidate = !empty($res['data']['photo']) || !empty($res['raw']['photo']) || !empty($res['data']['base64Image']) || !empty($res['raw']['base64Image']) || !empty($res['data']['image']) || !empty($res['raw']['image']);
        if ($newStatus === 'completed' || $prevStatus === 'completed' || $this->hasSubstantiveProviderResult($res) || $hasPhotoCandidate) {
            $freshForDoc = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
            ResultDocumentService::syncFromProviderPayload($this->db, 'modification', $freshForDoc, $res, $adapter->getAuthHeaders());
            if ($newStatus === 'completed' && strtolower(trim((string)($freshForDoc['provider_id'] ?? ''))) === 'thegreendome' && ExpressSlipChainService::isExpressServiceKey((string)($freshForDoc['service_key'] ?? ''))) {
                ExpressSlipChainService::fulfilAfterPrimaryCompletion($this->db, $freshForDoc, $res, false);
            }
        }

        $updatedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;

        if ($newStatus !== $prevStatus) {
            $customerRemark = $this->buildCustomerStatusRemark($newStatus, $newStatus === 'refunded');
            $this->appendStatusHistory(
                (string)$row['id'],
                $prevStatus,
                $newStatus,
                'provider',
                $actorId,
                $customerRemark,
                true
            );
            if (in_array($newStatus, ['failed', 'refunded', 'rejected'], true)) {
                try {
                    \HambakTech\Services\DiagnosticErrorService::record([
                        'reference' => (string)($row['request_number'] ?? ''),
                        'user_id' => (string)($row['user_id'] ?? ''),
                        'service_key' => (string)($row['service_key'] ?? ''),
                        'provider_id' => (string)($row['provider_id'] ?? ''),
                        'endpoint_path' => (string)($row['endpoint'] ?? ''),
                        'http_status' => 200,
                        'error_code' => $newStatus === 'refunded' ? 'POLL_FAILED_REFUNDED' : 'POLL_FAILED',
                        'failure_origin' => 'provider_api',
                        'request_outcome' => 'failed',
                        'debit_status' => 'debited',
                        'refund_status' => $newStatus === 'refunded' ? 'refunded' : (!empty($refundInfo['refund_pending']) ? 'refund_pending' : 'none'),
                        'final_outcome' => $newStatus,
                        'customer_message' => $customerRemark,
                        'original_error' => $remarks !== '' ? $remarks : ('Provider status transitioned to ' . $newStatus),
                        'redacted_provider_response' => $res['raw'] ?? $res,
                        'severity' => 'error',
                    ], $this->db);
                } catch (Throwable) {
                }
            }
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Update: " . strtoupper(str_replace('_', ' ', $newStatus)),
                $newStatus === 'completed'
                    ? "Great news! Your {$row['service_name']} request ({$row['request_number']}) is completed." . (!empty($updatedRow['result_document_id']) ? ' Official PDF document ready to download.' : '')
                    : ($newStatus === 'refunded'
                        ? "Your {$row['service_name']} request ({$row['request_number']}) could not be completed and ₦" . number_format((float)$row['customer_price'], 2) . " has been refunded."
                        : "Update on {$row['request_number']} ({$row['service_name']}): {$customerRemark}"),
                $newStatus === 'completed' ? 'success' : (in_array($newStatus, ['query_required', 'refunded', 'failed', 'rejected'], true) ? 'warning' : 'info'),
                (string)$row['request_number'],
                [
                    'request_number' => $row['request_number'],
                    'status' => $newStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $updatedRow['id'] ?? $row['id'],
                    'record' => $this->formatRequestRow($updatedRow, false),
                    'document_id' => $updatedRow['result_document_id'] ?? null,
                ]
            );
            try {
                $refEngine = new ReferralEngineService($this->db);
                $srcRef = (string)($row['payment_reference'] ?: $row['request_number']);
                if ($newStatus === 'completed') {
                    $refEngine->recordQualifyingTransaction([
                        'user_id' => (string)$row['user_id'],
                        'service_category' => 'additional_services',
                        'service_key' => (string)$row['service_key'],
                        'source_reference' => $srcRef,
                        'gross_amount' => (float)($updatedRow['customer_price'] ?? $row['customer_price']),
                        'wholesale_cost' => (float)($updatedRow['provider_cost'] ?? $updatedProvCost ?? $row['provider_cost'] ?? 0),
                        'gateway_fee' => 0.0,
                    ]);
                } elseif ($newStatus === 'refunded') {
                    $refEngine->reverseRewardsForSource($srcRef, 'Additional service refunded on provider poll', $actorId);
                }
            } catch (Throwable) {
            }
            try {
                if (!empty($row['payment_reference'])) {
                    (new AdminOpsWalletService($this->db))->syncParentStatusForReference((string)$row['payment_reference']);
                }
            } catch (Throwable) {
            }
            try {
                \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('modification_requests', (string)$row['id']);
            } catch (Throwable) {
            }
        }

        return [
            'updated' => true,
            'previous_status' => $prevStatus,
            'current_status' => $updatedRow['status'],
            'refund' => $refundInfo,
            'message' => 'Status updated: ' . ucwords(str_replace('_', ' ', (string)$updatedRow['status'])),
            'row' => $updatedRow,
        ];
    }

    /**
     * Background cron runner: polls pending provider-async orders in modification_requests.
     */
    public function cronPollPendingOrders(int $limit = 50, int $maxAgeDays = 14): array
    {
        $safeLimit = max(1, min(150, $limit));
        $safeDays = max(1, min(60, $maxAgeDays));
        $rows = $this->db->fetchAll(
            'SELECT * FROM modification_requests
             WHERE identity_type = "ADDITIONAL"
               AND status IN ("pending", "processing")
               AND COALESCE(fulfilment_mode, "") <> "internal_manual"
               AND LOWER(COALESCE(provider_id, "")) IN ("thegreendome", "2sureverify")
               AND created_at >= DATE_SUB(NOW(), INTERVAL ' . $safeDays . ' DAY)
               AND COALESCE(updated_at, created_at) <= DATE_SUB(NOW(), INTERVAL 2 MINUTE)
             ORDER BY COALESCE(updated_at, created_at) ASC
             LIMIT ' . $safeLimit
        );

        $checked = 0;
        $skipped = 0;
        $transitioned = 0;
        $completed = 0;
        $refunded = 0;
        $errors = 0;
        $consecutiveProviderErrors = [];
        $circuitOpenProviders = [];

        foreach ($rows as $row) {
            $rowPid = strtolower(trim((string)($row['provider_id'] ?? '')));
            if ($rowPid !== '' && !empty($circuitOpenProviders[$rowPid])) {
                $skipped++;
                continue;
            }

            // Back off repeated status_poll_not_found rows to once every 6 hours to avoid provider polling storms.
            // ProviderResponseSanitizer writes { events: [{ event_type, recorded_at, ... }] }.
            $histEvents = json_decode((string)($row['provider_response'] ?? ''), true);
            $evList = is_array($histEvents['events'] ?? null)
                ? $histEvents['events']
                : (is_array($histEvents['history'] ?? null) ? $histEvents['history'] : []);
            if (!empty($evList)) {
                $notFoundCount = 0;
                $lastNfTs = 0;
                foreach ($evList as $ev) {
                    $evType = (string)($ev['event_type'] ?? $ev['event'] ?? '');
                    if ($evType === 'status_poll_not_found') {
                        $notFoundCount++;
                        $ts = strtotime((string)($ev['recorded_at'] ?? $ev['at'] ?? '')) ?: 0;
                        if ($ts > $lastNfTs) {
                            $lastNfTs = $ts;
                        }
                    }
                }
                if ($notFoundCount >= 3 && $lastNfTs > 0 && (time() - $lastNfTs) < 21600) {
                    $ageHours = (time() - (strtotime((string)($row['created_at'] ?? '')) ?: time())) / 3600;
                    if ($notFoundCount >= 5 && $ageHours >= 48 && ($row['provider_status'] ?? '') !== 'unreconciled_not_found') {
                        try {
                            $this->db->execute(
                                'UPDATE modification_requests
                                 SET provider_status = "unreconciled_not_found",
                                     provider_remarks = COALESCE(NULLIF(provider_remarks, ""), :rem),
                                     updated_at = NOW()
                                 WHERE id = :id AND status IN ("pending", "processing")',
                                [
                                    'rem' => 'Provider could not locate this request after repeated status checks. Flagged for administrator reconciliation.',
                                    'id' => $row['id'],
                                ]
                            );
                        } catch (Throwable) {
                        }
                    }
                    $skipped++;
                    continue;
                }
            }

            $checked++;
            try {
                $res = $this->syncProviderStatusForRow($row, null);
                $updatedRow = is_array($res['row'] ?? null) ? $res['row'] : [];
                $latestEvJson = json_decode((string)($updatedRow['provider_response'] ?? ''), true);
                $latestEvType = is_array($latestEvJson) ? (string)($latestEvJson['latest_event'] ?? '') : '';
                if ($rowPid !== '') {
                    if ($latestEvType === 'status_poll_error') {
                        $consecutiveProviderErrors[$rowPid] = ($consecutiveProviderErrors[$rowPid] ?? 0) + 1;
                        if ($consecutiveProviderErrors[$rowPid] >= 3) {
                            $circuitOpenProviders[$rowPid] = true;
                        }
                    } else {
                        $consecutiveProviderErrors[$rowPid] = 0;
                    }
                }
                $prev = (string)($res['previous_status'] ?? $row['status'] ?? '');
                $curr = (string)($res['current_status'] ?? $row['status'] ?? '');
                if ($curr !== $prev) {
                    $transitioned++;
                    if ($curr === 'completed') {
                        $completed++;
                    } elseif ($curr === 'refunded') {
                        $refunded++;
                    }
                }
            } catch (Throwable) {
                $errors++;
                if ($rowPid !== '') {
                    $consecutiveProviderErrors[$rowPid] = ($consecutiveProviderErrors[$rowPid] ?? 0) + 1;
                    if ($consecutiveProviderErrors[$rowPid] >= 3) {
                        $circuitOpenProviders[$rowPid] = true;
                    }
                }
            }
            // Polite pacing to prevent connection-refused rate limiting at upstream provider
            usleep(120000);
        }

        return [
            'checked' => $checked,
            'skipped_backoff' => $skipped,
            'circuit_open_providers' => array_keys($circuitOpenProviders),
            'transitioned' => $transitioned,
            'completed' => $completed,
            'refunded' => $refunded,
            'errors' => $errors,
        ];
    }

    /**
     * POST /api/additional-services/:id/poll
     */
    public function pollStatus(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $isStaff = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (id = :id1 OR request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        $isOwner = ((string)($row['user_id'] ?? '') === (string)($user['id'] ?? ''));
        $canStaffAccess = $isStaff && Auth::canAccessManualRecord($user, $row);
        if (!$isOwner && !$canStaffAccess) {
            Response::forbidden('Unauthorized access to service request.');
        }

        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Manual processing orders cannot be polled against external providers.', 422);
        }

        // Enforce minimum 30-second interval between status checks per order (non-destructive)
        $minPollIntervalSeconds = 30;
        $lastPollTs = 0;
        $existingRespRaw = is_string($row['provider_response'] ?? null) ? json_decode($row['provider_response'], true) : null;
        $pollEventList = is_array($existingRespRaw['events'] ?? null)
            ? $existingRespRaw['events']
            : (is_array($existingRespRaw['history'] ?? null) ? $existingRespRaw['history'] : []);
        if (!empty($pollEventList)) {
            foreach (array_reverse($pollEventList) as $evt) {
                $evtType = (string)($evt['event_type'] ?? $evt['event'] ?? '');
                $evtAt = (string)($evt['recorded_at'] ?? $evt['at'] ?? '');
                if (in_array($evtType, ['status_poll', 'status_poll_error', 'status_poll_not_found'], true) && $evtAt !== '') {
                    $ts = strtotime($evtAt);
                    if ($ts !== false && $ts > 0) {
                        $lastPollTs = $ts;
                        break;
                    }
                }
            }
        }
        $isTerminalRow = StatusNormalizationService::isTerminalStatus((string)($row['status'] ?? ''));
        if (!$isTerminalRow && $lastPollTs > 0 && (time() - $lastPollTs) < $minPollIntervalSeconds) {
            $waitSec = $minPollIntervalSeconds - (time() - $lastPollTs);
            Response::success([
                'updated' => false,
                'throttled' => true,
                'retry_after_seconds' => $waitSec,
                'request' => $this->formatRequestRow($row, $canStaffAccess),
                'refund' => null,
            ], "Please wait at least {$minPollIntervalSeconds} seconds between status checks ({$waitSec}s remaining).");
        }

        $sync = $this->syncProviderStatusForRow($row, $canStaffAccess ? (string)$user['id'] : null);

        Response::success([
            'updated' => $sync['updated'],
            'throttled' => false,
            'request' => $this->formatRequestRow($sync['row'], $canStaffAccess),
            'refund' => $sync['refund'] ?? null,
        ], $sync['message']);
    }

    /**
     * Helper: build structured Sent Validation lookup view from a formatted request row.
     */
    private function buildValidationLookupSummary(array $formattedRow, string $fallbackNin = ''): array
    {
        $fields = is_array($formattedRow['submitted_fields'] ?? null) ? $formattedRow['submitted_fields'] : [];
        $details = is_array($formattedRow['result_details'] ?? null) ? $formattedRow['result_details'] : [];
        $ninVal = (string)($fields['nin'] ?? $fallbackNin);

        $fullName = trim((string)($details['name'] ?? $details['full_name'] ?? $details['fullname'] ?? ''));
        if ($fullName === '') {
            $fn = trim((string)($details['firstname'] ?? $details['first_name'] ?? ''));
            $mn = trim((string)($details['middlename'] ?? $details['middle_name'] ?? ''));
            $sn = trim((string)($details['surname'] ?? $details['last_name'] ?? ''));
            $fullName = trim(implode(' ', array_filter([$fn, $mn, $sn], static fn ($p) => $p !== '')));
        }
        $dob = trim((string)($details['dob'] ?? $details['birthdate'] ?? $details['date_of_birth'] ?? ''));
        $trackingId = trim((string)($formattedRow['provider_tracking_id'] ?? $details['tracking_id'] ?? $details['nimc_tracking_id'] ?? ''));
        $reply = trim((string)($details['reply'] ?? $details['remarks'] ?? $details['remark'] ?? $details['admin_note'] ?? $formattedRow['provider_remarks'] ?? $details['message'] ?? ''));
        if ($reply !== '' && Security::isInternalErrorMessage($reply)) {
            $reply = Security::sanitizeCustomerError($reply);
        }

        return [
            'nin' => $ninVal,
            'status' => (string)($formattedRow['status'] ?? 'pending'),
            'sent_at' => $formattedRow['created_at'] ?? null,
            'name' => $fullName !== '' ? $fullName : null,
            'dob' => $dob !== '' ? $dob : null,
            'tracking_id' => $trackingId !== '' ? $trackingId : null,
            'reply' => $reply !== '' ? $reply : null,
            'has_photo' => !empty($formattedRow['result_photo_document']),
            'result_photo_document' => $formattedRow['result_photo_document'] ?? null,
        ];
    }

    /**
     * POST /api/additional-services/validation/batch
     * Parses up to 100 unique 11-digit NINs, atomically charges total wallet amount,
     * creates one modification_requests order per NIN, and dispatches via active provider workflow.
     */
    public function submitBatchValidation(Request $request): void
    {
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $body = $request->getBody();

        $consentRaw = $body['consent'] ?? null;
        if (!filter_var($consentRaw, FILTER_VALIDATE_BOOLEAN)) {
            Response::error('Customer authorization consent is required before submitting batch validation.', 422);
        }

        $requestedSubType = strtolower(trim((string)($body['sub_type'] ?? ($body['fields']['sub_type'] ?? ''))));
        if ($requestedSubType !== '' && !in_array($requestedSubType, ['fast', 'no_record', 'sim', 'v.nin_validation', 'update_records', 'bank_validation', 'modification', 'photo_error', 'incorrect_details', 'normal', 'validation'], true)) {
            Response::error('Invalid validation type selected.', 422);
        }

        $rawTokens = [];
        if (is_array($body['nins'] ?? null)) {
            foreach ($body['nins'] as $item) {
                $rawTokens[] = trim((string)$item);
            }
        }
        $ninsText = trim((string)($body['nins_text'] ?? $body['nin_numbers'] ?? ''));
        if ($ninsText !== '') {
            $split = preg_split('/[\s,;]+/', $ninsText, -1, PREG_SPLIT_NO_EMPTY);
            if (is_array($split)) {
                foreach ($split as $tok) {
                    $rawTokens[] = trim((string)$tok);
                }
            }
        }

        $validNins = [];
        $seen = [];
        $duplicatesIgnored = 0;
        $invalidTokens = [];

        foreach ($rawTokens as $tok) {
            if ($tok === '') {
                continue;
            }
            $digits = preg_replace('/\D/', '', $tok) ?? '';
            if (strlen($digits) === 11 && $digits === $tok) {
                if (isset($seen[$digits])) {
                    $duplicatesIgnored++;
                } else {
                    $seen[$digits] = true;
                    $validNins[] = $digits;
                }
            } elseif (strlen($digits) === 11 && preg_match('/^[0-9\-\s]+$/', $tok)) {
                if (isset($seen[$digits])) {
                    $duplicatesIgnored++;
                } else {
                    $seen[$digits] = true;
                    $validNins[] = $digits;
                }
            } else {
                if (count($invalidTokens) < 25) {
                    $invalidTokens[] = mb_substr($tok, 0, 24);
                }
            }
        }

        if (empty($validNins)) {
            Response::error('Please enter at least one valid 11-digit NIN.', 422, [
                'invalid_tokens' => $invalidTokens,
            ]);
        }
        if (count($validNins) > 100) {
            Response::error('A maximum of 100 unique 11-digit NINs is allowed per batch.', 422, [
                'valid_count' => count($validNins),
            ]);
        }

        $serviceKey = 'nin_validation';
        $serviceRow = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :sk AND c.code = "additional_services"
             LIMIT 1',
            ['sk' => $serviceKey]
        );
        if (!$serviceRow) {
            Response::error('NIN Validation service does not exist in active catalog.', 404);
        }
        if (empty($serviceRow['is_active'])) {
            Response::error('NIN Validation is currently paused by administration.', 503);
        }
        ServiceVisibilityService::assertAllowedOrForbidden(
            $this->db,
            $user,
            'additional_services',
            (string)($serviceRow['category_code'] ?? 'additional_services'),
            $serviceKey
        );

        $userRow = $this->db->fetchOne(
            'SELECT id, email, full_name, status, kyc_level, tier, transaction_pin_hash FROM users WHERE id = :id LIMIT 1',
            ['id' => $user['id']]
        );
        if (!$userRow || ($userRow['status'] ?? 'active') !== 'active') {
            Response::forbidden('Your account is currently not permitted to submit service requests.');
        }

        (new PinSecurityService($this->db))->requireValidPin($userRow, $body, 'identity_modification', $serviceKey);

        $unitPrice = (float)$serviceRow['selling_price'];
        $expectedWholesale = (float)$serviceRow['wholesale_cost'];
        $opsProviderOverride = \HambakTech\Services\AdminOpsContext::isActive()
            ? \HambakTech\Services\AdminOpsContext::getRequestedProviderId()
            : null;
        if (\HambakTech\Services\AdminOpsContext::isActive()) {
            $unitPrice = \HambakTech\Services\AdminOpsContext::requireUnitCost($serviceKey, $opsProviderOverride);
            $costSpec = \HambakTech\Services\AdminOpsContext::getCostSpec() ?? [];
            $expectedWholesale = round((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? $unitPrice), 2);
        }
        if ($unitPrice <= 0) {
            Response::error('NIN Validation pricing is not yet configured. Please contact support.', 422);
        }

        $routerService = new FulfilmentRouterService($this->db);
        $route = $routerService->resolveRoute($serviceKey, $opsProviderOverride);
        if (!$route) {
            Response::error(Security::ERR_NO_SUPPORTED_PROVIDER, 503);
        }

        $isManualRoute = (($route['fulfilment_mode'] ?? '') === 'internal_manual');
        if ($isManualRoute) {
            $check = $routerService->canRouteManual($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('BatchValidationRouting', (string)($check['reason'] ?? 'Manual routing rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? Security::ERR_SERVICE_UNAVAILABLE), (int)($check['code'] ?? 503));
            }
        } else {
            $check = $routerService->canDispatchExternal($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('BatchValidationRouting', (string)($check['reason'] ?? 'External dispatch rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? Security::ERR_SERVICE_UNAVAILABLE), (int)($check['code'] ?? 503));
            }
        }

        $orderMeta = $routerService->buildOrderRoutingMetadata($route);
        $isRefundable = array_key_exists('is_refundable', $serviceRow)
            ? (int)(bool)(int)$serviceRow['is_refundable']
            : 1;

        $providerId = strtolower(trim((string)$orderMeta['provider_id']));
        $mappingSpec = TwoSureVerifyAdapter::getAdditionalMappingSpec($serviceKey)
            ?? TheGreenDomeAdapter::getAdditionalMappingSpec($serviceKey)
            ?? [];
        $providerSpec = $this->getMappingSpec($serviceKey, $providerId) ?? $mappingSpec;
        $orderEp = trim((string)($orderMeta['endpoint'] ?? ''));
        if ($orderEp !== '' && ($providerId !== 'thegreendome' || !str_contains(strtolower($orderEp), '/api/v1/'))) {
            $endpoint = $orderEp;
        } else {
            $endpoint = (string)($providerSpec['endpoint'] ?? ($mappingSpec['endpoint'] ?? '/validation/'));
        }
        $etaText = (string)(!empty($serviceRow['estimated_turnaround']) ? $serviceRow['estimated_turnaround'] : '24 – 72 Hours');
        $persistedUnitCost = $isManualRoute ? (float)$orderMeta['internal_fulfilment_cost'] : $expectedWholesale;
        $unitProfit = max(0.0, round($unitPrice - $persistedUnitCost, 2));

        $pricingSafeguard = new \HambakTech\Services\PricingSafeguardService($this->db);
        $pricingSafeguard->enforceOrRespond([
            'service_domain' => 'service_catalogue',
            'service_key' => $serviceKey,
            'service_name' => (string)($serviceRow['name'] ?? 'NIN Validation'),
            'provider_id' => $providerId,
            'fulfilment_mode' => $isManualRoute ? 'internal_manual' : (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
            'is_active' => true,
            'customer_price' => $unitPrice,
            'provider_cost' => $expectedWholesale,
            'internal_fulfilment_cost' => (float)($orderMeta['internal_fulfilment_cost'] ?? $serviceRow['internal_fulfilment_cost'] ?? 0),
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $rawIdemp = trim((string)($request->header('X-Idempotency-Key') ?: ($body['idempotency_key'] ?? $body['batch_idempotency_key'] ?? '')));
        $batchIdempKey = $rawIdemp !== '' ? mb_substr($rawIdemp, 0, 80) : null;
        if ($batchIdempKey !== null) {
            $existingBatchRows = $this->db->fetchAll(
                'SELECT * FROM modification_requests
                 WHERE user_id = :uid AND identity_type = "ADDITIONAL" AND service_key = "nin_validation"
                   AND JSON_UNQUOTE(JSON_EXTRACT(submitted_fields, "$.batch_idempotency_key")) = :bkey
                 ORDER BY created_at DESC',
                ['uid' => $user['id'], 'bkey' => $batchIdempKey]
            );
            if (!empty($existingBatchRows)) {
                $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
                $formattedReplay = array_map(fn ($r) => $this->formatRequestRow($r, $isAdmin), $existingBatchRows);
                Response::success([
                    'idempotent_replay' => true,
                    'batch_id' => (string)($formattedReplay[0]['submitted_fields']['batch_id'] ?? $batchIdempKey),
                    'submitted_count' => count($formattedReplay),
                    'duplicates_ignored' => $duplicatesIgnored,
                    'invalid_count' => count($invalidTokens),
                    'unit_price' => $unitPrice,
                    'total_charged' => round(count($formattedReplay) * $unitPrice, 2),
                    'requests' => $formattedReplay,
                    'balance_after' => $bal,
                    'newBalance' => $bal,
                ], 'Batch validation already submitted.');
                return;
            }
        }

        $batchId = 'VALBATCH_' . date('YmdHis') . '_' . strtoupper(bin2hex(random_bytes(3)));
        $batchPayRef = 'ADDBATCH_' . date('YmdHis') . '_' . strtoupper(bin2hex(random_bytes(3)));
        $totalAmount = round(count($validNins) * $unitPrice, 2);
        $txIdempKey = $batchIdempKey !== null ? 'addbatch:' . hash('sha256', (string)$user['id'] . '|' . $batchIdempKey) : null;

        $supportsSubtypesForRoute = (!$isManualRoute && $providerId === '2sureverify');
        $effectiveSubType = $supportsSubtypesForRoute ? ($requestedSubType !== '' ? $requestedSubType : 'fast') : null;
        $fallbackSubType = $requestedSubType !== '' ? $requestedSubType : 'fast';

        $preparedItems = [];
        foreach ($validNins as $idx => $nin) {
            $itemId = Security::generateUuid();
            $itemReqNo = 'ADD-VALB-' . date('ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
            $itemPayRef = $batchPayRef . '_' . str_pad((string)($idx + 1), 3, '0', STR_PAD_LEFT);
            $itemIdempKey = $batchIdempKey !== null ? mb_substr($batchIdempKey . ':' . ($idx + 1), 0, 120) : null;
            $itemSubmittedFields = [
                'nin' => $nin,
                'batch_id' => $batchId,
                'batch_index' => $idx + 1,
                'batch_size' => count($validNins),
                'batch_idempotency_key' => $batchIdempKey,
            ];
            if ($effectiveSubType !== null) {
                $itemSubmittedFields['sub_type'] = $effectiveSubType;
            }
            $preparedItems[] = [
                'id' => $itemId,
                'request_number' => $itemReqNo,
                'payment_reference' => $itemPayRef,
                'idempotency_key' => $itemIdempKey,
                'nin' => $nin,
                'masked_identifier' => $this->maskIdentifier($nin),
                'submitted_fields' => $itemSubmittedFields,
            ];
        }

        try {
            $debitResult = $this->db->withTransaction(function (Database $db) use (
                $user,
                $totalAmount,
                $unitPrice,
                $batchPayRef,
                $batchId,
                $txIdempKey,
                $serviceRow,
                $serviceKey,
                $preparedItems,
                $isManualRoute,
                $expectedWholesale,
                $unitProfit,
                $isRefundable,
                $providerId,
                $endpoint,
                $etaText,
                $orderMeta
            ) {
                $debitRes = $this->walletService->debit(
                    (string)$user['id'],
                    $totalAmount,
                    'additional_services',
                    $batchPayRef,
                    "{$serviceRow['name']} Batch (" . count($preparedItems) . " NINs) [{$batchId}]",
                    'internal',
                    [
                        'batch_id' => $batchId,
                        'count' => count($preparedItems),
                        'service_key' => $serviceKey,
                        'identity_type' => 'ADDITIONAL',
                        'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                    ],
                    $txIdempKey
                );

                foreach ($preparedItems as $item) {
                    try {
                        $db->execute(
                            'INSERT INTO modification_requests
                             (id, request_number, user_id, identity_type, service_key, service_name, masked_identifier, submitted_fields, supporting_documents,
                              customer_price, provider_cost, internal_fulfilment_cost, profit, is_refundable, provider_id, endpoint,
                              fulfilment_mode, routing_snapshot, sla_due_at,
                              payment_reference, idempotency_key, estimated_completion_text, status, created_at)
                             VALUES
                             (:id, :rno, :uid, "ADDITIONAL", :sk, :snm, :mid, :sfields, "[]",
                              :cprice, :pcost, :icost, :profit, :iref, :pid, :ep,
                              :fmode, :rsnap, :sladue,
                              :pref, :ikey, :eta, "pending", NOW())',
                            [
                                'id' => $item['id'],
                                'rno' => $item['request_number'],
                                'uid' => $user['id'],
                                'sk' => $serviceKey,
                                'snm' => $serviceRow['name'],
                                'mid' => $item['masked_identifier'],
                                'sfields' => json_encode($item['submitted_fields']),
                                'cprice' => $unitPrice,
                                'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                                'icost' => $orderMeta['internal_fulfilment_cost'],
                                'profit' => $unitProfit,
                                'iref' => $isRefundable,
                                'pid' => $providerId,
                                'ep' => $endpoint,
                                'fmode' => $orderMeta['fulfilment_mode'],
                                'rsnap' => $orderMeta['routing_snapshot_json'],
                                'sladue' => $orderMeta['sla_due_at'],
                                'pref' => $item['payment_reference'],
                                'ikey' => $item['idempotency_key'],
                                'eta' => $etaText,
                            ]
                        );
                    } catch (Throwable) {
                        $db->execute(
                            'INSERT INTO modification_requests
                             (id, request_number, user_id, identity_type, service_key, service_name, masked_identifier, submitted_fields, supporting_documents,
                              customer_price, provider_cost, profit, is_refundable, provider_id, endpoint, payment_reference, idempotency_key, estimated_completion_text, status, created_at)
                             VALUES
                             (:id, :rno, :uid, "ADDITIONAL", :sk, :snm, :mid, :sfields, "[]",
                              :cprice, :pcost, :profit, :iref, :pid, :ep, :pref, :ikey, :eta, "pending", NOW())',
                            [
                                'id' => $item['id'],
                                'rno' => $item['request_number'],
                                'uid' => $user['id'],
                                'sk' => $serviceKey,
                                'snm' => $serviceRow['name'],
                                'mid' => $item['masked_identifier'],
                                'sfields' => json_encode($item['submitted_fields']),
                                'cprice' => $unitPrice,
                                'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                                'profit' => $unitProfit,
                                'iref' => $isRefundable,
                                'pid' => $providerId,
                                'ep' => $endpoint,
                                'pref' => $item['payment_reference'],
                                'ikey' => $item['idempotency_key'],
                                'eta' => $etaText,
                            ]
                        );
                    }
                }

                return $debitRes;
            });
        } catch (Throwable $e) {
            if (\HambakTech\Services\AdminOpsContext::isActive() && in_array((int)$e->getCode(), [402, 503], true)) {
                Response::error($e->getMessage(), (int)$e->getCode());
            }
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 500;
            Response::error($errMsg, $status);
        }

        $completedCount = 0;
        $pendingCount = 0;
        $failedRefundedCount = 0;
        $refundedAmount = 0.0;
        $resultRequests = [];

        if ($isManualRoute) {
            foreach ($preparedItems as $item) {
                $this->appendStatusHistory(
                    $item['id'],
                    null,
                    'pending',
                    'customer',
                    (string)$user['id'],
                    'Submitted in batch for manual processing',
                    true
                );
                $pendingCount++;
                $savedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $item['id']]);
                if ($savedRow) {
                    $resultRequests[] = $this->formatRequestRow($savedRow, $isAdmin);
                }
            }
        } else {
            $altPid = $providerId === 'thegreendome' ? '2sureverify' : 'thegreendome';
            $altProvRow = $this->db->fetchOne('SELECT * FROM providers WHERE id = :id LIMIT 1', ['id' => $altPid]);
            $altActive = $altProvRow && !empty($altProvRow['is_active']);
            $altHasCreds = $altProvRow && $routerService->hasProviderCredentials($altPid, $altProvRow);
            $altSpec = $this->getMappingSpec($serviceKey, $altPid);
            $altSupported = $altSpec !== null && ($altPid !== 'thegreendome' || FulfilmentRouterService::isSupportedByTheGreenDome($serviceKey, 'additional_services'));
            $altAllowed = false;
            $altWholesale = $expectedWholesale;
            $allowBatchFailover = !(\HambakTech\Services\AdminOpsContext::isActive() && \HambakTech\Services\AdminOpsContext::getRequestedProviderId() !== null);
            if ($allowBatchFailover && $altActive && $altHasCreds && $altSupported) {
                $altCostRow = $this->db->fetchOne(
                    'SELECT wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk AND is_active = 1 LIMIT 1',
                    ['pid' => $altPid, 'sk' => $serviceKey]
                );
                $altWholesale = ($altCostRow && is_numeric($altCostRow['wholesale_cost']) && (float)$altCostRow['wholesale_cost'] > 0)
                    ? (float)$altCostRow['wholesale_cost']
                    : (float)($altSpec['wholesale_cost'] ?? ($altSpec['default_cost'] ?? $expectedWholesale));
                $altSg = $pricingSafeguard->evaluate([
                    'service_domain' => 'service_catalogue',
                    'service_key' => $serviceKey,
                    'service_name' => (string)($serviceRow['name'] ?? 'NIN Validation'),
                    'provider_id' => $altPid,
                    'fulfilment_mode' => (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
                    'is_active' => true,
                    'customer_price' => $unitPrice,
                    'provider_cost' => $altWholesale,
                    'internal_fulfilment_cost' => 0.0,
                    'user_id' => (string)$user['id'],
                    'include_referral_commission' => true,
                ]);
                $altAllowed = !empty($altSg['allowed']);
            }

            foreach ($preparedItems as $item) {
                $itemId = $item['id'];
                $batchItemPlan = [
                    'service_key' => $serviceKey,
                    'primary_provider' => $providerId,
                    'customer_price' => (float)$unitPrice,
                    'eligible_details' => [[
                        'provider_id' => $providerId,
                        'endpoint' => $endpoint,
                        'wholesale_cost' => (float)$expectedWholesale,
                    ]],
                ];
                if ($altAllowed) {
                    $batchItemPlan['eligible_details'][] = [
                        'provider_id' => $altPid,
                        'endpoint' => (string)($altSpec['endpoint'] ?? $endpoint),
                        'wholesale_cost' => (float)$altWholesale,
                    ];
                }
                $execItem = \HambakTech\Services\IntelligentRoutingService::executeWithFailover(
                    $this->db,
                    $batchItemPlan,
                    $item['payment_reference'],
                    function (string $candPid, array $cand, string $attemptRef) use ($serviceKey, $item, $effectiveSubType, $fallbackSubType, $endpoint): array {
                        $candPayload = ['nin' => $item['nin'], 'reference' => $attemptRef];
                        if ($candPid === '2sureverify') {
                            $candPayload['sub_type'] = $attemptRef === $item['payment_reference'] ? ($effectiveSubType ?? $fallbackSubType) : $fallbackSubType;
                        }
                        $candEp = (string)($cand['endpoint'] ?? $endpoint);
                        return $this->resolveAdapter($candPid)->submitAdditionalService($serviceKey, $candPayload, [], $candEp);
                    },
                    'AdditionalBatchValidation:' . $serviceKey
                );
                $itemProviderId = (string)$execItem['provider_id'];
                $itemEndpoint = (string)($execItem['endpoint'] ?: $endpoint);
                $itemExpectedWholesale = (float)($execItem['expected_wholesale'] ?: $expectedWholesale);
                $itemAdapter = $this->resolveAdapter($itemProviderId);
                $providerRes = (array)$execItem['provider_res'];
                $failoverTrace = (array)$execItem['failover_trace'];
                $didFailoverToTwoSure = !empty($execItem['used_failover']) && $itemProviderId === '2sureverify';

                $isUncertain = !empty($providerRes['uncertain_outcome']);
                $provRef = (string)($providerRes['reference'] ?? $item['payment_reference']);
                $provTxId = !empty($providerRes['provider_transaction_id']) ? (string)$providerRes['provider_transaction_id'] : null;
                $costInfo = ProviderCostExtractor::extract($itemProviderId, $providerRes, $itemExpectedWholesale, $unitPrice, $orderMeta);
                $actualCost = $isUncertain ? 0.0 : (float)$costInfo['external_provider_cost'];
                $actualProfit = $isUncertain ? 0.0 : (float)$costInfo['hambak_margin'];
                $provMsgRaw = (string)($providerRes['message'] ?? '');
                $provMsg = ($isUncertain || ($provMsgRaw !== '' && Security::isInternalErrorMessage($provMsgRaw)))
                    ? Security::ERR_COMM_UNKNOWN
                    : $provMsgRaw;
                $rawForHistory = $providerRes['raw'] ?? $providerRes;
                if (!is_array($rawForHistory)) {
                    $rawForHistory = ['raw_value' => (string)$rawForHistory];
                }
                if ($isUncertain) {
                    $rawForHistory['_uncertain_outcome'] = true;
                    if (!empty($providerRes['diagnostic_message'])) {
                        $rawForHistory['_diagnostic_message'] = (string)$providerRes['diagnostic_message'];
                    }
                }
                if (!empty($failoverTrace)) {
                    $rawForHistory['_failover_trace'] = $failoverTrace;
                }
                $sanitizedInitResp = ProviderResponseSanitizer::appendEventHistory(
                    null,
                    $isUncertain ? 'initial_submit_uncertain' : 'initial_submit',
                    $rawForHistory,
                    $isUncertain ? 'unknown_pending_reconciliation' : (string)($providerRes['provider_status'] ?? $providerRes['status'] ?? 'pending')
                );

                if (!empty($providerRes['pending']) || !empty($providerRes['success']) || $isUncertain) {
                    if ($isUncertain) {
                        $newStatus = 'pending';
                        $provStatus = 'unknown_pending_reconciliation';
                    } else {
                        $normSubmit = StatusNormalizationService::normalizeFromProvider(
                            (string)($providerRes['status'] ?? $providerRes['provider_status'] ?? 'pending'),
                            ['pending' => !empty($providerRes['pending'])]
                        );
                        $newStatus = in_array($normSubmit, ['completed', 'processing', 'pending'], true) ? $normSubmit : 'pending';
                        $provStatus = (string)($providerRes['provider_status'] ?? $newStatus);
                    }
                    $updatedItemFields = $item['submitted_fields'];
                    if ($didFailoverToTwoSure && !isset($updatedItemFields['sub_type'])) {
                        $updatedItemFields['sub_type'] = $fallbackSubType;
                    }

                    $this->db->execute(
                        'UPDATE modification_requests
                         SET provider_id = :pid,
                             endpoint = :ep,
                             submitted_fields = :sfields,
                             provider_reference = :pr,
                             provider_transaction_id = COALESCE(:ptx, provider_transaction_id),
                             provider_status = :pst,
                             provider_remarks = :prem,
                             provider_response = :pres,
                             provider_cost = :pcost,
                             profit = :profit,
                             status = :st,
                             completed_at = CASE WHEN :st2 = "completed" THEN NOW() ELSE completed_at END,
                             updated_at = NOW()
                         WHERE id = :id',
                        [
                            'pid' => $itemProviderId,
                            'ep' => $itemEndpoint,
                            'sfields' => json_encode($updatedItemFields),
                            'pr' => $provRef,
                            'ptx' => $provTxId,
                            'pst' => $provStatus,
                            'prem' => $provMsg,
                            'pres' => $sanitizedInitResp,
                            'pcost' => $actualCost,
                            'profit' => $actualProfit,
                            'st' => $newStatus,
                            'st2' => $newStatus,
                            'id' => $itemId,
                        ]
                    );

                    $freshForDoc = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $itemId]);
                    if ($freshForDoc && ($newStatus === 'completed' || $this->hasSubstantiveProviderResult($providerRes))) {
                        ResultDocumentService::syncFromProviderPayload($this->db, 'modification', $freshForDoc, $providerRes, $itemAdapter->getAuthHeaders());
                    }

                    $this->appendStatusHistory(
                        $itemId,
                        null,
                        $newStatus,
                        'customer',
                        (string)$user['id'],
                        $newStatus === 'completed' ? 'Batch validation completed immediately' : 'Batch validation submitted to gateway queue',
                        true
                    );

                    if ($newStatus === 'completed') {
                        $completedCount++;
                    } else {
                        $pendingCount++;
                    }
                } else {
                    $wasAccepted = !empty($providerRes['accepted']);
                    $shouldRefund = !$wasAccepted || ($isRefundable === 1);
                    if ($shouldRefund) {
                        $refundRes = $this->issueSingleAtomicRefund(
                            $itemId,
                            $provMsg ?: 'Validation submission failed at upstream gateway.',
                            null,
                            'refunded'
                        );
                        $refundConfirmed = !empty($refundRes['refunded']);
                        $finalSt = $refundConfirmed ? 'refunded' : 'failed';
                        if ($refundConfirmed) {
                            $failedRefundedCount++;
                            $refundedAmount += $unitPrice;
                        }
                        $this->appendStatusHistory(
                            $itemId,
                            'pending',
                            $finalSt,
                            'provider',
                            null,
                            $refundConfirmed ? 'Rejected by gateway and refunded automatically' : 'Rejected by gateway; refund pending',
                            true
                        );
                    } else {
                        $this->db->execute(
                            'UPDATE modification_requests SET provider_reference = :pr, provider_status = "failed", provider_remarks = :prem, provider_response = :pres, status = "failed", updated_at = NOW() WHERE id = :id',
                            ['pr' => $provRef, 'prem' => $provMsg ?: 'Failed upstream', 'pres' => $sanitizedInitResp, 'id' => $itemId]
                        );
                        $this->appendStatusHistory($itemId, 'pending', 'failed', 'provider', null, 'Failed upstream', true);
                    }
                }

                $savedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $itemId]);
                if ($savedRow) {
                    $resultRequests[] = $this->formatRequestRow($savedRow, $isAdmin);
                }
                try {
                    \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('modification_requests', (string)$itemId);
                } catch (Throwable) {
                }
            }
        }

        FootprintService::record([
            'user_id' => $user['id'],
            'user_email' => $user['email'] ?? null,
            'user_name' => $user['full_name'] ?? null,
            'category' => 'service',
            'action' => 'NIN_VALIDATION_BATCH_SUBMITTED',
            'service_type' => $serviceKey,
            'reference' => $batchId,
            'provider' => $providerId,
            'status' => ($pendingCount > 0 ? 'processing' : ($completedCount > 0 ? 'completed' : 'refunded')),
            'amount' => round($totalAmount - $refundedAmount, 2),
            'metadata' => [
                'batch_id' => $batchId,
                'submitted_count' => count($validNins),
                'completed_count' => $completedCount,
                'pending_count' => $pendingCount,
                'failed_refunded_count' => $failedRefundedCount,
                'duplicates_ignored' => $duplicatesIgnored,
            ],
        ]);

        $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
        $finalBalance = $bal !== null ? $bal : ($debitResult['balance_after'] ?? null);

        Response::success([
            'batch_id' => $batchId,
            'submitted_count' => count($validNins),
            'accepted_count' => $completedCount + $pendingCount,
            'completed_count' => $completedCount,
            'pending_count' => $pendingCount,
            'failed_refunded_count' => $failedRefundedCount,
            'duplicates_ignored' => $duplicatesIgnored,
            'invalid_count' => count($invalidTokens),
            'invalid_tokens' => $invalidTokens,
            'unit_price' => $unitPrice,
            'total_charged' => $totalAmount,
            'refunded_amount' => round($refundedAmount, 2),
            'requests' => $resultRequests,
            'balance_after' => $finalBalance,
            'newBalance' => $finalBalance,
        ], ($completedCount + $pendingCount) > 0
            ? 'Submitted ' . ($completedCount + $pendingCount) . ' of ' . count($validNins) . ' NIN validation request(s).'
            : 'All submitted validation requests failed at gateway and were refunded.');
    }

    /**
     * POST /api/additional-services/batch
     * Multi-tracking-ID submission for ipe_clearance, nin_personalization, and nin_personalization_2.
     * Both TheGreenDome and 2SureVerify accept strictly one tracking_id/ticket_id per HTTP POST call,
     * so we parse/dedupe up to 100 tracking IDs, debit atomically once for the valid batch, create one
     * independent modification_requests row per tracking ID, and dispatch each item independently with
     * strict per-item failover and refund accounting.
     */
    public function submitBatchTracking(Request $request): void
    {
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $body = $request->getBody();
        $serviceKey = strtolower(trim((string)($body['service_key'] ?? '')));
        $canonServiceKey = ServiceVisibilityService::canonicalServiceKey($serviceKey) ?? $serviceKey;
        if ($canonServiceKey === 'nin_validation') {
            $this->submitBatchValidation($request);
            return;
        }
        $user = Auth::requireVerifiedEmail($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        if ($canonServiceKey !== '') {
            ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'additional_services', 'additional_services', $canonServiceKey);
            $rawSlipCheck = trim((string)($body['type'] ?? ($body['slip_type'] ?? ($body['fields']['type'] ?? ($body['fields']['slip_type'] ?? '')))));
            if ($rawSlipCheck !== '') {
                ServiceVisibilityService::assertAllowedOrForbidden($this->db, $user, 'additional_services', 'additional_services', $canonServiceKey, $rawSlipCheck);
            }
        }
        if (!in_array($canonServiceKey, ['ipe_clearance', 'nin_personalization', 'nin_personalization_2', 'nin_express_personalization'], true)) {
            Response::error('Batch tracking submission is supported for IPE Clearance and NIN Personalisation services.', 422);
        }
        $serviceKey = $canonServiceKey;

        $consentRaw = $body['consent'] ?? null;
        if (!filter_var($consentRaw, FILTER_VALIDATE_BOOLEAN)) {
            Response::error('You must accept the legal authorization and declaration checkbox before submitting.', 422);
        }

        // Parse & validate optional variant fields per provider API docs
        $requestedIpeSubType = strtolower(trim((string)($body['sub_type'] ?? ($body['fields']['sub_type'] ?? ''))));
        if ($serviceKey === 'ipe_clearance' && $requestedIpeSubType !== '' && !in_array($requestedIpeSubType, ['normal', 'nc_or_hit', 'block', 'modification'], true)) {
            Response::error('Invalid IPE clearance category selected.', 422);
        }

        $isBatchExpressService = ExpressSlipChainService::isExpressServiceKey($serviceKey);
        $isBatchPersService = in_array($serviceKey, [
            'nin_personalization',
            'personalization',
            'nin_personalization_2',
            'personalization_2',
            'nin_express_personalization',
            'express_personalization',
            'expresspersonalization',
        ], true);
        $rawSlipInput = trim((string)($body['type'] ?? ($body['slip_type'] ?? ($body['fields']['type'] ?? ($body['fields']['slip_type'] ?? '')))));
        if ($isBatchExpressService) {
            $slipType = ExpressSlipChainService::normalizeSlipType($rawSlipInput !== '' ? $rawSlipInput : ExpressSlipChainService::DEFAULT_SLIP_TYPE);
        } else {
            $slipType = strtolower($rawSlipInput !== '' ? $rawSlipInput : 'standard');
            if ($isBatchPersService && !in_array($slipType, ['standard', 'info', 'premium'], true)) {
                Response::error('Invalid personalisation slip type selected. Choose Standard, Information, or Premium.', 422);
            }
        }

        // Extract tracking IDs from array and/or delimited text
        $rawTokens = [];
        foreach (['tracking_ids', 'ticket_ids', 'ids'] as $arrKey) {
            if (is_array($body[$arrKey] ?? null)) {
                foreach ($body[$arrKey] as $item) {
                    $rawTokens[] = trim((string)$item);
                }
            }
        }
        $textSources = [
            $body['tracking_ids_text'] ?? '',
            $body['ticket_ids_text'] ?? '',
            $body['tracking_id'] ?? '',
            $body['ticket_id'] ?? '',
            $body['fields']['tracking_id'] ?? '',
            $body['fields']['ticket_id'] ?? '',
        ];
        foreach ($textSources as $src) {
            $s = trim((string)$src);
            if ($s !== '') {
                $split = preg_split('/[\s,;]+/', $s, -1, PREG_SPLIT_NO_EMPTY);
                if (is_array($split)) {
                    foreach ($split as $tok) {
                        $rawTokens[] = trim((string)$tok);
                    }
                }
            }
        }

        $validIds = [];
        $seen = [];
        $duplicatesIgnored = 0;
        $invalidTokens = [];

        foreach ($rawTokens as $tok) {
            if ($tok === '') {
                continue;
            }
            $clean = preg_replace('/\s+/', '', $tok) ?? '';
            if ($clean === '') {
                continue;
            }
            if (preg_match('/^[A-Za-z0-9\-_]{1,60}$/', $clean) === 1) {
                $dedupeKey = strtoupper($clean);
                if (isset($seen[$dedupeKey])) {
                    $duplicatesIgnored++;
                } else {
                    $seen[$dedupeKey] = true;
                    $validIds[] = $dedupeKey;
                }
            } elseif (count($invalidTokens) < 25) {
                $invalidTokens[] = mb_substr($tok, 0, 24);
            }
        }

        if (empty($validIds)) {
            Response::error('Please enter at least one valid NIMC Tracking / Ticket ID (alphanumeric characters).', 422, [
                'invalid_tokens' => $invalidTokens,
            ]);
        }
        if (count($validIds) > 100) {
            Response::error('A maximum of 100 unique tracking IDs is allowed per batch.', 422, [
                'valid_count' => count($validIds),
            ]);
        }

        $serviceRow = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key = :sk AND c.code = "additional_services"
             LIMIT 1',
            ['sk' => $serviceKey]
        );
        if (!$serviceRow) {
            Response::error('Selected service does not exist in active catalog.', 404);
        }
        if (empty($serviceRow['is_active'])) {
            Response::error('This service is currently paused by administration.', 503);
        }

        $userRow = $this->db->fetchOne(
            'SELECT id, email, full_name, status, kyc_level, tier, transaction_pin_hash FROM users WHERE id = :id LIMIT 1',
            ['id' => $user['id']]
        );
        if (!$userRow || ($userRow['status'] ?? 'active') !== 'active') {
            Response::forbidden('Your account is currently not permitted to submit service requests.');
        }

        (new PinSecurityService($this->db))->requireValidPin($userRow, $body, 'identity_modification', $serviceKey);

        $unitPrice = (float)$serviceRow['selling_price'];
        $expectedWholesale = (float)$serviceRow['wholesale_cost'];
        $opsProviderOverride = \HambakTech\Services\AdminOpsContext::isActive()
            ? \HambakTech\Services\AdminOpsContext::getRequestedProviderId()
            : null;
        if (\HambakTech\Services\AdminOpsContext::isActive()) {
            $unitPrice = \HambakTech\Services\AdminOpsContext::requireUnitCost($serviceKey, $opsProviderOverride);
            $costSpec = \HambakTech\Services\AdminOpsContext::getCostSpec() ?? [];
            $expectedWholesale = round((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? $unitPrice), 2);
        } elseif ($serviceKey === 'ipe_clearance') {
            $effBatchSub = $requestedIpeSubType !== '' ? $requestedIpeSubType : 'normal';
            $requestedIpeSubType = $effBatchSub;
            $ipeResolved = $this->resolveActiveIpeSubtypePrice($effBatchSub, $unitPrice, $expectedWholesale);
            if ($ipeResolved === null) {
                Response::error('This IPE clearance category is currently unavailable. No funds were charged.', 503);
            }
            $unitPrice = $ipeResolved['selling_price'];
            $expectedWholesale = $ipeResolved['wholesale_cost'];
        }
        if ($unitPrice <= 0) {
            Response::error('Service pricing is not yet configured. Please contact support.', 422);
        }

        $routerService = new FulfilmentRouterService($this->db);
        $route = $routerService->resolveRoute($serviceKey, $opsProviderOverride);
        if (!$route) {
            Response::error(Security::ERR_NO_SUPPORTED_PROVIDER, 503);
        }

        $isManualRoute = (($route['fulfilment_mode'] ?? '') === 'internal_manual');
        if ($isManualRoute) {
            $check = $routerService->canRouteManual($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('BatchTrackingRouting', (string)($check['reason'] ?? 'Manual routing rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? Security::ERR_SERVICE_UNAVAILABLE), (int)($check['code'] ?? 503));
            }
        } else {
            if ($opsProviderOverride === null && $serviceKey === 'ipe_clearance') {
                $batchRouting = \HambakTech\Services\IntelligentRoutingService::evaluateOptionRouting(
                    $this->db,
                    $serviceKey,
                    'additional_services',
                    ['sub_type' => $requestedIpeSubType !== '' ? $requestedIpeSubType : 'normal'],
                    (float)$unitPrice,
                    false,
                    (string)($route['provider_id'] ?? null),
                    true
                );
                if (empty($batchRouting['ok'])) {
                    $httpStatus = ($batchRouting['error_code'] ?? '') === 'OPTION_UNSUPPORTED' ? 422 : 503;
                    Response::error(
                        (string)($batchRouting['customer_message'] ?? \HambakTech\Services\IntelligentRoutingService::SAFE_MSG_NOT_CHARGED),
                        $httpStatus
                    );
                }
                if (!empty($batchRouting['selected_provider'])) {
                    $selPid = (string)$batchRouting['selected_provider'];
                    if (strtolower($selPid) !== strtolower((string)($route['provider_id'] ?? ''))) {
                        $switchedRoute = $routerService->resolveRoute($serviceKey, $selPid);
                        if ($switchedRoute) {
                            $route = $switchedRoute;
                        }
                    }
                    if (!empty($batchRouting['resolved_wholesale_cost']) && (float)$batchRouting['resolved_wholesale_cost'] > 0) {
                        $expectedWholesale = (float)$batchRouting['resolved_wholesale_cost'];
                    }
                }
            }
            $check = $routerService->canDispatchExternal($route);
            if (empty($check['allowed'])) {
                Security::logPrivateError('BatchTrackingRouting', (string)($check['reason'] ?? 'External dispatch rejected'), ['service_key' => $serviceKey]);
                Response::error((string)($check['customer_message'] ?? Security::ERR_SERVICE_UNAVAILABLE), (int)($check['code'] ?? 503));
            }
        }

        $orderMeta = $routerService->buildOrderRoutingMetadata($route);
        $mappingSpec = $this->getMappingSpec($serviceKey, $route['provider_id'] ?? null)
            ?? TwoSureVerifyAdapter::getAdditionalMappingSpec($serviceKey)
            ?? TheGreenDomeAdapter::getAdditionalMappingSpec($serviceKey)
            ?? [];
        $isRefundable = array_key_exists('is_refundable', $serviceRow)
            ? (int)(bool)(int)$serviceRow['is_refundable']
            : (int)(bool)($mappingSpec['is_refundable'] ?? true);

        $providerId = strtolower(trim((string)$orderMeta['provider_id']));
        $providerSpec = $this->getMappingSpec($serviceKey, $providerId) ?? $mappingSpec;
        $orderEp = trim((string)($orderMeta['endpoint'] ?? ''));
        if ($orderEp !== '' && ($providerId !== 'thegreendome' || !str_contains(strtolower($orderEp), '/api/v1/'))) {
            $endpoint = $orderEp;
        } else {
            $endpoint = (string)($providerSpec['endpoint'] ?? ($mappingSpec['endpoint'] ?? ''));
        }
        $etaText = (string)(!empty($serviceRow['estimated_turnaround']) ? $serviceRow['estimated_turnaround'] : '24 – 72 Hours');
        $persistedUnitCost = $isManualRoute ? (float)$orderMeta['internal_fulfilment_cost'] : $expectedWholesale;
        $unitProfit = max(0.0, round($unitPrice - $persistedUnitCost, 2));

        $pricingSafeguard = new \HambakTech\Services\PricingSafeguardService($this->db);
        $pricingSafeguard->enforceOrRespond([
            'service_domain' => 'service_catalogue',
            'service_key' => $serviceKey,
            'service_name' => (string)($serviceRow['name'] ?? $serviceKey),
            'provider_id' => $providerId,
            'fulfilment_mode' => $isManualRoute ? 'internal_manual' : (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
            'is_active' => true,
            'customer_price' => $unitPrice,
            'provider_cost' => $expectedWholesale,
            'internal_fulfilment_cost' => (float)($orderMeta['internal_fulfilment_cost'] ?? $serviceRow['internal_fulfilment_cost'] ?? 0),
            'user_id' => (string)$user['id'],
            'include_referral_commission' => true,
        ]);

        $rawIdemp = trim((string)($request->header('X-Idempotency-Key') ?: ($body['idempotency_key'] ?? $body['batch_idempotency_key'] ?? '')));
        $batchIdempKey = $rawIdemp !== '' ? mb_substr($rawIdemp, 0, 80) : null;
        if ($batchIdempKey !== null) {
            $existingBatchRows = $this->db->fetchAll(
                'SELECT * FROM modification_requests
                 WHERE user_id = :uid AND identity_type = "ADDITIONAL" AND service_key = :sk
                   AND JSON_UNQUOTE(JSON_EXTRACT(submitted_fields, "$.batch_idempotency_key")) = :bkey
                 ORDER BY created_at DESC',
                ['uid' => $user['id'], 'sk' => $serviceKey, 'bkey' => $batchIdempKey]
            );
            if (!empty($existingBatchRows)) {
                $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
                $formattedReplay = array_map(fn ($r) => $this->formatRequestRow($r, $isAdmin), $existingBatchRows);
                Response::success([
                    'idempotent_replay' => true,
                    'batch_id' => (string)($formattedReplay[0]['submitted_fields']['batch_id'] ?? $batchIdempKey),
                    'submitted_count' => count($formattedReplay),
                    'accepted_count' => count(array_filter($formattedReplay, static fn ($r) => in_array((string)($r['status'] ?? ''), ['completed', 'processing', 'pending'], true))),
                    'completed_count' => count(array_filter($formattedReplay, static fn ($r) => (string)($r['status'] ?? '') === 'completed')),
                    'pending_count' => count(array_filter($formattedReplay, static fn ($r) => in_array((string)($r['status'] ?? ''), ['processing', 'pending'], true))),
                    'failed_count' => count(array_filter($formattedReplay, static fn ($r) => (string)($r['status'] ?? '') === 'failed')),
                    'failed_refunded_count' => count(array_filter($formattedReplay, static fn ($r) => (string)($r['status'] ?? '') === 'refunded')),
                    'duplicates_ignored' => $duplicatesIgnored,
                    'invalid_count' => count($invalidTokens),
                    'unit_price' => $unitPrice,
                    'total_charged' => round(count($formattedReplay) * $unitPrice, 2),
                    'requests' => $formattedReplay,
                    'balance_after' => $bal,
                    'newBalance' => $bal,
                ], 'Batch tracking request already submitted.');
                return;
            }
        }

        $prefix = $serviceKey === 'ipe_clearance' ? 'IPEB' : 'PRSB';
        $batchId = $prefix . '_' . date('YmdHis') . '_' . strtoupper(bin2hex(random_bytes(3)));
        $batchPayRef = 'ADDBATCH_' . date('YmdHis') . '_' . strtoupper(bin2hex(random_bytes(3)));
        $totalAmount = round(count($validIds) * $unitPrice, 2);
        $txIdempKey = $batchIdempKey !== null ? 'addtrkb:' . hash('sha256', (string)$user['id'] . '|' . $serviceKey . '|' . $batchIdempKey) : null;

        $preparedItems = [];
        foreach ($validIds as $idx => $trkId) {
            $itemId = Security::generateUuid();
            $itemReqNo = 'ADD-' . $prefix . '-' . date('ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
            $itemPayRef = $batchPayRef . '_' . str_pad((string)($idx + 1), 3, '0', STR_PAD_LEFT);
            $itemIdempKey = $batchIdempKey !== null ? mb_substr($batchIdempKey . ':' . ($idx + 1), 0, 120) : null;

            $itemFields = [
                'batch_id' => $batchId,
                'batch_index' => $idx + 1,
                'batch_size' => count($validIds),
                'batch_idempotency_key' => $batchIdempKey,
            ];
            if ($serviceKey === 'ipe_clearance') {
                $itemFields['tracking_id'] = $trkId;
                if (!$isManualRoute && $providerId === '2sureverify') {
                    $itemFields['ticket_id'] = $trkId;
                    $itemFields['sub_type'] = $requestedIpeSubType !== '' ? $requestedIpeSubType : 'normal';
                }
            } elseif ($isBatchPersService && $providerId === '2sureverify') {
                $itemFields['tracking_id'] = $trkId;
                $itemFields['type'] = $slipType;
                $itemFields['slip_type'] = $slipType;
            } else {
                $itemFields['tracking_id'] = $trkId;
            }

            $preparedItems[] = [
                'id' => $itemId,
                'request_number' => $itemReqNo,
                'payment_reference' => $itemPayRef,
                'idempotency_key' => $itemIdempKey,
                'tracking_id' => $trkId,
                'masked_identifier' => $this->maskIdentifier($trkId),
                'submitted_fields' => $itemFields,
            ];
        }

        try {
            $debitResult = $this->db->withTransaction(function (Database $db) use (
                $user,
                $totalAmount,
                $unitPrice,
                $batchPayRef,
                $batchId,
                $txIdempKey,
                $serviceRow,
                $serviceKey,
                $preparedItems,
                $isManualRoute,
                $expectedWholesale,
                $unitProfit,
                $isRefundable,
                $providerId,
                $endpoint,
                $etaText,
                $orderMeta
            ) {
                $debitRes = $this->walletService->debit(
                    (string)$user['id'],
                    $totalAmount,
                    'additional_services',
                    $batchPayRef,
                    "{$serviceRow['name']} Batch (" . count($preparedItems) . " Tracking IDs) [{$batchId}]",
                    'internal',
                    [
                        'batch_id' => $batchId,
                        'count' => count($preparedItems),
                        'service_key' => $serviceKey,
                        'identity_type' => 'ADDITIONAL',
                        'fulfilment_mode' => $orderMeta['fulfilment_mode'],
                    ],
                    $txIdempKey
                );

                foreach ($preparedItems as $item) {
                    try {
                        $db->execute(
                            'INSERT INTO modification_requests
                             (id, request_number, user_id, identity_type, service_key, service_name, masked_identifier, submitted_fields, supporting_documents,
                              customer_price, provider_cost, internal_fulfilment_cost, profit, is_refundable, provider_id, endpoint,
                              fulfilment_mode, routing_snapshot, sla_due_at,
                              payment_reference, idempotency_key, estimated_completion_text, status, created_at)
                             VALUES
                             (:id, :rno, :uid, "ADDITIONAL", :sk, :snm, :mid, :sfields, "[]",
                              :cprice, :pcost, :icost, :profit, :iref, :pid, :ep,
                              :fmode, :rsnap, :sladue,
                              :pref, :ikey, :eta, "pending", NOW())',
                            [
                                'id' => $item['id'],
                                'rno' => $item['request_number'],
                                'uid' => $user['id'],
                                'sk' => $serviceKey,
                                'snm' => $serviceRow['name'],
                                'mid' => $item['masked_identifier'],
                                'sfields' => json_encode($item['submitted_fields']),
                                'cprice' => $unitPrice,
                                'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                                'icost' => $orderMeta['internal_fulfilment_cost'],
                                'profit' => $unitProfit,
                                'iref' => $isRefundable,
                                'pid' => $providerId,
                                'ep' => $endpoint,
                                'fmode' => $orderMeta['fulfilment_mode'],
                                'rsnap' => $orderMeta['routing_snapshot_json'],
                                'sladue' => $orderMeta['sla_due_at'],
                                'pref' => $item['payment_reference'],
                                'ikey' => $item['idempotency_key'],
                                'eta' => $etaText,
                            ]
                        );
                    } catch (Throwable) {
                        $db->execute(
                            'INSERT INTO modification_requests
                             (id, request_number, user_id, identity_type, service_key, service_name, masked_identifier, submitted_fields, supporting_documents,
                              customer_price, provider_cost, profit, is_refundable, provider_id, endpoint, payment_reference, idempotency_key, estimated_completion_text, status, created_at)
                             VALUES
                             (:id, :rno, :uid, "ADDITIONAL", :sk, :snm, :mid, :sfields, "[]",
                              :cprice, :pcost, :profit, :iref, :pid, :ep, :pref, :ikey, :eta, "pending", NOW())',
                            [
                                'id' => $item['id'],
                                'rno' => $item['request_number'],
                                'uid' => $user['id'],
                                'sk' => $serviceKey,
                                'snm' => $serviceRow['name'],
                                'mid' => $item['masked_identifier'],
                                'sfields' => json_encode($item['submitted_fields']),
                                'cprice' => $unitPrice,
                                'pcost' => $isManualRoute ? 0.00 : $expectedWholesale,
                                'profit' => $unitProfit,
                                'iref' => $isRefundable,
                                'pid' => $providerId,
                                'ep' => $endpoint,
                                'pref' => $item['payment_reference'],
                                'ikey' => $item['idempotency_key'],
                                'eta' => $etaText,
                            ]
                        );
                    }
                }

                return $debitRes;
            });
        } catch (Throwable $e) {
            if (\HambakTech\Services\AdminOpsContext::isActive() && in_array((int)$e->getCode(), [402, 503], true)) {
                Response::error($e->getMessage(), (int)$e->getCode());
            }
            $errMsg = Security::sanitizeWalletDebitError($e);
            $status = Security::isCustomerWalletInsufficient($e) ? 400 : 500;
            Response::error($errMsg, $status);
        }

        $completedCount = 0;
        $pendingCount = 0;
        $failedCount = 0;
        $failedRefundedCount = 0;
        $refundedAmount = 0.0;
        $resultRequests = [];

        if ($isManualRoute) {
            foreach ($preparedItems as $item) {
                $this->appendStatusHistory(
                    $item['id'],
                    null,
                    'pending',
                    'customer',
                    (string)$user['id'],
                    'Submitted in batch for manual processing',
                    true
                );
                $pendingCount++;
                $savedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $item['id']]);
                if ($savedRow) {
                    $resultRequests[] = $this->formatRequestRow($savedRow, $isAdmin);
                }
            }
        } else {
            $altPid = $providerId === 'thegreendome' ? '2sureverify' : 'thegreendome';
            $altProvRow = $this->db->fetchOne('SELECT * FROM providers WHERE id = :id LIMIT 1', ['id' => $altPid]);
            $altActive = $altProvRow && !empty($altProvRow['is_active']);
            $altHasCreds = $altProvRow && $routerService->hasProviderCredentials($altPid, $altProvRow);
            $altSpec = $this->getMappingSpec($serviceKey, $altPid);
            $altSupported = $altSpec !== null && ($altPid !== 'thegreendome' || FulfilmentRouterService::isSupportedByTheGreenDome($serviceKey, 'additional_services'));
            $altAllowed = false;
            $altWholesale = $expectedWholesale;
            $allowBatchFailover = !(\HambakTech\Services\AdminOpsContext::isActive() && \HambakTech\Services\AdminOpsContext::getRequestedProviderId() !== null);
            if ($allowBatchFailover && $altActive && $altHasCreds && $altSupported) {
                $altCostRow = $this->db->fetchOne(
                    'SELECT wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk AND is_active = 1 LIMIT 1',
                    ['pid' => $altPid, 'sk' => $serviceKey]
                );
                $altWholesale = ($altCostRow && is_numeric($altCostRow['wholesale_cost']) && (float)$altCostRow['wholesale_cost'] > 0)
                    ? (float)$altCostRow['wholesale_cost']
                    : (float)($altSpec['wholesale_cost'] ?? ($altSpec['default_cost'] ?? $expectedWholesale));
                $altSg = $pricingSafeguard->evaluate([
                    'service_domain' => 'service_catalogue',
                    'service_key' => $serviceKey,
                    'service_name' => (string)($serviceRow['name'] ?? $serviceKey),
                    'provider_id' => $altPid,
                    'fulfilment_mode' => (string)($orderMeta['fulfilment_mode'] ?? 'provider_async'),
                    'is_active' => true,
                    'customer_price' => $unitPrice,
                    'provider_cost' => $altWholesale,
                    'internal_fulfilment_cost' => 0.0,
                    'user_id' => (string)$user['id'],
                    'include_referral_commission' => true,
                ]);
                $altAllowed = !empty($altSg['allowed']);
            }

            foreach ($preparedItems as $item) {
                $itemId = $item['id'];
                $batchItemPlan = [
                    'service_key' => $serviceKey,
                    'primary_provider' => $providerId,
                    'customer_price' => (float)$unitPrice,
                    'eligible_details' => [[
                        'provider_id' => $providerId,
                        'endpoint' => $endpoint,
                        'wholesale_cost' => (float)$expectedWholesale,
                    ]],
                ];
                if ($altAllowed) {
                    // For IPE clearance batches, only allow TheGreenDome fallback when sub_type is empty or 'normal'
                    $itemSub = strtolower(trim((string)($item['submitted_fields']['sub_type'] ?? 'normal')));
                    $altSupportsItem = !($altPid === 'thegreendome' && $serviceKey === 'ipe_clearance' && $itemSub !== '' && $itemSub !== 'normal');
                    if ($altSupportsItem) {
                        $batchItemPlan['eligible_details'][] = [
                            'provider_id' => $altPid,
                            'endpoint' => (string)($altSpec['endpoint'] ?? $endpoint),
                            'wholesale_cost' => (float)$altWholesale,
                        ];
                    }
                }
                $execItem = \HambakTech\Services\IntelligentRoutingService::executeWithFailover(
                    $this->db,
                    $batchItemPlan,
                    $item['payment_reference'],
                    function (string $candPid, array $cand, string $attemptRef) use ($serviceKey, $item, $endpoint): array {
                        $candEp = (string)($cand['endpoint'] ?? $endpoint);
                        return $this->resolveAdapter($candPid)->submitAdditionalService(
                            $serviceKey,
                            array_merge($item['submitted_fields'], ['reference' => $attemptRef]),
                            [],
                            $candEp
                        );
                    },
                    'AdditionalBatch:' . $serviceKey
                );
                $itemProviderId = (string)$execItem['provider_id'];
                $itemEndpoint = (string)($execItem['endpoint'] ?: $endpoint);
                $itemExpectedWholesale = (float)($execItem['expected_wholesale'] ?: $expectedWholesale);
                $itemAdapter = $this->resolveAdapter($itemProviderId);
                $providerRes = (array)$execItem['provider_res'];
                $failoverTrace = (array)$execItem['failover_trace'];

                $isUncertain = !empty($providerRes['uncertain_outcome']);
                $provRef = (string)($providerRes['reference'] ?? $item['payment_reference']);
                $provTxId = !empty($providerRes['provider_transaction_id']) ? (string)$providerRes['provider_transaction_id'] : null;
                $costInfo = ProviderCostExtractor::extract($itemProviderId, $providerRes, $itemExpectedWholesale, $unitPrice, $orderMeta);
                $actualCost = $isUncertain ? 0.0 : (float)$costInfo['external_provider_cost'];
                $actualProfit = $isUncertain ? 0.0 : (float)$costInfo['hambak_margin'];
                $provMsgRaw = (string)($providerRes['message'] ?? '');
                $provMsg = ($isUncertain || ($provMsgRaw !== '' && Security::isInternalErrorMessage($provMsgRaw)))
                    ? Security::ERR_COMM_UNKNOWN
                    : $provMsgRaw;
                $rawForHistory = $providerRes['raw'] ?? $providerRes;
                if (!is_array($rawForHistory)) {
                    $rawForHistory = ['raw_value' => (string)$rawForHistory];
                }
                if ($isUncertain) {
                    $rawForHistory['_uncertain_outcome'] = true;
                    if (!empty($providerRes['diagnostic_message'])) {
                        $rawForHistory['_diagnostic_message'] = (string)$providerRes['diagnostic_message'];
                    }
                }
                if (!empty($failoverTrace)) {
                    $rawForHistory['_failover_trace'] = $failoverTrace;
                }
                $sanitizedInitResp = ProviderResponseSanitizer::appendEventHistory(
                    null,
                    $isUncertain ? 'initial_submit_uncertain' : 'initial_submit',
                    $rawForHistory,
                    $isUncertain ? 'unknown_pending_reconciliation' : (string)($providerRes['provider_status'] ?? $providerRes['status'] ?? 'pending')
                );

                if (!empty($providerRes['pending']) || !empty($providerRes['success']) || $isUncertain) {
                    if ($isUncertain) {
                        $newStatus = 'pending';
                        $provStatus = 'unknown_pending_reconciliation';
                    } else {
                        $normSubmit = StatusNormalizationService::normalizeFromProvider(
                            (string)($providerRes['status'] ?? $providerRes['provider_status'] ?? 'pending'),
                            ['pending' => !empty($providerRes['pending'])]
                        );
                        $newStatus = in_array($normSubmit, ['completed', 'processing', 'pending'], true) ? $normSubmit : 'pending';
                        $provStatus = (string)($providerRes['provider_status'] ?? $newStatus);
                    }

                    $this->db->execute(
                        'UPDATE modification_requests
                         SET provider_id = :pid,
                             endpoint = :ep,
                             provider_reference = :pr,
                             provider_transaction_id = COALESCE(:ptx, provider_transaction_id),
                             provider_status = :pst,
                             provider_remarks = :prem,
                             provider_response = :pres,
                             provider_cost = :pcost,
                             profit = :profit,
                             status = :st,
                             completed_at = CASE WHEN :st2 = "completed" THEN NOW() ELSE completed_at END,
                             updated_at = NOW()
                         WHERE id = :id',
                        [
                            'pid' => $itemProviderId,
                            'ep' => $itemEndpoint,
                            'pr' => $provRef,
                            'ptx' => $provTxId,
                            'pst' => $provStatus,
                            'prem' => $provMsg,
                            'pres' => $sanitizedInitResp,
                            'pcost' => $actualCost,
                            'profit' => $actualProfit,
                            'st' => $newStatus,
                            'st2' => $newStatus,
                            'id' => $itemId,
                        ]
                    );

                    $freshForDoc = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $itemId]);
                    if ($freshForDoc && $itemProviderId === 'thegreendome' && ExpressSlipChainService::isExpressServiceKey($serviceKey)) {
                        $execCtx = \HambakTech\Services\AdminOpsContext::isActive() ? 'ADMIN_INTERNAL' : 'CUSTOMER';
                        ExpressSlipChainService::registerPendingOrder($this->db, $freshForDoc, $slipType, $execCtx);
                    }
                    if ($freshForDoc && ($newStatus === 'completed' || $this->hasSubstantiveProviderResult($providerRes))) {
                        ResultDocumentService::syncFromProviderPayload($this->db, 'modification', $freshForDoc, $providerRes, $itemAdapter->getAuthHeaders());
                        if ($newStatus === 'completed' && $itemProviderId === 'thegreendome' && ExpressSlipChainService::isExpressServiceKey($serviceKey)) {
                            ExpressSlipChainService::fulfilAfterPrimaryCompletion($this->db, $freshForDoc, $providerRes, false);
                        }
                    }

                    $this->appendStatusHistory(
                        $itemId,
                        null,
                        $newStatus,
                        'customer',
                        (string)$user['id'],
                        $newStatus === 'completed' ? 'Batch request completed immediately' : 'Batch tracking request submitted to gateway queue',
                        true
                    );

                    if ($newStatus === 'completed') {
                        $completedCount++;
                    } else {
                        $pendingCount++;
                    }
                } else {
                    $wasAccepted = !empty($providerRes['accepted']);
                    // Refund ONLY if never accepted upstream, OR if the service is refundable
                    $shouldRefund = !$wasAccepted || ($isRefundable === 1);
                    if ($shouldRefund) {
                        $refundRes = $this->issueSingleAtomicRefund(
                            $itemId,
                            $provMsg ?: 'Request submission failed at upstream gateway.',
                            null,
                            'refunded'
                        );
                        $refundConfirmed = !empty($refundRes['refunded']);
                        $finalSt = $refundConfirmed ? 'refunded' : 'failed';
                        if ($refundConfirmed) {
                            $failedRefundedCount++;
                            $refundedAmount += $unitPrice;
                        } else {
                            $failedCount++;
                        }
                        $this->appendStatusHistory(
                            $itemId,
                            'pending',
                            $finalSt,
                            'provider',
                            null,
                            $refundConfirmed ? 'Rejected by gateway and refunded automatically' : 'Rejected by gateway; refund pending',
                            true
                        );
                    } else {
                        $failedCount++;
                        $this->db->execute(
                            'UPDATE modification_requests SET provider_reference = :pr, provider_status = "failed", provider_remarks = :prem, provider_response = :pres, status = "failed", updated_at = NOW() WHERE id = :id',
                            ['pr' => $provRef, 'prem' => $provMsg ?: 'Failed upstream (non-refundable)', 'pres' => $sanitizedInitResp, 'id' => $itemId]
                        );
                        $this->appendStatusHistory($itemId, 'pending', 'failed', 'provider', null, 'Failed upstream (non-refundable)', true);
                    }
                }

                $savedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $itemId]);
                if ($savedRow) {
                    $resultRequests[] = $this->formatRequestRow($savedRow, $isAdmin);
                }
                try {
                    \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('modification_requests', (string)$itemId);
                } catch (Throwable) {
                }
            }
        }

        FootprintService::record([
            'user_id' => $user['id'],
            'user_email' => $user['email'] ?? null,
            'user_name' => $user['full_name'] ?? null,
            'category' => 'service',
            'action' => 'ADDITIONAL_TRACKING_BATCH_SUBMITTED',
            'service_type' => $serviceKey,
            'reference' => $batchId,
            'provider' => $providerId,
            'status' => ($pendingCount > 0 ? 'processing' : ($completedCount > 0 ? 'completed' : ($failedRefundedCount > 0 ? 'refunded' : 'failed'))),
            'amount' => round($totalAmount - $refundedAmount, 2),
            'metadata' => [
                'batch_id' => $batchId,
                'submitted_count' => count($validIds),
                'completed_count' => $completedCount,
                'pending_count' => $pendingCount,
                'failed_count' => $failedCount,
                'failed_refunded_count' => $failedRefundedCount,
                'duplicates_ignored' => $duplicatesIgnored,
                'is_refundable' => (bool)$isRefundable,
            ],
        ]);

        $bal = \HambakTech\Services\AdminOpsContext::getCurrentWalletBalance($this->db, (string)$user['id']);
        $finalBalance = $bal !== null ? $bal : ($debitResult['balance_after'] ?? null);

        $acceptedTotal = $completedCount + $pendingCount;
        $msg = $acceptedTotal > 0
            ? "Submitted {$acceptedTotal} of " . count($validIds) . " {$serviceRow['name']} request(s)."
            : ($failedRefundedCount > 0
                ? 'All submitted requests failed at gateway before acceptance and were refunded.'
                : 'All submitted requests failed at gateway.');

        Response::success([
            'batch_id' => $batchId,
            'service_key' => $serviceKey,
            'submitted_count' => count($validIds),
            'accepted_count' => $acceptedTotal,
            'completed_count' => $completedCount,
            'pending_count' => $pendingCount,
            'failed_count' => $failedCount,
            'failed_refunded_count' => $failedRefundedCount,
            'duplicates_ignored' => $duplicatesIgnored,
            'invalid_count' => count($invalidTokens),
            'invalid_tokens' => $invalidTokens,
            'unit_price' => $unitPrice,
            'total_charged' => $totalAmount,
            'refunded_amount' => round($refundedAmount, 2),
            'requests' => $resultRequests,
            'balance_after' => $finalBalance,
            'newBalance' => $finalBalance,
        ], $msg);
    }

    /**
     * POST /api/additional-services/validation/check-nin
     * Looks up a single 11-digit NIN validation record for the authenticated customer,
     * polls live status against the upstream provider, and returns normalized table fields.
     */
    public function manualCheckNinValidation(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $body = $request->getBody();

        $ninDigits = preg_replace('/\D/', '', trim((string)($body['nin'] ?? ''))) ?? '';
        if (strlen($ninDigits) !== 11) {
            Response::error('Please enter a valid 11-digit NIN to check result.', 422);
        }

        $maskedNin = $this->maskIdentifier($ninDigits);
        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests
             WHERE user_id = :uid
               AND identity_type = "ADDITIONAL"
               AND service_key = "nin_validation"
               AND (
                   JSON_UNQUOTE(JSON_EXTRACT(submitted_fields, "$.nin")) = :nin
                   OR (
                       COALESCE(JSON_UNQUOTE(JSON_EXTRACT(submitted_fields, "$.nin")), "") = ""
                       AND masked_identifier = :mid
                   )
               )
             ORDER BY created_at DESC
             LIMIT 1',
            [
                'uid' => $user['id'],
                'nin' => $ninDigits,
                'mid' => $maskedNin,
            ]
        );

        if ($row) {
            $syncMessage = 'Current validation status retrieved.';
            if (!FulfilmentRouterService::isInternalManualOrder($row)) {
                $sync = $this->syncProviderStatusForRow($row, $isAdmin ? (string)$user['id'] : null);
                $row = $sync['row'] ?? $row;
                $syncMessage = (string)($sync['message'] ?? $syncMessage);
            }
            $formatted = $this->formatRequestRow($row, $isAdmin);
            $lookup = $this->buildValidationLookupSummary($formatted, $ninDigits);

            Response::success([
                'found' => true,
                'request' => $formatted,
                'lookup' => $lookup,
            ], $syncMessage);
            return;
        }

        // Read-only fallback lookup against TheGreenDome's documented free webhook endpoint (admins only to protect cross-customer PII)
        if ($isAdmin) {
            $gdRow = $this->db->fetchOne('SELECT * FROM providers WHERE id = "thegreendome" LIMIT 1');
            $routerService = new FulfilmentRouterService($this->db);
            if ($gdRow && !empty($gdRow['is_active']) && $routerService->hasProviderCredentials('thegreendome', $gdRow)) {
                $gdAdapter = new TheGreenDomeAdapter();
                if ($gdAdapter->hasCredentials()) {
                    $res = $gdAdapter->checkStatus($ninDigits, 'nin_validation', null, ['nin' => $ninDigits]);
                    $extracted = ResultDocumentService::extractProviderResult($res);
                    $details = $extracted['result_details'] ?? [];
                    $statusVal = (string)($res['status'] ?? 'pending');
                    $reply = trim((string)($details['reply'] ?? $details['remarks'] ?? $res['message'] ?? ''));

                    if (!empty($res['upstream_unavailable'])) {
                        Response::success([
                            'found' => false,
                            'request' => null,
                            'lookup' => [
                                'nin' => $ninDigits,
                                'status' => 'not_found',
                                'sent_at' => null,
                                'name' => null,
                                'dob' => null,
                                'tracking_id' => null,
                                'reply' => 'No validation submission found for this NIN yet.',
                            ],
                        ], 'No previous validation submission found for this NIN in your ledger.');
                        return;
                    }

                    $safeReply = $reply !== '' ? $this->sanitizeCustomerError($reply) : '';
                    $transientPhotoDataUri = null;
                    foreach ((array)($extracted['extracted_photos'] ?? []) as $ep) {
                        $decP = ResultDocumentService::decodeAndValidateProviderImageBase64((string)($ep['base64'] ?? ''), (string)($ep['mime'] ?? ''));
                        if (!empty($decP['ok']) && is_string($decP['bytes'])) {
                            $transientPhotoDataUri = 'data:' . ($decP['mime'] ?: 'image/jpeg') . ';base64,' . base64_encode($decP['bytes']);
                            break;
                        }
                    }
                    Response::success([
                        'found' => !empty($res['success']) || !empty($extracted['tracking_id']) || !empty($details['name']),
                        'request' => null,
                        'lookup' => [
                            'nin' => $ninDigits,
                            'status' => $statusVal,
                            'sent_at' => $details['created_at'] ?? null,
                            'name' => $details['name'] ?? null,
                            'dob' => $details['dob'] ?? null,
                            'tracking_id' => $extracted['tracking_id'] ?? ($details['tracking_id'] ?? null),
                            'reply' => $safeReply !== '' ? $safeReply : null,
                            'has_photo' => $transientPhotoDataUri !== null,
                            'photo' => $transientPhotoDataUri,
                            'result_photo_document' => null,
                        ],
                    ], $safeReply !== '' ? $safeReply : 'Validation check completed.');
                    return;
                }
            }
        }

        Response::success([
            'found' => false,
            'request' => null,
            'lookup' => [
                'nin' => $ninDigits,
                'status' => 'not_found',
                'sent_at' => null,
                'name' => null,
                'dob' => null,
                'tracking_id' => null,
                'reply' => 'No previous validation submission found for this NIN in your history.',
            ],
        ], 'No previous validation submission found for this NIN.');
    }

    /**
     * POST /api/additional-services/check-tracking
     * Unified manual Tracking ID lookup for:
     * - ipe_clearance (with admin-only free TheGreenDome /ipe/ipe-webhook.php fallback)
     * - personalization (nin_personalization, nin_personalization_2, nin_express_personalization; admin-only free /personalization/personalization_check.php fallback)
     * - modification_clearance (DB owner/admin lookup + live sync against order's assigned provider)
     */
    public function manualCheckByTracking(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $body = $request->getBody();

        $rawTracking = strtoupper(trim((string)($body['tracking_id'] ?? '')));
        $cleanTracking = preg_replace('/[^A-Z0-9_-]/', '', $rawTracking) ?? '';
        if (strlen($cleanTracking) < 5 || strlen($cleanTracking) > 60) {
            Response::error('Please enter a valid Tracking ID (5 to 60 characters).', 422);
        }

        $groupRaw = strtolower(trim((string)($body['service_group'] ?? $body['service_key'] ?? '')));
        if (in_array($groupRaw, ['ipe', 'ipe_clearance'], true)) {
            $serviceGroup = 'ipe_clearance';
            $allowedKeys = ['ipe_clearance', 'ipe'];
            $gdFallbackKey = 'ipe_clearance';
        } elseif (in_array($groupRaw, ['modification', 'modification_clearance', 'mod_clearance'], true)) {
            $serviceGroup = 'modification_clearance';
            $allowedKeys = ['modification_clearance', 'mod_clearance'];
            $gdFallbackKey = '';
        } elseif (in_array($groupRaw, ['personalization', 'nin_personalization', 'nin_personalization_2', 'personalization_2', 'nin_express_personalization', 'express_personalization', 'expresspersonalization'], true)) {
            $serviceGroup = 'personalization';
            $allowedKeys = [
                'nin_personalization',
                'personalization',
                'nin_personalization_2',
                'personalization_2',
                'nin_express_personalization',
                'express_personalization',
                'expresspersonalization',
            ];
            $gdFallbackKey = in_array($groupRaw, ['nin_express_personalization', 'express_personalization', 'expresspersonalization'], true)
                ? 'nin_express_personalization'
                : 'nin_personalization';
        } else {
            $serviceGroup = 'all';
            $allowedKeys = [
                'ipe_clearance',
                'ipe',
                'modification_clearance',
                'mod_clearance',
                'nin_personalization',
                'personalization',
                'nin_personalization_2',
                'personalization_2',
                'nin_express_personalization',
                'express_personalization',
                'expresspersonalization',
            ];
            $gdFallbackKey = '';
        }

        $keyPlaceholders = [];
        $params = [
            't1' => $cleanTracking,
            't2' => $cleanTracking,
            't3' => $cleanTracking,
            't4' => $cleanTracking,
            't5' => $cleanTracking,
        ];
        foreach ($allowedKeys as $idx => $skVal) {
            $ph = 'sk_' . $idx;
            $keyPlaceholders[] = ':' . $ph;
            $params[$ph] = $skVal;
        }
        $ownerClause = $isAdmin ? '' : 'AND user_id = :uid';
        if (!$isAdmin) {
            $params['uid'] = $user['id'];
        }

        $sql = 'SELECT * FROM modification_requests
                WHERE identity_type = "ADDITIONAL"
                  ' . $ownerClause . '
                  AND LOWER(service_key) IN (' . implode(', ', $keyPlaceholders) . ')
                  AND (
                      UPPER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(submitted_fields, "$.tracking_id")), "")) = :t1
                      OR UPPER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(submitted_fields, "$.ticket_id")), "")) = :t2
                      OR UPPER(COALESCE(provider_tracking_id, "")) = :t3
                      OR UPPER(COALESCE(request_number, "")) = :t4
                      OR UPPER(COALESCE(provider_reference, "")) = :t5
                  )
                ORDER BY created_at DESC
                LIMIT 1';
        $row = $this->db->fetchOne($sql, $params);

        $buildLookupFromFormatted = function (array $formatted, string $fallbackTracking, string $svcGroup) use ($isAdmin): array {
            $fields = is_array($formatted['submitted_fields'] ?? null) ? $formatted['submitted_fields'] : [];
            $details = is_array($formatted['result_details'] ?? null) ? $formatted['result_details'] : [];
            $nested = is_array($details['response'] ?? null) ? $details['response'] : [];
            $pick = static function (array $cands): ?string {
                foreach ($cands as $c) {
                    if ($c !== null && !is_array($c) && !is_object($c)) {
                        $s = trim((string)$c);
                        if ($s !== '' && $s !== '—' && stripos($s, 'data:image/') !== 0) {
                            return $s;
                        }
                    }
                }
                return null;
            };
            $fullName = $pick([
                $details['name'] ?? null,
                $details['full_name'] ?? null,
                $details['fullname'] ?? null,
                $nested['name'] ?? null,
                $nested['full_name'] ?? null,
                $nested['fullname'] ?? null,
            ]);
            if ($fullName === null) {
                $fn = $pick([$details['firstname'] ?? null, $details['first_name'] ?? null, $nested['firstname'] ?? null, $nested['first_name'] ?? null]);
                $mn = $pick([$details['middlename'] ?? null, $details['middle_name'] ?? null, $nested['middlename'] ?? null, $nested['middle_name'] ?? null]);
                $sn = $pick([$details['surname'] ?? null, $details['last_name'] ?? null, $nested['surname'] ?? null, $nested['last_name'] ?? null]);
                $joined = trim(implode(' ', array_filter([$fn, $mn, $sn])));
                $fullName = $joined !== '' ? $joined : null;
            }
            $origTracking = $pick([
                $fields['tracking_id'] ?? null,
                $fields['ticket_id'] ?? null,
                $fallbackTracking,
            ]) ?: $fallbackTracking;
            $newTracking = $pick([
                $details['new_tracking_id'] ?? null,
                $details['new_id'] ?? null,
                $details['cleared_tracking_id'] ?? null,
                $nested['new_tracking_id'] ?? null,
            ]);
            $retTracking = $pick([
                $formatted['provider_tracking_id'] ?? null,
                $details['tracking_id'] ?? null,
            ]);
            if ($newTracking === null && $retTracking !== null && strtoupper($retTracking) !== strtoupper($origTracking)) {
                $newTracking = $retTracking;
            }
            $rawReply = $pick([
                $details['message'] ?? null,
                $details['reply'] ?? null,
                $details['remarks'] ?? null,
                $formatted['provider_remarks'] ?? null,
            ]);
            if ($rawReply !== null && !$isAdmin && Security::isInternalErrorMessage($rawReply)) {
                $rawReply = $this->sanitizeCustomerError($rawReply);
            }
            $skLower = strtolower(trim((string)($formatted['service_key'] ?? '')));
            $isExpress = !empty($formatted['is_express_report']) || in_array($skLower, ['nin_express_personalization', 'express_personalization', 'expresspersonalization'], true);
            return [
                'service_group' => $svcGroup === 'all' ? (str_contains($skLower, 'ipe') ? 'ipe_clearance' : (str_contains($skLower, 'mod') ? 'modification_clearance' : 'personalization')) : $svcGroup,
                'service_key' => (string)($formatted['service_key'] ?? ''),
                'tracking_id' => $origTracking,
                'new_tracking_id' => $newTracking,
                'name' => $fullName,
                'nin' => $pick([$details['nin'] ?? null, $nested['nin'] ?? null, $details['idNumber'] ?? null]),
                'dob' => $pick([$details['dob'] ?? null, $details['birthdate'] ?? null, $details['date_of_birth'] ?? null, $nested['dob'] ?? null]),
                'date' => $formatted['completed_at'] ?? $formatted['created_at'] ?? null,
                'status' => (string)($formatted['status'] ?? 'pending'),
                'is_express' => $isExpress,
                'reply' => $rawReply,
                'has_photo' => !empty($formatted['result_photo_document']),
                'photo' => null,
                'result_photo_document' => $formatted['result_photo_document'] ?? null,
                'report_layout' => $formatted['report_layout'] ?? null,
            ];
        };

        if ($row) {
            $syncMessage = 'Current status retrieved.';
            if (!FulfilmentRouterService::isInternalManualOrder($row)) {
                $sync = $this->syncProviderStatusForRow($row, $isAdmin ? (string)$user['id'] : null);
                $row = $sync['row'] ?? $row;
                $syncMessage = (string)($sync['message'] ?? $syncMessage);
            }
            $formatted = $this->formatRequestRow($row, $isAdmin);
            $lookup = $buildLookupFromFormatted($formatted, $cleanTracking, $serviceGroup);
            Response::success([
                'found' => true,
                'source' => 'ledger',
                'request' => $formatted,
                'lookup' => $lookup,
            ], $syncMessage);
            return;
        }

        // Admin-only read-only fallback against TheGreenDome's FREE status check endpoints
        // (/ipe/ipe-webhook.php and /personalization/personalization_check.php) — zero charge, zero cross-customer PII leak.
        if ($isAdmin && $gdFallbackKey !== '') {
            $gdRow = $this->db->fetchOne('SELECT * FROM providers WHERE id = "thegreendome" LIMIT 1');
            $routerService = new FulfilmentRouterService($this->db);
            if ($gdRow && !empty($gdRow['is_active']) && $routerService->hasProviderCredentials('thegreendome', $gdRow)) {
                $gdAdapter = new TheGreenDomeAdapter();
                if ($gdAdapter->hasCredentials()) {
                    $res = $gdAdapter->checkStatus($cleanTracking, $gdFallbackKey, null, ['tracking_id' => $cleanTracking]);
                    $extracted = ResultDocumentService::extractProviderResult($res);
                    $details = is_array($extracted['result_details'] ?? null) ? $extracted['result_details'] : [];
                    $rawStatus = strtolower(trim((string)($res['status'] ?? 'pending')));
                    $notFound = !empty($res['lookup_not_found']) || !empty($res['upstream_unavailable']);

                    if (!$notFound) {
                        $transientPhotoDataUri = null;
                        foreach ((array)($extracted['extracted_photos'] ?? []) as $ep) {
                            $decP = ResultDocumentService::decodeAndValidateProviderImageBase64((string)($ep['base64'] ?? ''), (string)($ep['mime'] ?? ''));
                            if (!empty($decP['ok']) && is_string($decP['bytes'])) {
                                $transientPhotoDataUri = 'data:' . ($decP['mime'] ?: 'image/jpeg') . ';base64,' . base64_encode($decP['bytes']);
                                break;
                            }
                        }
                        $rawReply = trim((string)($details['message'] ?? $details['reply'] ?? $details['remarks'] ?? $res['message'] ?? ''));
                        $safeReply = $rawReply !== '' ? $this->sanitizeCustomerError($rawReply) : null;
                        $retTrack = trim((string)($extracted['tracking_id'] ?? $details['tracking_id'] ?? ''));
                        $newTrack = trim((string)($details['new_tracking_id'] ?? $details['new_id'] ?? ''));
                        if ($newTrack === '' && $retTrack !== '' && strtoupper($retTrack) !== strtoupper($cleanTracking)) {
                            $newTrack = $retTrack;
                        }
                        $provSvcLower = strtolower(trim((string)($res['provider_service'] ?? $details['service'] ?? '')));
                        $isExp = str_contains($provSvcLower, 'express') || $gdFallbackKey === 'nin_express_personalization';

                        Response::success([
                            'found' => true,
                            'source' => 'thegreendome_live',
                            'request' => null,
                            'lookup' => [
                                'service_group' => $serviceGroup,
                                'service_key' => $isExp ? 'nin_express_personalization' : $gdFallbackKey,
                                'tracking_id' => $cleanTracking,
                                'new_tracking_id' => $newTrack !== '' ? $newTrack : null,
                                'name' => !empty($details['name']) ? (string)$details['name'] : (!empty($details['full_name']) ? (string)$details['full_name'] : null),
                                'nin' => !empty($details['nin']) ? (string)$details['nin'] : null,
                                'dob' => !empty($details['dob']) ? (string)$details['dob'] : null,
                                'date' => $details['created_at'] ?? gmdate('c'),
                                'status' => $rawStatus !== '' ? $rawStatus : 'pending',
                                'is_express' => $isExp,
                                'reply' => $safeReply,
                                'has_photo' => $transientPhotoDataUri !== null,
                                'photo' => $transientPhotoDataUri,
                                'result_photo_document' => null,
                                'report_layout' => $serviceGroup === 'personalization' ? 'thegreendome_personalization' : null,
                            ],
                        ], $safeReply ?: 'Live status retrieved.');
                        return;
                    }
                }
            }
        }

        $labelMap = [
            'ipe_clearance' => 'IPE Clearance',
            'modification_clearance' => 'Modification Clearance',
            'personalization' => 'Personalization',
            'all' => 'service',
        ];
        $lbl = $labelMap[$serviceGroup] ?? 'service';
        Response::success([
            'found' => false,
            'source' => 'ledger',
            'request' => null,
            'lookup' => [
                'service_group' => $serviceGroup,
                'service_key' => $gdFallbackKey ?: $serviceGroup,
                'tracking_id' => $cleanTracking,
                'new_tracking_id' => null,
                'name' => null,
                'nin' => null,
                'dob' => null,
                'date' => null,
                'status' => 'not_found',
                'is_express' => false,
                'reply' => "No {$lbl} record with Tracking ID {$cleanTracking} was found.",
                'has_photo' => false,
                'photo' => null,
                'result_photo_document' => null,
                'report_layout' => null,
            ],
        ], "No {$lbl} record with that Tracking ID was found.");
    }

    /**
     * POST /api/additional-services/:id/submit-info
     */
    public function submitAdditionalInfo(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE id = :id AND user_id = :uid AND identity_type = "ADDITIONAL" LIMIT 1',
            ['id' => $id, 'uid' => $user['id']]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        SchemaSync::syncManualFulfilmentPhase5Schema($this->db);

        if ($row['status'] !== 'query_required') {
            Response::error('Additional information can only be submitted when status is Query / Info Required.', 422);
        }

        $deadlineRaw = trim((string)($row['clarification_deadline'] ?? ''));
        if ($deadlineRaw !== '') {
            $deadlineTs = strtotime($deadlineRaw);
            if ($deadlineTs !== false && $deadlineTs < time()) {
                Response::error('The clarification submission deadline has passed.', 422);
            }
        }

        $existingFields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
        if (($existingFields['query_review_status'] ?? '') === 'submitted_for_admin_review') {
            Response::error('Your clarification is already queued for administrator review.', 409);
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
        $existingFields['query_review_status'] = 'submitted_for_admin_review';
        $existingFields['customer_query_responded_at'] = $now;
        if ($note !== '') {
            $existingFields['customer_query_response'] = $note;
        }

        $existingDocs = $this->decodeJsonColumn($row['supporting_documents'] ?? null, []);
        $attachedDocMeta = [];
        if (!empty($newDocIds)) {
            $onlyIds = array_values(array_unique(array_column($newDocIds, 'id')));
            try {
                $docRows = ResultDocumentService::linkUploadedDocuments(
                    $this->db,
                    (string)$user['id'],
                    $onlyIds,
                    'additional_service',
                    (string)$row['id'],
                    true
                );
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
            }
            $existingDocIds = array_column($existingDocs, 'id');
            foreach ($docRows as $dr) {
                $docEntry = [
                    'id' => $dr['id'],
                    'doc_key' => str_replace('additional_', '', (string)$dr['document_type']),
                    'original_name' => $dr['original_name'],
                    'mime_type' => $dr['mime_type'],
                    'file_size' => (int)($dr['file_size'] ?? 0),
                    'file_url' => '/api/additional-services/document/' . $dr['id'],
                ];
                $attachedDocMeta[] = ['id' => $dr['id'], 'original_name' => $dr['original_name']];
                if (!in_array($dr['id'], $existingDocIds, true)) {
                    $existingDocs[] = $docEntry;
                }
            }
        }

        $infoHistory = $this->decodeJsonColumn($row['additional_info_history'] ?? null, []);
        $infoHistory[] = [
            'id' => Security::generateUuid(),
            'submitted_at' => $now,
            'note' => $note,
            'documents' => $attachedDocMeta,
            'review_state' => 'submitted_for_admin_review',
        ];

        $this->db->execute(
            'UPDATE modification_requests SET submitted_fields = :sf, supporting_documents = :sd, additional_info_history = :aih, updated_at = NOW() WHERE id = :id',
            ['sf' => json_encode($existingFields), 'sd' => json_encode($existingDocs), 'aih' => json_encode($infoHistory), 'id' => $row['id']]
        );

        $this->appendStatusHistory(
            (string)$row['id'],
            (string)$row['status'],
            (string)$row['status'],
            'customer',
            (string)$user['id'],
            $note !== '' ? 'Customer clarification submitted: ' . mb_substr($note, 0, 220) : 'Customer submitted clarification document(s)',
            true
        );

        FootprintService::record([
            'user_id' => $user['id'],
            'user_email' => $user['email'] ?? null,
            'user_name' => $user['full_name'] ?? null,
            'category' => 'services',
            'action' => 'CUSTOMER_ADDITIONAL_SERVICE_QUERY_RESPONDED',
            'service_type' => $row['service_key'] ?? 'additional_services',
            'reference' => $row['request_number'] ?? $row['id'],
            'status' => 'processing',
            'metadata' => [
                'review_state' => 'submitted_for_admin_review',
                'documents_attached' => count($attachedDocMeta),
            ],
        ]);

        try {
            $notifyIds = [];
            $assignedId = trim((string)($row['assigned_to'] ?? $row['claimed_by'] ?? ''));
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
                        'title' => 'Additional Info Submitted: ' . ($row['request_number'] ?? $row['id']),
                        'msg' => 'Customer submitted additional clarification/documents for ' . ($row['service_name'] ?? 'service request') . ' (' . ($row['request_number'] ?? $row['id']) . '). Administrator review required.',
                    ]
                );
            }
        } catch (Throwable) {
        }

        $updated = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]);
        Response::success([
            'review_state' => 'submitted_for_admin_review',
            'request' => $updated ? $this->formatRequestRow($updated, false) : null,
        ], 'Additional clarification submitted and queued for administrator review.');
    }

    /**
     * Reusable webhook processor called by ModificationController::webhook or directly by /api/additional-services/webhook.
     */
    public function handleWebhookPayload(array $body, ?array $preloadedRow = null, string $deliveryId = '', string $rawInput = ''): array
    {
        $ref = trim((string)($body['reference'] ?? $body['data']['reference'] ?? $body['request_id'] ?? $body['data']['request_id'] ?? ''));
        $txId = trim((string)($body['transaction_id'] ?? $body['data']['transaction_id'] ?? ''));
        $eventType = trim((string)($body['event'] ?? $body['event_type'] ?? ''));
        $statusRawPre = strtolower(trim((string)($body['status'] ?? $body['data']['status'] ?? '')));

        $row = $preloadedRow;
        if (!$row) {
            if ($ref !== '' && $txId !== '') {
                $row = $this->db->fetchOne(
                    'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (provider_reference = :r1 OR payment_reference = :r2 OR request_number = :r3 OR provider_transaction_id = :tx1) LIMIT 1',
                    ['r1' => $ref, 'r2' => $ref, 'r3' => $ref, 'tx1' => $txId]
                );
            } elseif ($ref !== '') {
                $row = $this->db->fetchOne(
                    'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (provider_reference = :r1 OR payment_reference = :r2 OR request_number = :r3 OR provider_transaction_id = :r4) LIMIT 1',
                    ['r1' => $ref, 'r2' => $ref, 'r3' => $ref, 'r4' => $ref]
                );
            } elseif ($txId !== '') {
                $row = $this->db->fetchOne(
                    'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (provider_transaction_id = :tx1 OR provider_reference = :tx2) LIMIT 1',
                    ['tx1' => $txId, 'tx2' => $txId]
                );
            }
        }
        if (!$row) {
            return ['matched' => false, 'processed' => false];
        }

        $effectiveDeliveryId = trim($deliveryId);
        if ($effectiveDeliveryId === '') {
            $effectiveDeliveryId = 'sha256_' . hash('sha256', $rawInput !== '' ? $rawInput : (json_encode($body) ?: ($ref . '|' . $txId . '|' . $statusRawPre)));
        }

        try {
            $claimed = (bool)$this->db->withTransaction(function (Database $db) use ($effectiveDeliveryId, $ref, $txId, $eventType, $statusRawPre, $rawInput, $body, $row) {
                $exists = $db->fetchOne(
                    'SELECT id FROM identity_webhook_deliveries WHERE delivery_id = :did LIMIT 1 FOR UPDATE',
                    ['did' => $effectiveDeliveryId]
                );
                if ($exists) {
                    return false;
                }
                $whProviderId = strtolower(trim((string)($row['provider_id'] ?? '2sureverify'))) ?: '2sureverify';
                $db->execute(
                    'INSERT INTO identity_webhook_deliveries
                        (id, delivery_id, provider_id, reference, transaction_id, event_type, status_received, payload_hash, domain, record_id, created_at)
                     VALUES (:id, :did, :pid, :ref, :tx, :ev, :st, :ph, "additional", :rid, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'did' => $effectiveDeliveryId,
                        'pid' => $whProviderId,
                        'ref' => $ref !== '' ? $ref : null,
                        'tx' => $txId !== '' ? $txId : null,
                        'ev' => $eventType !== '' ? $eventType : null,
                        'st' => $statusRawPre !== '' ? $statusRawPre : null,
                        'ph' => hash('sha256', $rawInput !== '' ? $rawInput : (json_encode($body) ?: '')),
                        'rid' => $row['id'],
                    ]
                );
                return true;
            });
            if (!$claimed) {
                return [
                    'matched' => true,
                    'processed' => false,
                    'duplicate_delivery' => true,
                    'delivery_id' => $effectiveDeliveryId,
                    'record_id' => $row['id'],
                    'status' => (string)$row['status'],
                ];
            }
        } catch (Throwable $e) {
            Security::logPrivateError('AdditionalWebhookClaim', $e, ['delivery_id' => $effectiveDeliveryId]);
            return [
                'matched' => true,
                'processed' => false,
                'duplicate_delivery' => true,
                'delivery_id' => $effectiveDeliveryId,
                'record_id' => $row['id'],
                'status' => (string)$row['status'],
            ];
        }

        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            return [
                'matched' => true,
                'processed' => false,
                'status' => (string)$row['status'],
                'record_id' => $row['id'],
                'message' => 'Internal manual order ignores external webhooks.',
            ];
        }

        $adapter = $this->resolveAdapter((string)($row['provider_id'] ?? '2sureverify'));
        $prevStatus = (string)$row['status'];
        $isTerminal = StatusNormalizationService::isTerminalStatus($prevStatus);
        $sanitizedWebhookResp = ProviderResponseSanitizer::appendEventHistory(
            is_string($row['provider_response'] ?? null) ? $row['provider_response'] : null,
            'webhook',
            $body,
            $statusRawPre !== '' ? $statusRawPre : ($row['provider_status'] ?? null)
        );
        if ($isTerminal) {
            if ($txId !== '' && empty($row['provider_transaction_id'])) {
                $this->db->execute('UPDATE modification_requests SET provider_transaction_id = :ptx WHERE id = :id', ['ptx' => $txId, 'id' => $row['id']]);
            }
            if ($prevStatus === 'completed' && empty($row['result_document_id'])) {
                ResultDocumentService::syncFromProviderPayload($this->db, 'modification', $row, $body, $adapter->getAuthHeaders());
                $recoveredRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]);
                if ($recoveredRow && !empty($recoveredRow['result_document_id'])) {
                    $this->notifyCustomer(
                        (string)$row['user_id'],
                        "{$row['service_name']} Result Ready",
                        "Your official result document for {$row['service_name']} ({$row['request_number']}) is now available to preview and download in your dashboard.",
                        'success',
                        (string)$row['request_number'],
                        [
                            'event' => 'result_available',
                            'request_number' => $row['request_number'],
                            'status' => 'completed',
                            'service_name' => $row['service_name'],
                            'record_id' => $recoveredRow['id'],
                            'record' => $recoveredRow,
                            'document_id' => $recoveredRow['result_document_id'],
                            'require_released_document' => true,
                        ]
                    );
                }
            }
            return ['matched' => true, 'processed' => false, 'status' => $prevStatus, 'record_id' => $row['id']];
        }

        $statusRaw = $statusRawPre;
        $remarks = trim((string)($body['message'] ?? $body['remarks'] ?? $body['data']['remarks'] ?? $body['data']['admin_note'] ?? ''));
        $rawRefunded = $body['refunded'] ?? $body['data']['refunded'] ?? null;
        $provRefundedVal = $rawRefunded !== null ? (filter_var($rawRefunded, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ? 1 : 0) : null;
        $provRefundedAmt = is_numeric($body['refund_amount'] ?? $body['data']['refund_amount'] ?? null)
            ? (float)($body['refund_amount'] ?? $body['data']['refund_amount'])
            : 0.0;

        $newStatus = $prevStatus;
        if ($statusRaw !== '') {
            $normProv = StatusNormalizationService::normalizeFromProvider($statusRaw);
            if ($normProv === StatusNormalizationService::STATUS_COMPLETED) {
                $newStatus = 'completed';
            } elseif ($normProv === StatusNormalizationService::STATUS_PROCESSING) {
                $newStatus = 'processing';
            } elseif ($normProv === StatusNormalizationService::STATUS_QUERY_REQUIRED) {
                $newStatus = 'query_required';
            } elseif (in_array($normProv, [
                StatusNormalizationService::STATUS_REFUNDED,
                StatusNormalizationService::STATUS_FAILED,
                StatusNormalizationService::STATUS_REJECTED,
                StatusNormalizationService::STATUS_CANCELLED,
            ], true)) {
                $newStatus = $normProv === StatusNormalizationService::STATUS_FAILED ? 'failed' : 'rejected';
            }
        }

        $whCostInfo = ProviderCostExtractor::extract(
            (string)($row['provider_id'] ?? '2sureverify'),
            $body,
            (float)($row['provider_cost'] ?? 0),
            (float)($row['customer_price'] ?? 0)
        );
        $updatedProvCost = !empty($whCostInfo['actual_cost_available'])
            ? (float)$whCostInfo['external_provider_cost']
            : (float)($row['provider_cost'] ?? 0);
        $updatedProfit = round((float)($row['customer_price'] ?? 0) - $updatedProvCost, 2);

        $rowIsRefundable = !array_key_exists('is_refundable', $row) || (int)$row['is_refundable'] === 1;
        // Strict local policy: NEVER credit customer wallet automatically when is_refundable = 0
        $shouldRefund = in_array($newStatus, ['failed', 'rejected'], true)
            && empty($row['refund_reference'])
            && $rowIsRefundable;

        if ($shouldRefund) {
            $refundRes = $this->issueSingleAtomicRefund((string)$row['id'], $remarks ?: 'Provider webhook reported failure', null, 'refunded');
            $newStatus = !empty($refundRes['refunded']) ? 'refunded' : 'failed';
            $this->db->execute(
                'UPDATE modification_requests SET provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id), provider_status = COALESCE(NULLIF(:pst, ""), provider_status), provider_response = :pres, provider_refunded = COALESCE(:pref, provider_refunded), provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END WHERE id = :id',
                ['ptx' => $txId, 'pst' => $statusRaw, 'pres' => $sanitizedWebhookResp, 'pref' => $provRefundedVal, 'prefa' => $provRefundedAmt, 'prefa2' => $provRefundedAmt, 'id' => $row['id']]
            );
        } else {
            $this->db->execute(
                'UPDATE modification_requests
                 SET status = :st,
                     provider_status = COALESCE(NULLIF(:pst, ""), provider_status),
                     provider_transaction_id = COALESCE(NULLIF(:ptx, ""), provider_transaction_id),
                     provider_refunded = COALESCE(:pref, provider_refunded),
                     provider_refunded_amount = CASE WHEN :prefa > 0 THEN :prefa2 ELSE provider_refunded_amount END,
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                     provider_response = :pres,
                     provider_cost = :pcost,
                     profit = :profit,
                     completed_at = CASE WHEN :st2 = "completed" AND completed_at IS NULL THEN NOW() ELSE completed_at END,
                     updated_at = NOW()
                 WHERE id = :id AND status NOT IN ("completed", "refunded", "cancelled")',
                [
                    'st' => $newStatus,
                    'pst' => $statusRaw,
                    'ptx' => $txId,
                    'pref' => $provRefundedVal,
                    'prefa' => $provRefundedAmt,
                    'prefa2' => $provRefundedAmt,
                    'prem' => $remarks,
                    'pres' => $sanitizedWebhookResp,
                    'pcost' => $updatedProvCost,
                    'profit' => $updatedProfit,
                    'st2' => $newStatus,
                    'id' => $row['id'],
                ]
            );
        }

        if ($newStatus === 'completed') {
            $freshForDoc = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
            $docSync = ResultDocumentService::syncFromProviderPayload($this->db, 'modification', $freshForDoc, $body, $adapter->getAuthHeaders());
            if (empty($docSync['document']) && (!empty($row['provider_reference']) || $txId !== '' || !empty($row['provider_transaction_id']))) {
                if ($adapter instanceof TheGreenDomeAdapter) {
                    $submittedFields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
                    $polled = $adapter->checkStatus(
                        (string)($row['provider_reference'] ?? ''),
                        (string)($row['service_key'] ?? ''),
                        $txId !== '' ? $txId : ($row['provider_transaction_id'] ?? null),
                        $submittedFields
                    );
                } else {
                    $polled = $adapter->checkStatus(
                        (string)($row['provider_reference'] ?? ''),
                        (string)($row['service_key'] ?? ''),
                        $txId !== '' ? $txId : ($row['provider_transaction_id'] ?? null)
                    );
                }
                if (!empty($polled)) {
                    ResultDocumentService::syncFromProviderPayload($this->db, 'modification', $freshForDoc, $polled, $adapter->getAuthHeaders());
                }
            }
            if (strtolower(trim((string)($freshForDoc['provider_id'] ?? ''))) === 'thegreendome' && ExpressSlipChainService::isExpressServiceKey((string)($freshForDoc['service_key'] ?? ''))) {
                ExpressSlipChainService::fulfilAfterPrimaryCompletion($this->db, $freshForDoc, !empty($polled) ? $polled : $body, false);
            }
        }

        $updatedRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
        if ($newStatus !== $prevStatus) {
            $safeRemarks = $remarks !== '' ? Security::sanitizeCustomerError($remarks, '') : '';
            $this->appendStatusHistory(
                (string)$row['id'],
                $prevStatus,
                $newStatus,
                'provider',
                null,
                $safeRemarks !== '' ? $safeRemarks : 'Webhook status update: ' . strtoupper(str_replace('_', ' ', $newStatus)),
                true
            );
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Status: " . strtoupper(str_replace('_', ' ', $newStatus)),
                $newStatus === 'completed'
                    ? "Great news! Your {$row['service_name']} request ({$row['request_number']}) has been completed." . (!empty($updatedRow['result_document_id']) ? ' Your official PDF result is now ready.' : '')
                    : "Update on request {$row['request_number']} ({$row['service_name']}): " . ($safeRemarks ?: "Status changed to {$newStatus}."),
                $newStatus === 'completed' ? 'success' : (in_array($newStatus, ['refunded', 'query_required', 'failed', 'rejected'], true) ? 'warning' : 'info'),
                (string)$row['request_number'],
                [
                    'request_number' => $row['request_number'],
                    'status' => $newStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $updatedRow['id'] ?? $row['id'],
                    'record' => $updatedRow,
                    'document_id' => $updatedRow['result_document_id'] ?? null,
                ]
            );
            try {
                $refEngine = new ReferralEngineService($this->db);
                $srcRef = (string)($row['payment_reference'] ?: $row['request_number']);
                if ($newStatus === 'completed') {
                    $refEngine->recordQualifyingTransaction([
                        'user_id' => (string)$row['user_id'],
                        'service_category' => 'additional_services',
                        'service_key' => (string)$row['service_key'],
                        'source_reference' => $srcRef,
                        'gross_amount' => (float)$row['customer_price'],
                        'wholesale_cost' => (float)($updatedRow['provider_cost'] ?? $updatedProvCost),
                        'gateway_fee' => 0.0,
                    ]);
                } elseif ($newStatus === 'refunded') {
                    $refEngine->reverseRewardsForSource($srcRef, 'Additional service refunded via webhook');
                }
            } catch (Throwable) {
            }
        }

        if (!empty($updatedRow['payment_reference'])) {
            try {
                (new AdminOpsWalletService($this->db))->syncParentStatusForReference((string)$updatedRow['payment_reference']);
            } catch (Throwable) {
            }
        }

        try {
            \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('modification_requests', (string)$row['id']);
        } catch (Throwable) {
        }

        return ['matched' => true, 'processed' => true, 'status' => $newStatus, 'record_id' => $row['id']];
    }

    /**
     * POST /api/additional-services/webhook
     */
    public function webhook(Request $request): void
    {
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $rawInput = file_get_contents('php://input') ?: '';
        $sigHeader = trim((string)(
            $request->header('x-2sureverify-signature')
            ?: $request->header('x-webhook-signature')
            ?: $request->header('x-signature')
            ?: ''
        ));
        $authHeader = trim((string)($request->header('authorization') ?: ''));

        $adapter = new TwoSureVerifyAdapter();
        $sigCheck = $adapter->verifyWebhookSignature($rawInput, $sigHeader, $authHeader);
        if (empty($sigCheck['valid'])) {
            Security::logPrivateError('AdditionalWebhookRejected', (string)($sigCheck['reason'] ?? 'Invalid signature'), [
                'ip' => Security::resolveClientIp(),
                'configured' => (bool)($sigCheck['configured'] ?? false),
            ]);
            AdminAuditService::recordSecurityEvent(
                $this->db,
                !empty($sigCheck['configured']) ? 'IDENTITY_WEBHOOK_INVALID_SIGNATURE' : 'IDENTITY_WEBHOOK_SECRET_UNCONFIGURED',
                'webhook',
                '2sureverify',
                [
                    'domain' => 'additional',
                    'configured' => (bool)($sigCheck['configured'] ?? false),
                    'reason' => (string)($sigCheck['reason'] ?? 'Invalid signature'),
                ],
                'rejected',
                $request
            );
            Response::unauthorized('Invalid or missing webhook signature.');
            return;
        }

        $body = $request->getBody();
        if (empty($body) && $rawInput !== '') {
            $decoded = json_decode($rawInput, true);
            if (is_array($decoded)) {
                $body = $decoded;
            }
        }

        $deliveryId = trim((string)(
            $request->header('x-delivery-id')
            ?: $request->header('x-webhook-id')
            ?: $body['delivery_id']
            ?: $body['data']['delivery_id']
            ?: $body['event_id']
            ?: ''
        ));
        if ($deliveryId === '') {
            $deliveryId = 'sha256_' . hash('sha256', $rawInput !== '' ? $rawInput : (json_encode($body) ?: 'additional'));
        }
        try {
            $existingDelivery = $this->db->fetchOne(
                'SELECT id, status_received, record_id FROM identity_webhook_deliveries WHERE delivery_id = :did LIMIT 1',
                ['did' => $deliveryId]
            );
            if ($existingDelivery) {
                AdminAuditService::recordSecurityEvent(
                    $this->db,
                    'IDENTITY_WEBHOOK_REPLAY_IGNORED',
                    'webhook',
                    (string)($existingDelivery['record_id'] ?? $deliveryId),
                    ['domain' => 'additional', 'delivery_id' => $deliveryId],
                    'ignored',
                    $request
                );
                Response::success([
                    'processed' => false,
                    'duplicate_delivery' => true,
                    'delivery_id' => $deliveryId,
                    'status' => $existingDelivery['status_received'] ?? null,
                ], 'Duplicate webhook delivery safely ignored.');
                return;
            }
        } catch (Throwable) {
        }

        $res = $this->handleWebhookPayload($body, null, $deliveryId, $rawInput);
        if (empty($res['matched'])) {
            Response::notFound('No matching additional service request found.');
            return;
        }
        if (!empty($res['duplicate_delivery'])) {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'IDENTITY_WEBHOOK_REPLAY_IGNORED',
                'modification_request',
                (string)($res['record_id'] ?? $deliveryId),
                ['domain' => 'additional', 'delivery_id' => $deliveryId],
                'ignored',
                $request
            );
            Response::success($res, 'Duplicate webhook delivery safely ignored.');
            return;
        }

        Response::success($res);
    }

    /**
     * GET /api/webhooks/thegreendome
     * Safe readiness probe in case TheGreenDome validates webhook reachability on save.
     */
    public function theGreenDomeWebhookHealth(Request $request): void
    {
        Response::success([
            'received' => true,
            'service' => 'thegreendome-webhook',
            'accepts' => 'POST',
        ], 'Webhook endpoint ready.');
    }

    /**
     * POST /api/webhooks/thegreendome
     * Dedicated incoming webhook receiver for TheGreenDome NIN Validation, IPE Clearance,
     * and Personalization status updates.
     *
     * Security model (zero-trust):
     * 1) If THEGREENDOME_WEBHOOK_SECRET or providers.secret_key is set, enforces exact token match.
     * 2) NEVER trusts the incoming payload status directly for completions or wallet refunds —
     *    always re-verifies against TheGreenDome's authenticated FREE status endpoint via
     *    TheGreenDomeAdapter::checkStatus() before forwarding into handleWebhookPayload().
     * 3) Returns generic HTTP 200 without leaking whether any NIN/tracking_id exists locally.
     */
    public function theGreenDomeWebhook(Request $request): void
    {
        // Optional shared-secret gate when configured via env or providers.secret_key
        $configuredSecret = trim((string)(getenv('THEGREENDOME_WEBHOOK_SECRET') ?: ''));
        if ($configuredSecret === '') {
            try {
                $pRow = $this->db->fetchOne('SELECT secret_key FROM providers WHERE id = "thegreendome" LIMIT 1');
                $configuredSecret = trim((string)($pRow['secret_key'] ?? ''));
            } catch (Throwable) {
            }
        }
        if ($configuredSecret !== '') {
            $providedSecret = trim((string)(
                $request->query('token')
                ?: $request->query('secret')
                ?: $request->header('x-webhook-secret')
                ?: $request->header('x-thegreendome-secret')
                ?: $request->header('x-greendome-secret')
                ?: $request->getBearerToken()
                ?: ''
            ));
            if ($providedSecret === '' || !hash_equals($configuredSecret, $providedSecret)) {
                AdminAuditService::recordSecurityEvent(
                    $this->db,
                    'IDENTITY_WEBHOOK_INVALID_SIGNATURE',
                    'webhook',
                    'thegreendome',
                    ['domain' => 'additional', 'reason' => 'Webhook secret mismatch or missing'],
                    'rejected',
                    $request
                );
                Response::unauthorized('Invalid or missing webhook secret.');
                return;
            }
        }

        $rawInput = file_get_contents('php://input') ?: '';
        $body = $request->getBody();
        if (empty($body) && $rawInput !== '') {
            $decoded = json_decode($rawInput, true);
            if (is_array($decoded)) {
                $body = $decoded;
            } else {
                parse_str($rawInput, $formDecoded);
                if (is_array($formDecoded) && !empty($formDecoded)) {
                    $body = $formDecoded;
                }
            }
        }
        if (empty($body) && !empty($_POST) && is_array($_POST)) {
            $body = $_POST;
        }

        if (!is_array($body) || empty($body)) {
            Response::success(['received' => true, 'processed' => 0], 'Webhook received.');
            return;
        }

        // Normalize single-object or batch payload shapes, capped at 25 items per request
        $items = [];
        if (array_is_list($body)) {
            $items = $body;
        } elseif (isset($body['items']) && is_array($body['items'])) {
            $items = $body['items'];
        } elseif (isset($body['results']) && is_array($body['results'])) {
            $items = $body['results'];
        } elseif (isset($body['records']) && is_array($body['records'])) {
            $items = $body['records'];
        } elseif (isset($body['data']) && is_array($body['data']) && array_is_list($body['data'])) {
            $items = $body['data'];
        } else {
            $items = [$body];
        }
        $items = array_slice(array_values(array_filter($items, 'is_array')), 0, 25);

        $adapter = new TheGreenDomeAdapter();
        if (!$adapter->hasCredentials()) {
            Security::logPrivateError('TheGreenDomeWebhookUnconfigured', 'API bearer token missing for pull-back verification', []);
            Response::success(['received' => true, 'processed' => 0], 'Webhook received.');
            return;
        }

        $processedCount = 0;
        $verifiedCount = 0;

        foreach ($items as $item) {
            $nested = is_array($item['data'] ?? null) ? $item['data']
                : (is_array($item['payload'] ?? null) ? $item['payload']
                    : (is_array($item['result'] ?? null) ? $item['result'] : []));

            $candidates = [];
            foreach ([
                $item['tracking_id'] ?? null,
                $nested['tracking_id'] ?? null,
                $item['ticket_id'] ?? null,
                $nested['ticket_id'] ?? null,
                $item['nin'] ?? null,
                $nested['nin'] ?? null,
                $item['reportID'] ?? null,
                $nested['reportID'] ?? null,
                $item['report_id'] ?? null,
                $nested['report_id'] ?? null,
                $item['transaction_id'] ?? null,
                $nested['transaction_id'] ?? null,
                $item['reference'] ?? null,
                $nested['reference'] ?? null,
                $item['request_id'] ?? null,
                $nested['request_id'] ?? null,
                $item['ref'] ?? null,
                $nested['ref'] ?? null,
            ] as $val) {
                $clean = trim((string)($val ?? ''));
                if ($clean !== '' && strlen($clean) <= 100 && !in_array($clean, $candidates, true)) {
                    $candidates[] = $clean;
                }
            }
            if (empty($candidates)) {
                continue;
            }

            // Locate matching non-terminal TheGreenDome order(s) without exposing existence
            $placeholders = [];
            $params = [];
            foreach ($candidates as $idx => $val) {
                $p1 = "c_pr_{$idx}";
                $p2 = "c_pt_{$idx}";
                $p3 = "c_pay_{$idx}";
                $p4 = "c_rn_{$idx}";
                $placeholders[] = "provider_reference = :{$p1} OR provider_transaction_id = :{$p2} OR payment_reference = :{$p3} OR request_number = :{$p4}";
                $params[$p1] = $val;
                $params[$p2] = $val;
                $params[$p3] = $val;
                $params[$p4] = $val;
            }
            $rows = $this->db->fetchAll(
                'SELECT * FROM modification_requests
                 WHERE identity_type = "ADDITIONAL"
                   AND LOWER(COALESCE(provider_id, "")) = "thegreendome"
                   AND status NOT IN ("completed", "refunded", "cancelled")
                   AND (' . implode(' OR ', $placeholders) . ')
                 LIMIT 5',
                $params
            );
            if (empty($rows)) {
                continue;
            }

            foreach ($rows as $row) {
                $submittedFields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
                // Authoritative pull-back verification against TheGreenDome's authenticated FREE status API
                $polled = $adapter->checkStatus(
                    (string)($row['provider_reference'] ?? ''),
                    (string)($row['service_key'] ?? ''),
                    !empty($row['provider_transaction_id']) ? (string)$row['provider_transaction_id'] : null,
                    $submittedFields
                );
                if (!empty($polled['upstream_unavailable'])) {
                    continue;
                }
                $verifiedStatus = strtolower(trim((string)($polled['status'] ?? 'pending')));
                if (!in_array($verifiedStatus, ['completed', 'failed', 'rejected', 'processing'], true)) {
                    // Still pending upstream — acknowledge without locking out future terminal deliveries
                    continue;
                }
                $verifiedCount++;

                $verifiedTxId = trim((string)($polled['provider_transaction_id'] ?? $row['provider_transaction_id'] ?? ''));
                $verifiedMsg = trim((string)($polled['message'] ?? ''));
                $verifiedData = is_array($polled['data'] ?? null) ? $polled['data'] : [];
                $verifiedRaw = is_array($polled['raw'] ?? null) ? $polled['raw'] : [];

                $canonicalPayload = [
                    'event' => 'thegreendome.' . strtolower((string)($row['service_key'] ?? 'additional')) . '.' . $verifiedStatus,
                    'reference' => (string)($row['provider_reference'] ?: $row['request_number']),
                    'transaction_id' => $verifiedTxId,
                    'status' => $verifiedStatus,
                    'provider_status' => (string)($polled['provider_status'] ?? $verifiedStatus),
                    'message' => $verifiedMsg,
                    'data' => array_merge($verifiedData, [
                        'reference' => (string)($row['provider_reference'] ?: $row['request_number']),
                        'transaction_id' => $verifiedTxId,
                        'status' => $verifiedStatus,
                        'remarks' => $verifiedMsg,
                    ]),
                    'raw' => $verifiedRaw,
                ];
                $canonicalJson = json_encode($canonicalPayload) ?: '';
                // Idempotency tied to the verified state transition so pending -> completed is never dropped
                $deliveryId = 'tgd_' . hash('sha256', (string)$row['id'] . '|' . $verifiedStatus . '|' . $verifiedTxId . '|' . $verifiedMsg);

                $res = $this->handleWebhookPayload($canonicalPayload, $row, $deliveryId, $canonicalJson);
                if (!empty($res['processed'])) {
                    $processedCount++;
                }
            }
        }

        try {
            AdminAuditService::recordSecurityEvent(
                $this->db,
                'THEGREENDOME_WEBHOOK_RECEIVED',
                'webhook',
                'thegreendome',
                [
                    'domain' => 'additional',
                    'items_received' => count($items),
                    'verified_updates' => $verifiedCount,
                    'processed_updates' => $processedCount,
                ],
                'received',
                $request
            );
        } catch (Throwable) {
        }

        Response::success([
            'received' => true,
            'processed' => $processedCount,
        ], 'Webhook received.');
    }


    // =========================================================================
    // ADMIN OPERATIONS (Scoped strictly to identity_type = "ADDITIONAL")
    // =========================================================================

    public function adminList(Request $request): void
    {
        Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $status = strtolower(trim((string)$request->query('status', 'all')));
        $serviceKey = trim((string)$request->query('service_key', 'all'));
        $providerId = strtolower(trim((string)$request->query('provider_id', 'all')));
        $dateFrom = trim((string)$request->query('date_from', ''));
        $dateTo = trim((string)$request->query('date_to', ''));
        $search = trim((string)$request->query('search', ''));
        $page = max(1, (int)$request->query('page', 1));
        $limit = min(100, max(10, (int)$request->query('limit', 25)));
        $offset = ($page - 1) * $limit;

        $where = 'WHERE mr.identity_type = "ADDITIONAL" ';
        $params = [];

        if ($status !== '' && $status !== 'all') {
            $where .= 'AND mr.status = :st ';
            $params['st'] = $status;
        }
        if ($serviceKey !== '' && $serviceKey !== 'all') {
            $where .= 'AND mr.service_key = :sk ';
            $params['sk'] = $serviceKey;
        }
        if ($providerId !== '' && $providerId !== 'all') {
            if ($providerId === 'hambak_manual' || $providerId === 'internal_manual') {
                $where .= 'AND (LOWER(COALESCE(mr.provider_id, "")) = "hambak_manual" OR LOWER(COALESCE(mr.fulfilment_mode, "")) = "internal_manual") ';
            } else {
                $where .= 'AND LOWER(COALESCE(mr.provider_id, "2sureverify")) = :pid ';
                $params['pid'] = $providerId;
            }
        }
        if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom) === 1) {
            $where .= 'AND DATE(mr.created_at) >= :df ';
            $params['df'] = $dateFrom;
        }
        if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo) === 1) {
            $where .= 'AND DATE(mr.created_at) <= :dt ';
            $params['dt'] = $dateTo;
        }
        if ($search !== '') {
            $where .= 'AND (mr.request_number LIKE :q1 OR mr.service_name LIKE :q2 OR mr.masked_identifier LIKE :q3 OR mr.payment_reference LIKE :q4 OR mr.provider_reference LIKE :q5 OR mr.provider_transaction_id LIKE :q8 OR u.full_name LIKE :q6 OR u.email LIKE :q7) ';
            $like = '%' . $search . '%';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
            $params['q5'] = $like;
            $params['q6'] = $like;
            $params['q7'] = $like;
            $params['q8'] = $like;
        }

        $countRow = $this->db->fetchOne(
            "SELECT COUNT(*) as total FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id {$where}",
            $params
        );
        $total = (int)($countRow['total'] ?? 0);

        $idRows = $this->db->fetchAll(
            "SELECT mr.id FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id {$where} ORDER BY mr.created_at DESC LIMIT " . (int)$limit . " OFFSET " . (int)$offset,
            $params
        );

        $items = [];
        if (!empty($idRows)) {
            $ids = array_column($idRows, 'id');
            $phs = [];
            $idParams = [];
            foreach ($ids as $idx => $id) {
                $phs[] = ':arid_' . $idx;
                $idParams['arid_' . $idx] = $id;
            }
            $rows = $this->db->fetchAll(
                'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
                 FROM modification_requests mr
                 LEFT JOIN users u ON u.id = mr.user_id
                 WHERE mr.id IN (' . implode(', ', $phs) . ')
                 ORDER BY mr.created_at DESC',
                $idParams
            );
            foreach ($rows as $r) {
                $items[] = $this->formatRequestRow($r, true);
            }
        }

        $statsRow = $this->db->fetchOne(
            'SELECT
                COUNT(*) as total_all,
                SUM(CASE WHEN status IN ("pending", "under_review", "assigned") THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = "processing" THEN 1 ELSE 0 END) as processing_count,
                SUM(CASE WHEN status = "query_required" THEN 1 ELSE 0 END) as query_count,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as completed_count,
                SUM(CASE WHEN status IN ("failed", "rejected") THEN 1 ELSE 0 END) as failed_count,
                SUM(CASE WHEN status = "refunded" THEN 1 ELSE 0 END) as refunded_count,
                COALESCE(SUM(CASE WHEN status = "completed" THEN customer_price ELSE 0 END), 0) as total_revenue,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN 0 ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as total_external_provider_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE 0 END ELSE 0 END), 0) as total_internal_fulfilment_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END ELSE 0 END), 0) as total_provider_cost,
                COALESCE(SUM(CASE WHEN status = "completed" THEN customer_price - (CASE WHEN COALESCE(fulfilment_mode, "provider_async") = "internal_manual" OR COALESCE(provider_id, "") = "hambak_manual" THEN COALESCE(internal_fulfilment_cost, 0) ELSE COALESCE(provider_cost, 0) END) ELSE 0 END), 0) as total_margin
             FROM modification_requests
             WHERE identity_type = "ADDITIONAL"'
        );

        Response::success([
            'requests' => $items,
            'pagination' => [
                'total' => $total,
                'page' => $page,
                'limit' => $limit,
                'total_pages' => max(1, (int)ceil($total / $limit)),
            ],
            'stats' => [
                'total_all' => (int)($statsRow['total_all'] ?? 0),
                'pending_count' => (int)($statsRow['pending_count'] ?? 0),
                'processing_count' => (int)($statsRow['processing_count'] ?? 0),
                'query_count' => (int)($statsRow['query_count'] ?? 0),
                'completed_count' => (int)($statsRow['completed_count'] ?? 0),
                'failed_count' => (int)($statsRow['failed_count'] ?? 0),
                'refunded_count' => (int)($statsRow['refunded_count'] ?? 0),
                'total_revenue' => (float)($statsRow['total_revenue'] ?? 0),
                'total_external_provider_cost' => (float)($statsRow['total_external_provider_cost'] ?? 0),
                'total_internal_fulfilment_cost' => (float)($statsRow['total_internal_fulfilment_cost'] ?? 0),
                'total_provider_cost' => (float)($statsRow['total_provider_cost'] ?? 0),
                'total_margin' => (float)($statsRow['total_margin'] ?? 0),
            ],
        ]);
    }

    public function adminStaffList(Request $request): void
    {
        Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $rows = $this->db->fetchAll(
            'SELECT id, full_name, email, role FROM users WHERE role IN ("support", "staff", "manager", "admin", "superadmin") AND status = "active" ORDER BY full_name ASC'
        );
        Response::success(['staff' => $rows ?: []]);
    }

    public function adminDetail(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr
             LEFT JOIN users u ON u.id = mr.user_id
             WHERE mr.identity_type = "ADDITIONAL" AND (mr.id = :id1 OR mr.request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to access this order.');
        }

        Response::success(['request' => $this->formatRequestRow($row, true)]);
    }

    public function adminPollStatus(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id
             WHERE mr.identity_type = "ADDITIONAL" AND (mr.id = :id1 OR mr.request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to access this order.');
        }

        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Manual processing orders cannot be polled against external providers.', 422);
        }

        // Respect provider's recommended minimum 30-second interval between asynchronous status checks
        $minPollIntervalSeconds = 30;
        $lastPollTs = 0;
        $existingRespRaw = is_string($row['provider_response'] ?? null) ? json_decode($row['provider_response'], true) : null;
        $eventList = [];
        if (is_array($existingRespRaw)) {
            if (!empty($existingRespRaw['events']) && is_array($existingRespRaw['events'])) {
                $eventList = $existingRespRaw['events'];
            } elseif (!empty($existingRespRaw['history']) && is_array($existingRespRaw['history'])) {
                $eventList = $existingRespRaw['history'];
            }
        }
        foreach (array_reverse($eventList) as $evt) {
            $evtType = (string)($evt['event_type'] ?? $evt['event'] ?? '');
            $evtAt = (string)($evt['recorded_at'] ?? $evt['at'] ?? '');
            if (in_array($evtType, ['status_poll', 'status_poll_error', 'status_poll_not_found'], true) && $evtAt !== '') {
                $ts = strtotime($evtAt);
                if ($ts !== false && $ts > 0) {
                    $lastPollTs = $ts;
                    break;
                }
            }
        }
        $isTerminalRow = StatusNormalizationService::isTerminalStatus((string)($row['status'] ?? ''));
        if (!$isTerminalRow && $lastPollTs > 0 && (time() - $lastPollTs) < $minPollIntervalSeconds) {
            $waitSec = $minPollIntervalSeconds - (time() - $lastPollTs);
            Response::success([
                'updated' => false,
                'throttled' => true,
                'retry_after_seconds' => $waitSec,
                'request' => $this->formatRequestRow($row, true),
                'refund' => null,
            ], "Please wait at least {$minPollIntervalSeconds} seconds between status checks ({$waitSec}s remaining).");
        }

        $sync = $this->syncProviderStatusForRow($row, (string)$admin['id']);
        $fresh = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id WHERE mr.id = :id LIMIT 1',
            ['id' => $row['id']]
        ) ?: $sync['row'];

        if (empty($row['result_document_id']) && !empty($fresh['result_document_id']) && ($fresh['status'] ?? '') === 'completed') {
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Result Ready",
                "Your official result document for {$row['service_name']} ({$row['request_number']}) is now available to preview and download in your dashboard.",
                'success',
                (string)$row['request_number'],
                [
                    'event' => 'result_available',
                    'request_number' => $row['request_number'],
                    'status' => 'completed',
                    'service_name' => $row['service_name'],
                    'record_id' => $fresh['id'],
                    'record' => $fresh,
                    'document_id' => $fresh['result_document_id'],
                    'require_released_document' => true,
                ]
            );
        }

        Response::success([
            'updated' => $sync['updated'],
            'request' => $this->formatRequestRow($fresh, true),
            'refund' => $sync['refund'] ?? null,
        ], $sync['message']);
    }

    public function adminUpdateRequest(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id AND identity_type = "ADDITIONAL" LIMIT 1', ['id' => $id]);
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Internal manual orders must be transitioned through the Manual Fulfilment Desk workflow.', 422);
        }
        if (!Auth::hasPermission($admin, 'services')) {
            Response::forbidden('Access denied. Missing required services permission.');
        }

        $allowedStatuses = ['pending', 'under_review', 'assigned', 'processing', 'query_required', 'completed', 'failed', 'rejected', 'cancelled', 'refunded'];
        $targetStatus = strtolower(trim((string)($body['status'] ?? $row['status'])));
        if (!in_array($targetStatus, $allowedStatuses, true)) {
            Response::error('Invalid target status specified.', 422);
        }

        $remarks = array_key_exists('provider_remarks', $body) ? trim((string)$body['provider_remarks']) : (string)($row['provider_remarks'] ?? '');
        $adminNotes = array_key_exists('admin_notes', $body) ? trim((string)$body['admin_notes']) : (string)($row['admin_notes'] ?? '');
        $requestedCorrections = array_key_exists('requested_corrections', $body) ? trim((string)$body['requested_corrections']) : (string)($row['requested_corrections'] ?? '');
        $etaText = array_key_exists('estimated_completion_text', $body) ? trim((string)$body['estimated_completion_text']) : (string)($row['estimated_completion_text'] ?? '');
        $rowIsRefundable = !array_key_exists('is_refundable', $row) || (int)$row['is_refundable'] === 1;
        $triggerRefund = array_key_exists('trigger_refund', $body) ? ((bool)$body['trigger_refund'] && $rowIsRefundable) : $rowIsRefundable;

        $prevStatus = (string)$row['status'];
        if (!StatusNormalizationService::canTransition($prevStatus, $targetStatus)) {
            Response::error('This request is in a terminal state (' . strtoupper($prevStatus) . ') and cannot transition to ' . strtoupper($targetStatus) . '.', 422);
        }

        $refundRes = null;
        $docAudit = [];
        if (in_array($targetStatus, ['failed', 'rejected', 'refunded'], true) && $triggerRefund) {
            $refundRes = $this->issueSingleAtomicRefund(
                $id,
                $remarks ?: ($adminNotes ?: 'Rejected by administrator'),
                (string)$admin['id'],
                'refunded'
            );
            if ($adminNotes !== '') {
                $this->db->execute('UPDATE modification_requests SET admin_notes = :an WHERE id = :id', ['an' => $adminNotes, 'id' => $id]);
            }
        } else {
            $txResult = $this->db->withTransaction(function (Database $db) use ($id, $admin, $targetStatus, $remarks, $adminNotes, &$requestedCorrections, $etaText) {
                $locked = $db->fetchOne('SELECT * FROM modification_requests WHERE id = :id AND identity_type = "ADDITIONAL" LIMIT 1 FOR UPDATE', ['id' => $id]);
                if (!$locked) {
                    return ['error' => 'Service request not found.', 'code' => 404];
                }
                if (FulfilmentRouterService::isInternalManualOrder($locked)) {
                    return ['error' => 'Internal manual orders must be transitioned through the Manual Fulfilment Desk workflow.', 'code' => 422];
                }
                $lockedPrev = (string)$locked['status'];
                if (!StatusNormalizationService::canTransition($lockedPrev, $targetStatus)) {
                    return ['error' => 'Terminal requests (' . strtoupper($lockedPrev) . ') cannot be transitioned to another status.', 'code' => 422];
                }

                $gateAudit = [];
                if ($targetStatus === 'completed') {
                    $gate = ResultDocumentService::validateAndReleaseForCompletion($db, 'modification', $locked, $admin, [
                        'is_manual' => false,
                    ]);
                    if (empty($gate['ok'])) {
                        return [
                            'error' => (string)($gate['error'] ?? 'Completion gate requirements not met.'),
                            'code' => (int)($gate['code'] ?? 422),
                        ];
                    }
                    $gateAudit = $gate['audit'] ?? [];
                }

                $submittedFields = $this->decodeJsonColumn($locked['submitted_fields'] ?? null, []);
                if ($targetStatus === 'query_required') {
                    $submittedFields['query_review_status'] = 'awaiting_customer_response';
                    if ($requestedCorrections === '' && $remarks !== '') {
                        $requestedCorrections = $remarks;
                    }
                } elseif (in_array($targetStatus, ['processing', 'completed', 'under_review', 'assigned'], true) && !empty($submittedFields['query_review_status'])) {
                    $submittedFields['query_review_status'] = 'approved';
                }

                $db->execute(
                    'UPDATE modification_requests
                     SET status = :st,
                         submitted_fields = :sf,
                         provider_remarks = :prem,
                         admin_notes = :anotes,
                         requested_corrections = :reqcorr,
                         estimated_completion_text = :eta,
                         reviewed_by = :rby,
                         reviewed_at = NOW(),
                         completed_at = CASE WHEN :st2 = "completed" AND completed_at IS NULL THEN NOW() ELSE completed_at END,
                         updated_at = NOW()
                     WHERE id = :id',
                    [
                        'st' => $targetStatus,
                        'sf' => json_encode($submittedFields),
                        'prem' => $remarks,
                        'anotes' => $adminNotes,
                        'reqcorr' => $requestedCorrections !== '' ? $requestedCorrections : null,
                        'eta' => $etaText,
                        'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'],
                        'st2' => $targetStatus,
                        'id' => $id,
                    ]
                );

                return ['ok' => true, 'prev_status' => $lockedPrev, 'audit' => $gateAudit];
            });

            if (empty($txResult['ok'])) {
                Response::error((string)($txResult['error'] ?? 'Unable to update service request.'), (int)($txResult['code'] ?? 422));
            }
            $prevStatus = (string)($txResult['prev_status'] ?? $prevStatus);
            $docAudit = is_array($txResult['audit'] ?? null) ? $txResult['audit'] : [];
        }

        $fresh = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id WHERE mr.id = :id LIMIT 1',
            ['id' => $id]
        );
        $finalStatus = (string)($fresh['status'] ?? $targetStatus);

        if ($finalStatus !== $prevStatus || $remarks !== (string)($row['provider_remarks'] ?? '')) {
            $this->appendStatusHistory(
                (string)$id,
                $prevStatus,
                $finalStatus,
                'admin',
                (string)$admin['id'],
                $remarks !== '' ? $remarks : 'Administrator updated request status to ' . strtoupper(str_replace('_', ' ', $finalStatus)),
                true
            );
            $docReadyNote = ($finalStatus === 'completed' && !empty($fresh['result_document_id']))
                ? ' Your official PDF result is now ready to view and download in your dashboard.'
                : '';
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Update: " . strtoupper(str_replace('_', ' ', $finalStatus)),
                "Your {$row['service_name']} request ({$row['request_number']}) status is now " . strtoupper(str_replace('_', ' ', $finalStatus)) . '.' . $docReadyNote . (!empty($refundRes['refunded']) ? ' Wallet refund has been issued.' : '') . ($remarks ? " Remarks: {$remarks}" : ''),
                $finalStatus === 'completed' ? 'success' : (in_array($finalStatus, ['query_required', 'refunded', 'failed', 'rejected'], true) ? 'warning' : 'info'),
                (string)$row['request_number'],
                [
                    'request_number' => $row['request_number'],
                    'status' => $finalStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $id,
                    'record' => $fresh,
                    'document_id' => $fresh['result_document_id'] ?? ($docAudit['document_id'] ?? null),
                    'document_version' => $docAudit['version_number'] ?? null,
                    'event_key' => $finalStatus === 'completed'
                        ? "application_completed:additional_service:{$id}"
                        : "admin_update:additional_service:{$id}:{$finalStatus}:" . substr(hash('sha256', $remarks), 0, 12),
                ]
            );
            try {
                $refEngine = new ReferralEngineService($this->db);
                $srcRef = (string)(($fresh['payment_reference'] ?? $row['payment_reference']) ?: $row['request_number']);
                if ($finalStatus === 'completed' && $prevStatus !== 'completed') {
                    $refEngine->recordQualifyingTransaction([
                        'user_id' => (string)$row['user_id'],
                        'service_category' => 'additional_services',
                        'service_key' => (string)$row['service_key'],
                        'source_reference' => $srcRef,
                        'gross_amount' => (float)($fresh['customer_price'] ?? $row['customer_price'] ?? 0),
                        'wholesale_cost' => (float)($fresh['provider_cost'] ?? $row['provider_cost'] ?? 0),
                        'gateway_fee' => 0.0,
                    ]);
                } elseif (in_array($finalStatus, ['refunded', 'rejected', 'failed'], true)) {
                    $refEngine->reverseRewardsForSource($srcRef, 'Additional service rejected/refunded by admin', (string)$admin['id']);
                }
            } catch (Throwable) {
            }
        }

        if (!empty($fresh['payment_reference']) || !empty($row['payment_reference'])) {
            try {
                (new AdminOpsWalletService($this->db))->syncParentStatusForReference((string)($fresh['payment_reference'] ?? $row['payment_reference']));
            } catch (Throwable) {
            }
        }

        try {
            \HambakTech\Services\GlobalServiceActivityService::recordOrderSnapshot('modification_requests', (string)$id);
        } catch (Throwable) {
        }

        $this->recordAudit($admin, 'ADMIN_ADDITIONAL_SERVICE_UPDATED', [
            'request_id' => $id,
            'request_number' => $row['request_number'],
            'previous_status' => $prevStatus,
            'new_status' => $finalStatus,
            'refunded' => !empty($refundRes['refunded']),
            'document_id' => $docAudit['document_id'] ?? ($fresh['result_document_id'] ?? null),
            'document_version' => $docAudit['version_number'] ?? null,
            'sha256_hash' => $docAudit['sha256_hash'] ?? null,
            'uploaded_by' => $docAudit['uploaded_by'] ?? null,
            'verified_by' => $docAudit['verified_by'] ?? null,
            'approved_by' => $docAudit['approved_by'] ?? null,
            'released_at' => $docAudit['released_at'] ?? null,
        ], $request);

        Response::success([
            'request' => $fresh ? $this->formatRequestRow($fresh, true) : null,
            'refund' => $refundRes,
        ], 'Service request updated.');
    }

    public function adminAssign(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (id = :id1 OR request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            if (!Auth::hasPermission($admin, 'manual_fulfilment.assign')) {
                Response::forbidden('Access denied. Missing required manual_fulfilment.assign permission.');
            }
            $prevAssignee = trim((string)($row['assigned_to'] ?? $row['claimed_by'] ?? ''));
            $reqAssignee = trim((string)($body['staff_id'] ?? $body['assigned_to'] ?? ''));
            if ($prevAssignee !== '' && $prevAssignee !== $reqAssignee && !Auth::isManualFulfilmentSupervisor($admin)) {
                Response::forbidden('Only a supervisor or manager can reassign an already-assigned manual order.');
            }
        }

        $staffId = trim((string)($body['staff_id'] ?? $body['assigned_to'] ?? ''));
        $staffName = null;
        if ($staffId !== '') {
            $staffRow = $this->db->fetchOne(
                'SELECT id, full_name, email FROM users WHERE id = :sid AND role IN ("support", "staff", "manager", "admin", "superadmin") AND status = "active" LIMIT 1',
                ['sid' => $staffId]
            );
            if (!$staffRow) {
                Response::error('Selected staff assignee was not found or is inactive.', 422);
            }
            $staffName = (string)($staffRow['full_name'] ?: $staffRow['email']);
        }

        $prevStatus = (string)$row['status'];
        $transitionToAssigned = ($staffId !== '') && in_array($prevStatus, ['pending', 'under_review'], true) && (!array_key_exists('set_assigned_status', $body) || (bool)$body['set_assigned_status']);
        $newStatus = $transitionToAssigned ? 'assigned' : $prevStatus;

        $this->db->execute(
            'UPDATE modification_requests
             SET assigned_to = :ato,
                 assigned_staff_name = :aname,
                 assigned_at = CASE WHEN :ato2 IS NOT NULL THEN NOW() ELSE NULL END,
                 status = :st,
                 updated_at = NOW()
             WHERE id = :id',
            ['ato' => $staffId !== '' ? $staffId : null, 'aname' => $staffName, 'ato2' => $staffId !== '' ? $staffId : null, 'st' => $newStatus, 'id' => $row['id']]
        );

        $this->appendStatusHistory((string)$row['id'], $prevStatus, $newStatus, 'admin', (string)$admin['id'], $staffId !== '' ? "Assigned to staff officer: {$staffName}" : 'Staff assignment cleared', false);
        $this->recordAudit($admin, 'ADMIN_ADDITIONAL_ASSIGNED', ['request_id' => $row['id'], 'assigned_to' => $staffId ?: null], $request);

        $fresh = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id WHERE mr.id = :id LIMIT 1',
            ['id' => $row['id']]
        );
        Response::success(['request' => $fresh ? $this->formatRequestRow($fresh, true) : null], $staffId !== '' ? "Assigned to {$staffName}." : 'Assignment cleared.');
    }

    public function adminUpdateChecklist(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (id = :id1 OR request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to update this order checklist.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row) && !Auth::hasPermission($admin, 'manual_fulfilment.process')) {
            Response::forbidden('Access denied. Missing required manual_fulfilment.process permission.');
        }

        $rawChecklist = $body['checklist'] ?? [];
        if (!is_array($rawChecklist)) {
            Response::error('Invalid document checklist payload.', 422);
        }

        $normalized = [];
        $reviewerLabel = (string)($admin['full_name'] ?? $admin['email'] ?? $admin['id']);
        $now = date('Y-m-d H:i:s');
        $allowedStates = ['pending', 'verified', 'rejected', 'needs_reupload'];

        foreach ($rawChecklist as $docKey => $entry) {
            $k = preg_replace('/[^A-Za-z0-9_\-]/', '', (string)$docKey) ?? '';
            if ($k === '' || !is_array($entry)) {
                continue;
            }
            $st = strtolower(trim((string)($entry['status'] ?? 'pending')));
            if (!in_array($st, $allowedStates, true)) {
                $st = 'pending';
            }
            $normalized[$k] = [
                'status' => $st,
                'note' => trim((string)($entry['note'] ?? '')),
                'reviewed_by' => $reviewerLabel,
                'reviewed_at' => $now,
            ];
        }

        $this->db->execute(
            'UPDATE modification_requests SET document_review_checklist = :chk, reviewed_by = :rby, reviewed_at = NOW(), updated_at = NOW() WHERE id = :id',
            ['chk' => json_encode($normalized), 'rby' => $reviewerLabel, 'id' => $row['id']]
        );

        $this->recordAudit($admin, 'ADMIN_ADDITIONAL_CHECKLIST_UPDATED', ['request_id' => $row['id'], 'checklist_count' => count($normalized)], $request);

        $fresh = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id WHERE mr.id = :id LIMIT 1',
            ['id' => $row['id']]
        );
        Response::success(['request' => $fresh ? $this->formatRequestRow($fresh, true) : null], 'Document verification checklist saved.');
    }

    public function adminReviewInfo(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (id = :id1 OR request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        if (!Auth::canAccessManualRecord($admin, $row)) {
            Response::forbidden('You are not authorized to review clarifications for this order.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row) && !Auth::hasPermission($admin, 'manual_fulfilment.process')) {
            Response::forbidden('Access denied. Missing required manual_fulfilment.process permission.');
        }

        $decision = strtolower(trim((string)($body['decision'] ?? $body['action'] ?? '')));
        if (!in_array($decision, ['approve', 'request_more', 'reject'], true)) {
            Response::error('Invalid clarification review decision. Use approve, request_more, or reject.', 422);
        }

        $remarks = trim((string)($body['remarks'] ?? $body['requested_corrections'] ?? $body['note'] ?? ''));
        $prevStatus = (string)$row['status'];
        if (in_array($prevStatus, ['completed', 'refunded'], true)) {
            Response::error('Terminal request cannot be modified.', 422);
        }

        $submittedFields = $this->decodeJsonColumn($row['submitted_fields'] ?? null, []);
        $infoHistory = $this->decodeJsonColumn($row['additional_info_history'] ?? null, []);
        if (!empty($infoHistory)) {
            $lastIdx = count($infoHistory) - 1;
            $infoHistory[$lastIdx]['review_state'] = $decision === 'approve' ? 'approved' : ($decision === 'request_more' ? 'needs_more_correction' : 'rejected');
            $infoHistory[$lastIdx]['reviewed_at'] = date('Y-m-d H:i:s');
            if ($remarks !== '') {
                $infoHistory[$lastIdx]['admin_feedback'] = $remarks;
            }
        }

        $refundRes = null;
        if ($decision === 'approve') {
            $targetStatus = strtolower(trim((string)($body['next_status'] ?? 'processing')));
            if (!in_array($targetStatus, ['under_review', 'assigned', 'processing'], true)) {
                $targetStatus = 'processing';
            }
            $submittedFields['query_review_status'] = 'approved';
            $this->db->execute(
                'UPDATE modification_requests
                 SET status = :st, submitted_fields = :sf, additional_info_history = :aih, requested_corrections = NULL,
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks), reviewed_by = :rby, reviewed_at = NOW(), updated_at = NOW()
                 WHERE id = :id',
                ['st' => $targetStatus, 'sf' => json_encode($submittedFields), 'aih' => json_encode($infoHistory), 'prem' => $remarks, 'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'], 'id' => $row['id']]
            );
            $this->appendStatusHistory((string)$row['id'], $prevStatus, $targetStatus, 'admin', (string)$admin['id'], $remarks ?: 'Clarification approved by administrator.', true);
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Clarification Approved",
                "Your clarification for {$row['request_number']} was approved and processing has resumed.",
                'success',
                (string)$row['request_number'],
                [
                    'event' => 'clarification_approved',
                    'status' => $targetStatus,
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                    'event_key' => "clarification_approved:additional_service:{$row['id']}:" . count($infoHistory),
                ]
            );
        } elseif ($decision === 'request_more') {
            if ($remarks === '') {
                Response::error('Please specify what corrections or missing documents the customer should submit.', 422);
            }
            $submittedFields['query_review_status'] = 'awaiting_customer_response';
            $this->db->execute(
                'UPDATE modification_requests
                 SET status = "query_required", submitted_fields = :sf, additional_info_history = :aih, requested_corrections = :reqcorr, provider_remarks = :prem, reviewed_by = :rby, reviewed_at = NOW(), updated_at = NOW()
                 WHERE id = :id',
                ['sf' => json_encode($submittedFields), 'aih' => json_encode($infoHistory), 'reqcorr' => $remarks, 'prem' => $remarks, 'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'], 'id' => $row['id']]
            );
            $this->appendStatusHistory((string)$row['id'], $prevStatus, 'query_required', 'admin', (string)$admin['id'], 'Further correction requested: ' . $remarks, true);
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Further Correction Needed",
                "Action required on {$row['request_number']}: {$remarks}",
                'warning',
                (string)$row['request_number'],
                [
                    'event' => 'additional_info_required',
                    'status' => 'query_required',
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                    'event_key' => "additional_info_required:additional_service:{$row['id']}:" . count($infoHistory) . ':' . substr(hash('sha256', $remarks), 0, 10),
                ]
            );
        } else {
            $rowIsRefundable = !array_key_exists('is_refundable', $row) || (int)$row['is_refundable'] === 1;
            $rejectReason = $remarks ?: 'Clarification rejected by administrator';
            if ($rowIsRefundable) {
                $refundRes = $this->issueSingleAtomicRefund((string)$row['id'], $rejectReason, (string)$admin['id'], 'refunded');
                $finalSt = !empty($refundRes['refunded']) ? 'refunded' : 'rejected';
            } else {
                $this->db->execute(
                    'UPDATE modification_requests SET status = "rejected", provider_remarks = :prem, reviewed_by = :rby, reviewed_at = NOW(), updated_at = NOW() WHERE id = :id',
                    ['prem' => $rejectReason, 'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'], 'id' => $row['id']]
                );
                $finalSt = 'rejected';
            }
            $submittedFields['query_review_status'] = 'rejected';
            $this->db->execute('UPDATE modification_requests SET submitted_fields = :sf, additional_info_history = :aih WHERE id = :id', ['sf' => json_encode($submittedFields), 'aih' => json_encode($infoHistory), 'id' => $row['id']]);
            $this->appendStatusHistory((string)$row['id'], $prevStatus, $finalSt, 'admin', (string)$admin['id'], $rejectReason, true);
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Rejected",
                "Your request ({$row['request_number']}) was rejected ({$rejectReason})." . (!empty($refundRes['refunded']) ? ' Wallet refund issued.' : ''),
                'warning',
                (string)$row['request_number'],
                [
                    'event' => $finalSt === 'refunded' ? 'application_refunded' : 'application_rejected',
                    'status' => $finalSt,
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                ]
            );
        }

        $this->recordAudit($admin, 'ADMIN_ADDITIONAL_CLARIFICATION_REVIEWED', ['request_id' => $row['id'], 'decision' => $decision], $request);
        $fresh = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id WHERE mr.id = :id LIMIT 1',
            ['id' => $row['id']]
        );
        Response::success(['request' => $fresh ? $this->formatRequestRow($fresh, true) : null, 'refund' => $refundRes], 'Clarification review recorded.');
    }

    public function adminRetryResultFetch(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id
             WHERE mr.identity_type = "ADDITIONAL" AND (mr.id = :id1 OR mr.request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }
        if (FulfilmentRouterService::isInternalManualOrder($row)) {
            Response::error('Manual processing orders receive PDF results from processing staff rather than upstream provider fetch.', 422);
        }

        $sync = $this->syncProviderStatusForRow($row, (string)$admin['id']);
        $fresh = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id WHERE mr.id = :id LIMIT 1',
            ['id' => $row['id']]
        ) ?: $sync['row'];

        Response::success([
            'updated' => $sync['updated'],
            'request' => $this->formatRequestRow($fresh, true),
        ], !empty($fresh['result_document_id'])
            ? 'Official result document retrieved and stored securely.'
            : ($sync['message'] ?? 'Provider checked; no result document returned yet.'));
    }

    public function adminUploadResultDocument(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'manual_fulfilment']);
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (id = :id1 OR request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
        }

        $isManualOrder = FulfilmentRouterService::isInternalManualOrder($row);
        if ($isManualOrder) {
            if (!Auth::hasPermission($admin, 'manual_fulfilment.upload_result')) {
                Response::forbidden('Access denied. Missing required manual_fulfilment.upload_result permission.');
            }
            if (!Auth::canAccessManualRecord($admin, $row)) {
                Response::forbidden('You are not authorized to upload a result for this manual order.');
            }
            SchemaSync::syncManualFulfilmentPhase5Schema($this->db);
        } elseif (!Auth::hasPermission($admin, 'services')) {
            Response::forbidden('Access denied. Missing required services permission.');
        }

        if ($isManualOrder && in_array(strtolower(trim((string)($row['status'] ?? ''))), ['completed', 'rejected', 'refunded', 'cancelled'], true)) {
            Response::error('Cannot upload result documents for completed, rejected, refunded, or cancelled manual orders.', 422);
        }

        $file = $_FILES['file'] ?? $_FILES['result_pdf'] ?? [];
        $trackingId = trim((string)($request->input('tracking_id', '')));
        $remarks = trim((string)($request->input('provider_remarks', '')));
        $markCompleted = !$isManualOrder && in_array((string)$request->input('mark_completed', '1'), ['1', 'true', 'yes'], true);
        $notifyCustomerFlag = !$isManualOrder && in_array((string)$request->input('notify_customer', '1'), ['1', 'true', 'yes'], true);

        $doc = ResultDocumentService::storeAdminUploadedResultDocument($this->db, 'modification', $row, $file, (string)$admin['id'], $trackingId !== '' ? $trackingId : null, true);

        $prevStatus = (string)$row['status'];
        $docAudit = [];
        if ($isManualOrder) {
            $this->db->execute(
                'UPDATE modification_requests
                 SET result_verification_status = "pending_verification",
                     result_verified_by = NULL,
                     result_verified_at = NULL,
                     result_verification_notes = NULL,
                     awaiting_admin_review = 1,
                     provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks),
                     updated_at = NOW()
                 WHERE id = :id',
                ['prem' => $remarks, 'id' => $row['id']]
            );
        } elseif ($markCompleted && $prevStatus !== 'refunded') {
            $uploadTx = $this->db->withTransaction(function (Database $db) use ($row, $admin, $remarks) {
                $locked = $db->fetchOne('SELECT * FROM modification_requests WHERE id = :id AND identity_type = "ADDITIONAL" LIMIT 1 FOR UPDATE', ['id' => $row['id']]);
                if (!$locked) {
                    return ['error' => 'Service request not found.', 'code' => 404];
                }
                if (($locked['status'] ?? '') === 'refunded') {
                    return ['error' => 'Refunded requests cannot be marked completed.', 'code' => 422];
                }
                $gate = ResultDocumentService::validateAndReleaseForCompletion($db, 'modification', $locked, $admin, [
                    'is_manual' => false,
                    'auto_verify_non_manual' => true,
                ]);
                if (empty($gate['ok'])) {
                    return [
                        'error' => (string)($gate['error'] ?? 'Uploaded document failed completion gate validation.'),
                        'code' => (int)($gate['code'] ?? 422),
                    ];
                }
                $db->execute(
                    'UPDATE modification_requests SET status = "completed", provider_remarks = COALESCE(NULLIF(:prem, ""), provider_remarks), reviewed_by = :rby, reviewed_at = NOW(), completed_at = COALESCE(completed_at, NOW()), updated_at = NOW() WHERE id = :id AND status != "refunded"',
                    ['prem' => $remarks, 'rby' => $admin['full_name'] ?? $admin['email'] ?? $admin['id'], 'id' => $row['id']]
                );
                return ['ok' => true, 'audit' => $gate['audit'] ?? []];
            });
            if (empty($uploadTx['ok'])) {
                Response::error((string)($uploadTx['error'] ?? 'Unable to release uploaded result document.'), (int)($uploadTx['code'] ?? 422));
            }
            $docAudit = is_array($uploadTx['audit'] ?? null) ? $uploadTx['audit'] : [];
        } elseif ($remarks !== '') {
            $this->db->execute('UPDATE modification_requests SET provider_remarks = :prem, updated_at = NOW() WHERE id = :id', ['prem' => $remarks, 'id' => $row['id']]);
        }

        $fresh = $this->db->fetchOne(
            'SELECT mr.*, u.full_name as customer_name, u.email as customer_email, u.phone_number as customer_phone
             FROM modification_requests mr LEFT JOIN users u ON u.id = mr.user_id WHERE mr.id = :id LIMIT 1',
            ['id' => $row['id']]
        ) ?: $row;

        $this->appendStatusHistory((string)$row['id'], $prevStatus, (string)($fresh['status'] ?? $prevStatus), 'admin', (string)$admin['id'], $remarks ?: 'Official result document uploaded by administrator', !$isManualOrder);
        $this->recordAudit($admin, 'ADMIN_ADDITIONAL_RESULT_UPLOADED', [
            'request_id' => $row['id'],
            'request_number' => $row['request_number'],
            'document_id' => $doc['id'],
            'document_version' => $doc['version_number'] ?? ($docAudit['version_number'] ?? null),
            'sha256_hash' => $doc['sha256_hash'] ?? ($docAudit['sha256_hash'] ?? null),
            'mark_completed' => $markCompleted,
            'released_at' => $docAudit['released_at'] ?? null,
        ], $request);

        if (!$isManualOrder && $notifyCustomerFlag && (($fresh['status'] ?? '') === 'completed')) {
            $this->notifyCustomer(
                (string)$row['user_id'],
                "{$row['service_name']} Result Ready",
                "Your official result document for {$row['service_name']} ({$row['request_number']}) is now available to preview and download.",
                'success',
                (string)$row['request_number'],
                [
                    'event' => 'result_available',
                    'request_number' => $row['request_number'],
                    'status' => $fresh['status'],
                    'service_name' => $row['service_name'],
                    'record_id' => $row['id'],
                    'record' => $fresh,
                    'document_id' => $doc['id'],
                    'document_version' => $doc['version_number'] ?? ($docAudit['version_number'] ?? null),
                    'require_released_document' => true,
                    'event_key' => "result_available:additional_service:{$row['id']}:" . ($doc['id'] ?? ''),
                ]
            );
        }

        Response::success(['request' => $this->formatRequestRow($fresh, true)], 'Official result document uploaded and linked to request.');
    }

    public function adminServices(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $rows = $this->db->fetchAll(
            'SELECT s.*, c.code as category_code
             FROM service_catalogue s
             JOIN service_categories c ON c.id = s.category_id
             WHERE c.code = "additional_services"
             ORDER BY s.selling_price ASC, s.name ASC'
        );

        $services = [];
        foreach ($rows as $row) {
            $sk = (string)($row['service_key'] ?? '');
            if (($this->getMappingSpec($sk, $row['provider_id'] ?? null) ?? TwoSureVerifyAdapter::getAdditionalMappingSpec($sk)) !== null) {
                $services[] = $this->formatServiceRow($row, true);
            }
        }

        Response::success([
            'services' => $services,
            'unverified_services' => self::getUnverifiedServiceNotices(),
        ]);
    }

    public function adminUpdateService(Request $request, array $params): void
    {
        $admin = Auth::requirePermission($request, 'services');
        SchemaSync::syncAdditionalServicesCatalog($this->db);

        $key = trim((string)($params['key'] ?? ''));
        $body = $request->getBody();

        $existing = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code FROM service_catalogue s JOIN service_categories c ON c.id = s.category_id WHERE s.service_key = :sk AND c.code = "additional_services" LIMIT 1',
            ['sk' => $key]
        );
        if (!$existing) {
            Response::notFound('Additional service not found.');
        }

        $updates = [];
        $dbParams = ['id' => $existing['id']];

        if (isset($body['name']) && trim((string)$body['name']) !== '') {
            $updates[] = 'name = :nm';
            $dbParams['nm'] = trim((string)$body['name']);
        }
        if (array_key_exists('description', $body)) {
            $updates[] = 'description = :desc';
            $dbParams['desc'] = trim((string)$body['description']);
        }
        if (isset($body['selling_price']) || isset($body['price'])) {
            $price = isset($body['selling_price']) ? (float)$body['selling_price'] : (float)$body['price'];
            $updates[] = 'selling_price = :sp';
            $dbParams['sp'] = max(0.0, $price);
        }
        $isManual = strtolower((string)($existing['fulfilment_mode'] ?? '')) === 'internal_manual'
            || strtolower((string)($existing['provider_id'] ?? '')) === 'hambak_manual';

        foreach (['fulfilment_mode', 'internal_manual_eligible', 'sla_hours', 'provider_schema_verified'] as $protectedField) {
            if (array_key_exists($protectedField, $body)) {
                $incomingVal = is_bool($body[$protectedField]) ? ($body[$protectedField] ? '1' : '0') : trim((string)$body[$protectedField]);
                $existingVal = is_bool($existing[$protectedField] ?? null) ? (!empty($existing[$protectedField]) ? '1' : '0') : trim((string)($existing[$protectedField] ?? ''));
                if ($incomingVal !== '' && $incomingVal !== $existingVal) {
                    Response::error('Protected routing field (' . $protectedField . ') must be configured through the Unified Service Routing panel.', 422);
                }
            }
        }

        if (isset($body['wholesale_cost'])) {
            $reqWholesale = max(0.0, (float)$body['wholesale_cost']);
            if ($isManual) {
                if (abs($reqWholesale - (float)$existing['wholesale_cost']) >= 0.01) {
                    Response::error('External wholesale_cost cannot be overwritten on an internal_manual service.', 422);
                }
            } else {
                $updates[] = 'wholesale_cost = :wc';
                $dbParams['wc'] = $reqWholesale;
            }
        }
        if (isset($body['internal_fulfilment_cost'])) {
            $updates[] = 'internal_fulfilment_cost = :ifc';
            $dbParams['ifc'] = max(0.0, (float)$body['internal_fulfilment_cost']);
        }
        if (isset($body['is_active']) || isset($body['enabled'])) {
            $active = isset($body['is_active']) ? (bool)$body['is_active'] : (bool)$body['enabled'];
            $updates[] = 'is_active = :act';
            $dbParams['act'] = $active ? 1 : 0;
        }
        if (isset($body['is_refundable'])) {
            $updates[] = 'is_refundable = :ir';
            $dbParams['ir'] = (bool)$body['is_refundable'] ? 1 : 0;
        }
        if (array_key_exists('manual_label', $body)) {
            $updates[] = 'manual_label = :ml';
            $dbParams['ml'] = trim((string)$body['manual_label']) ?: 'Manual Processing';
        }
        if (array_key_exists('estimated_turnaround', $body)) {
            $updates[] = 'estimated_turnaround = :eta';
            $dbParams['eta'] = trim((string)$body['estimated_turnaround']);
        }
        if (array_key_exists('supported_notes', $body)) {
            $updates[] = 'supported_notes = :notes';
            $dbParams['notes'] = trim((string)$body['supported_notes']);
        }
        $providerChanged = false;
        $newProviderLower = strtolower(trim((string)($existing['provider_id'] ?? '')));
        if (array_key_exists('provider_id', $body) && trim((string)$body['provider_id']) !== '') {
            $reqProvRaw = trim((string)$body['provider_id']);
            $reqProv = strtolower($reqProvRaw);
            $existingProv = strtolower(trim((string)($existing['provider_id'] ?? '')));
            if ($reqProv !== $existingProv) {
                if ($isManual || in_array($reqProv, ['hambak_manual', 'internal_manual'], true)) {
                    Response::error('Fulfilment mode and HAMBAK MANUAL routing must be configured through the Unified Service Routing panel.', 422);
                }
                if ($reqProv === 'veripine') {
                    Response::error('Veripine does not support additional clearance/validation services.', 422);
                }
                if ($reqProv === 'thegreendome' && !FulfilmentRouterService::isSupportedByTheGreenDome($key, 'additional_services')) {
                    Response::error("TheGreenDome does not support service '{$key}'.", 422);
                }
                $providerChanged = true;
                $newProviderLower = $reqProv;
                $updates[] = 'provider_id = :pid';
                $dbParams['pid'] = $reqProvRaw;
            }
        }

        $existingEp = trim((string)($existing['endpoint'] ?? ''));
        $submittedEp = array_key_exists('endpoint', $body) ? trim((string)$body['endpoint']) : '';
        $epExplicitlyChanged = $submittedEp !== '' && $submittedEp !== $existingEp;
        $wholesaleExplicitlyChanged = array_key_exists('wholesale_cost', $body)
            && abs((float)$body['wholesale_cost'] - (float)($existing['wholesale_cost'] ?? 0)) >= 0.01;

        if ($epExplicitlyChanged) {
            if ($isManual) {
                Response::error('External provider endpoint cannot be modified on an internal_manual service.', 422);
            }
            $updates[] = 'endpoint = :ep';
            $dbParams['ep'] = $submittedEp;
        }

        if ($providerChanged) {
            try {
                $mapRow = $this->db->fetchOne(
                    'SELECT provider_endpoint, wholesale_cost FROM provider_service_mappings WHERE LOWER(provider_id) = :pid AND service_key = :sk LIMIT 1',
                    ['pid' => $newProviderLower, 'sk' => $key]
                );
                if ($mapRow) {
                    if (!$epExplicitlyChanged && !empty($mapRow['provider_endpoint'])) {
                        $updates = array_values(array_filter($updates, static fn($u) => !str_starts_with($u, 'endpoint =')));
                        $updates[] = 'endpoint = :ep';
                        $dbParams['ep'] = (string)$mapRow['provider_endpoint'];
                    }
                    if (!$wholesaleExplicitlyChanged && isset($mapRow['wholesale_cost']) && (float)$mapRow['wholesale_cost'] >= 0) {
                        $updates = array_values(array_filter($updates, static fn($u) => !str_starts_with($u, 'wholesale_cost =')));
                        $updates[] = 'wholesale_cost = :wc';
                        $dbParams['wc'] = (float)$mapRow['wholesale_cost'];
                    }
                }
            } catch (Throwable) {
            }
        }

        $targetSelling = isset($dbParams['sp']) ? (float)$dbParams['sp'] : (float)$existing['selling_price'];
        $targetWholesale = isset($dbParams['wc']) ? (float)$dbParams['wc'] : (float)$existing['wholesale_cost'];
        $targetInternalCost = isset($dbParams['ifc']) ? (float)$dbParams['ifc'] : (float)($existing['internal_fulfilment_cost'] ?? 0);
        $costFloor = $isManual ? $targetInternalCost : $targetWholesale;
        $costLabel = $isManual ? 'internal fulfilment cost' : 'wholesale cost';

        if ($targetSelling < $costFloor) {
            Response::error('Customer selling price cannot be lower than ' . $costLabel . '.', 422);
        }

        if (!empty($updates)) {
            $updates[] = 'updated_at = NOW()';
            $this->db->execute('UPDATE service_catalogue SET ' . implode(', ', $updates) . ' WHERE id = :id', $dbParams);
        }

        $fresh = $this->db->fetchOne(
            'SELECT s.*, c.code as category_code FROM service_catalogue s JOIN service_categories c ON c.id = s.category_id WHERE s.id = :id LIMIT 1',
            ['id' => $existing['id']]
        );
        if ($fresh) {
            $freshIsManual = strtolower((string)($fresh['fulfilment_mode'] ?? '')) === 'internal_manual'
                || strtolower((string)($fresh['provider_id'] ?? '')) === 'hambak_manual';
            if (!$freshIsManual) {
                SchemaSync::syncProviderServiceMapping($this->db, (string)($fresh['provider_id'] ?? '2sureverify'), $key, (string)($fresh['endpoint'] ?? ''), (float)($fresh['wholesale_cost'] ?? 0), !empty($fresh['is_active']) ? 1 : 0);
            }
        }

        $this->recordAudit($admin, 'ADMIN_ADDITIONAL_SERVICE_CONFIG_UPDATED', [
            'service_key' => $key,
            'selling_price' => $targetSelling,
            'wholesale_cost' => $targetWholesale,
            'internal_fulfilment_cost' => $targetInternalCost,
            'fulfilment_mode' => $fresh['fulfilment_mode'] ?? null,
        ], $request);
        Response::success(['service' => $fresh ? $this->formatServiceRow($fresh, true) : null], 'Service configuration updated.');
    }

    public function adminSyncCatalog(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        SchemaSync::syncAdditionalServicesCatalog($this->db, true);

        // 1. Synchronize documented TheGreenDome tariffs (IPE N295, Validation N350, Personalization N140)
        $tgdUpdated = SchemaSync::syncTheGreenDomeMappings($this->db);

        // 2. Synchronize live 2SureVerify tariffs across standby/active mappings and 2sureverify-routed services
        $adapter = new TwoSureVerifyAdapter();
        $twoSureUpdated = 0;
        if ($adapter->hasCredentials()) {
            $srvRes = $adapter->getServicesCatalog();
            $list = $srvRes['data'] ?? $srvRes['services'] ?? [];
            if (is_array($list) && !empty($list['services']) && is_array($list['services'])) {
                $list = $list['services'];
            }
            if (!empty($srvRes['success']) && is_array($list)) {
                $localRows = $this->db->fetchAll(
                    'SELECT s.id, s.service_key, s.endpoint, s.provider_id, s.wholesale_cost, s.selling_price, s.is_active,
                            COALESCE(s.fulfilment_mode, "provider_async") AS fulfilment_mode
                     FROM service_catalogue s
                     JOIN service_categories c ON c.id = s.category_id
                     WHERE c.code = "additional_services"'
                );
                $psmRows = $this->db->fetchAll(
                    'SELECT id, service_key, provider_endpoint, wholesale_cost
                     FROM provider_service_mappings
                     WHERE LOWER(provider_id) = "2sureverify"'
                );
                $psmBySk = [];
                foreach ($psmRows as $pm) {
                    $psmBySk[strtolower((string)$pm['service_key'])] = $pm;
                }

                foreach ($localRows as $lr) {
                    $sk = (string)$lr['service_key'];
                    $skLower = strtolower($sk);
                    $curPid = strtolower(trim((string)($lr['provider_id'] ?? '')));
                    $curMode = strtolower(trim((string)($lr['fulfilment_mode'] ?? 'provider_async')));
                    $psm = $psmBySk[$skLower] ?? null;

                    $matchEp = $psm && !empty($psm['provider_endpoint'])
                        ? (string)$psm['provider_endpoint']
                        : ($curPid === '2sureverify' ? (string)($lr['endpoint'] ?? '') : '');

                    $matched = TwoSureVerifyAdapter::matchCatalogEntry($sk, $matchEp, $list);
                    if (!$matched) {
                        continue;
                    }

                    $newWc = (float)$matched['price'];
                    $newEp = (string)$matched['endpoint'];

                    if ($psm) {
                        $curMapWc = (float)($psm['wholesale_cost'] ?? 0);
                        $curMapEp = trim((string)($psm['provider_endpoint'] ?? ''));
                        if (abs($curMapWc - $newWc) >= 0.01 || ($newEp !== '' && $curMapEp !== $newEp)) {
                            $this->db->execute(
                                'UPDATE provider_service_mappings
                                 SET wholesale_cost = :wc,
                                     provider_endpoint = COALESCE(NULLIF(:ep, ""), provider_endpoint)
                                 WHERE id = :id',
                                ['wc' => $newWc, 'ep' => $newEp, 'id' => $psm['id']]
                            );
                            $twoSureUpdated++;
                        }
                    } else {
                        SchemaSync::syncProviderServiceMapping(
                            $this->db,
                            '2sureverify',
                            $sk,
                            $newEp !== '' ? $newEp : (string)($lr['endpoint'] ?? ''),
                            $newWc,
                            !empty($lr['is_active']) ? 1 : 0
                        );
                        $twoSureUpdated++;
                    }

                    if ($curPid === '2sureverify' && $curMode !== 'internal_manual') {
                        $curCatWc = (float)($lr['wholesale_cost'] ?? 0);
                        $curCatSp = (float)($lr['selling_price'] ?? 0);
                        $wcFloor = round($newWc + max(250.0, $newWc * 0.25), -1);
                        if (abs($curCatWc - $newWc) >= 0.01 || $curCatSp < $newWc) {
                            $this->db->execute(
                                'UPDATE service_catalogue
                                 SET wholesale_cost = :wc,
                                     selling_price = CASE WHEN selling_price < :wc_chk THEN :wc_floor ELSE selling_price END,
                                     updated_at = NOW()
                                 WHERE id = :id
                                   AND LOWER(COALESCE(provider_id, "")) = "2sureverify"
                                   AND COALESCE(fulfilment_mode, "provider_async") <> "internal_manual"',
                                ['wc' => $newWc, 'wc_chk' => $newWc, 'wc_floor' => $wcFloor, 'id' => $lr['id']]
                            );
                            $twoSureUpdated++;
                        }
                    }
                }
            }
        }

        $updated = $twoSureUpdated + $tgdUpdated;
        $this->recordAudit($admin, 'ADMIN_ADDITIONAL_CATALOG_SYNCED', [
            'updated_services' => $updated,
            'updated_2sureverify' => $twoSureUpdated,
            'updated_thegreendome' => $tgdUpdated,
        ], $request);
        Response::success([
            'updated_services' => $updated,
            'updated_2sureverify' => $twoSureUpdated,
            'updated_thegreendome' => $tgdUpdated,
        ], "Synchronized additional services catalog ({$updated} wholesale updates: 2SureVerify {$twoSureUpdated}, TheGreenDome {$tgdUpdated}).");
    }

    /**
     * POST /api/additional-services/:id/retry-express-slip
     * Safe, idempotent retry to generate the genuine 2SureVerify nin_v1.php PDF slip
     * for a completed Express Personalization order whose slip generation previously failed.
     * Refuses historical orders (no express_slip_fulfilments row) and prevents duplicate ₦85 charges.
     */
    public function retryExpressSlip(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $isStaff = Auth::isAdmin($user) && (Auth::hasPermission($user, 'services') || Auth::hasPermission($user, 'manual_fulfilment'));
        $id = trim((string)($params['id'] ?? ''));

        $row = $this->db->fetchOne(
            'SELECT * FROM modification_requests WHERE identity_type = "ADDITIONAL" AND (id = :id1 OR request_number = :id2) LIMIT 1',
            ['id1' => $id, 'id2' => $id]
        );
        if (!$row) {
            Response::notFound('Service request not found.');
            return;
        }
        $isOwner = ((string)($row['user_id'] ?? '') === (string)($user['id'] ?? ''));
        $canStaffAccess = $isStaff && Auth::canAccessManualRecord($user, $row);
        if (!$isOwner && !$canStaffAccess) {
            Response::forbidden('Unauthorized access to service request.');
            return;
        }
        ServiceVisibilityService::assertAllowedOrForbidden(
            $this->db,
            $user,
            'additional_services',
            'additional_services',
            (string)($row['service_key'] ?? '')
        );
        if (strtolower(trim((string)($row['status'] ?? ''))) !== 'completed') {
            Response::error('Express slip generation can only be retried after the primary Express order is completed.', 422);
            return;
        }

        $res = ExpressSlipChainService::fulfilAfterPrimaryCompletion($this->db, $row, [], true);
        if (($res['status'] ?? '') === 'skipped_historical') {
            Response::error('This historical Express order predates the official slip chain and is not eligible for automatic slip generation.', 422);
            return;
        }

        $freshRow = $this->db->fetchOne('SELECT * FROM modification_requests WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
        Response::success([
            'slip_result' => $res,
            'request' => $this->formatRequestRow($freshRow, $canStaffAccess),
        ], !empty($res['ok'])
            ? (!empty($res['already_completed']) ? 'Official provider slip is already generated and ready.' : 'Official provider slip generated successfully.')
            : (string)($res['error'] ?? 'Could not generate official provider slip right now. Please try again shortly.')
        );
    }
}
