<?php
/**
 * @file PricingSafeguardService.php
 * Central Pre-Debit Financial Loss Prevention & Service Pricing Governance Engine
 *
 * Guarantees:
 *   1. Separates customer_price (selling price), external provider_cost (wholesale),
 *      and internal_fulfilment_cost (HAMBAK manual) — NEVER double-counts alternative modes.
 *   2. Blocks confirmed loss-making purchases (expected_cost + fees + commission > customer_price)
 *      for ordinary customers unless an authorized admin approved an active, unexpired
 *      promotional subsidy exception in `pricing_subsidy_exceptions`.
 *   3. Logs every subsidized transaction in `pricing_exception_usage_logs` with admin_id,
 *      service, transaction_reference, approved_selling_price, expected_loss, reason, approved_at.
 *   4. NEVER exposes provider_cost, internal_fulfilment_cost, or margin in customer-facing errors.
 *   5. NEVER invents provider costs or auto-increases customer prices.
 *   6. NEVER modifies historical transaction amounts, costs, or profits.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use Throwable;

class PricingSafeguardService
{
    private Database $db;

    public const SAFE_BLOCK_MESSAGE = 'This service is temporarily unavailable while pricing is being updated. Please try again shortly or contact support.';
    public const SAFE_INACTIVE_MESSAGE = 'This service is currently unavailable.';

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        SchemaSync::syncPricingSafeguardSchema($this->db);
    }

    /**
     * Generates a UUID v4 string without external dependencies.
     */
    private static function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }

    /**
     * Reads current airtime customer discount & verified provider wholesale discount.
     * Both default safely to 0.0% (NEVER an invented 2.5% or 3.0% discount).
     */
    public function readAirtimeConfig(): array
    {
        $custDisc = 0.0;
        $wholesaleDisc = 0.0;
        $provider = 'ulamadata';
        $custUpdatedAt = null;
        $wholesaleUpdatedAt = null;
        $wholesaleConfigured = false;

        try {
            $rows = $this->db->fetchAll(
                "SELECT setting_key, setting_value, updated_at FROM system_settings
                 WHERE setting_key IN ('airtime_discount_percent', 'airtime_wholesale_discount_percent', 'active_telecom_provider')"
            );
            foreach ($rows as $row) {
                $key = (string)($row['setting_key'] ?? '');
                $val = trim((string)($row['setting_value'] ?? ''));
                if ($key === 'airtime_discount_percent' && is_numeric($val)) {
                    $custDisc = round(max(0.0, min(50.0, (float)$val)), 4);
                    $custUpdatedAt = $row['updated_at'] ?? null;
                } elseif ($key === 'airtime_wholesale_discount_percent' && is_numeric($val)) {
                    $wholesaleDisc = round(max(0.0, min(50.0, (float)$val)), 4);
                    $wholesaleUpdatedAt = $row['updated_at'] ?? null;
                    $wholesaleConfigured = true;
                } elseif ($key === 'active_telecom_provider' && $val !== '') {
                    $provider = strtolower($val);
                }
            }
        } catch (Throwable) {
            // Safe defaults remain 0.0%
        }

        // Sample evaluation on ₦100 face value
        $sampleCharge = round(100.0 * (1.0 - $custDisc / 100.0), 2);
        $sampleCost = round(100.0 * (1.0 - $wholesaleDisc / 100.0), 2);
        $sampleMargin = round($sampleCharge - $sampleCost, 2);

        $activeException = null;
        if ($sampleMargin < 0) {
            $activeException = $this->findActiveException('airtime', 'airtime:*', $sampleCharge, abs($sampleMargin), $custDisc);
        }

        $status = 'profitable';
        if ($sampleMargin < 0) {
            $status = $activeException ? 'subsidy_approved' : 'loss_blocked';
        } elseif ($sampleMargin === 0.0) {
            $status = 'break_even';
        }

        $verif = $this->getCostVerification('airtime', 'airtime:*');

        return [
            'active_provider' => $provider,
            'customer_discount_percent' => $custDisc,
            'provider_wholesale_discount_percent' => $wholesaleDisc,
            'wholesale_discount_configured' => $wholesaleConfigured,
            'customer_charge_percent' => round(100.0 - $custDisc, 4),
            'provider_cost_percent' => round(100.0 - $wholesaleDisc, 4),
            'net_margin_percent' => round($wholesaleDisc - $custDisc, 4),
            'sample_100_charge' => $sampleCharge,
            'sample_100_cost' => $sampleCost,
            'sample_100_margin' => $sampleMargin,
            'pricing_status' => $status,
            'active_exception' => $activeException,
            'customer_discount_updated_at' => $custUpdatedAt,
            'wholesale_discount_updated_at' => $wholesaleUpdatedAt,
            'last_cost_verified_at' => $verif['verified_at'] ?? $wholesaleUpdatedAt,
            'verification_note' => $verif['evidence_note'] ?? null,
        ];
    }

    /**
     * Estimates referral commission liability for a user purchase if referral engine is active
     * and the customer was referred. Returns 0.0 safely when disabled or unreferred.
     */
    public function estimateReferralCommission(string $userId, float $customerPrice, string $serviceDomain = ''): float
    {
        if ($userId === '' || $customerPrice <= 0) {
            return 0.0;
        }
        try {
            $refRow = $this->db->fetchOne(
                "SELECT referred_by FROM users WHERE id = ? LIMIT 1",
                [$userId]
            );
            $referredBy = trim((string)($refRow['referred_by'] ?? ''));
            if ($referredBy === '') {
                return 0.0;
            }
            $cfgRow = $this->db->fetchOne(
                "SELECT setting_value FROM system_settings WHERE setting_key = 'referral_engine_config' LIMIT 1"
            );
            if (!$cfgRow || empty($cfgRow['setting_value'])) {
                return 0.0;
            }
            $cfg = json_decode((string)$cfgRow['setting_value'], true);
            if (!is_array($cfg) || empty($cfg['enabled'])) {
                return 0.0;
            }
            $minAmount = (float)($cfg['min_qualifying_amount'] ?? 0);
            if ($customerPrice < $minAmount) {
                return 0.0;
            }
            // Only apply percentage commission when mode is recurring/per_transaction percentage
            $rate = (float)($cfg['commission_percent'] ?? ($cfg['default_commission_percent'] ?? 0));
            $fixed = (float)($cfg['fixed_commission_amount'] ?? 0);
            $rewardType = strtolower((string)($cfg['reward_type'] ?? ''));
            if ($rewardType === 'percentage' && $rate > 0) {
                $est = round($customerPrice * ($rate / 100.0), 2);
                $cap = (float)($cfg['max_reward_per_transaction'] ?? 0);
                if ($cap > 0 && $est > $cap) {
                    $est = $cap;
                }
                return max(0.0, $est);
            }
            if ($rewardType === 'fixed' && $fixed > 0 && !empty($cfg['recurring_rewards'])) {
                return round($fixed, 2);
            }
        } catch (Throwable) {
            // Never block a purchase due to optional referral table variations
        }
        return 0.0;
    }

    /**
     * Core pricing safeguard evaluator.
     *
     * Required keys in $params:
     *   - service_domain: string (airtime|telecom_plan|airtime_pin|data_pin|cable|electricity|exam|bulksms|service_catalogue)
     *   - service_key: string
     *   - customer_price: float (effective selling price charged to customer)
     * Optional keys:
     *   - service_name: string
     *   - provider_id: string
     *   - fulfilment_mode: string ('internal_manual'|'hambak_manual'|'provider_instant'|'provider_async'|'external')
     *   - is_active: bool (default true)
     *   - provider_cost: float|null (external wholesale cost)
     *   - internal_fulfilment_cost: float|null (HAMBAK manual cost)
     *   - provider_fee: float (default 0.0)
     *   - commission: float (default 0.0 — agent/reseller/referral commission)
     *   - user_id: string (optional — auto-estimates referral commission if commission not explicitly passed)
     *   - customer_discount_percent: float|null (for airtime/percentage rules)
     *   - allow_unverified_cost_if_positive_ref: bool (default true for manual services where ic=0 & selling_price > wholesale_cost)
     *   - block_unverified_cost: bool (default false)
     */
    public function evaluate(array $params): array
    {
        $domain = trim((string)($params['service_domain'] ?? 'service_catalogue'));
        $serviceKey = trim((string)($params['service_key'] ?? ''));
        $serviceName = trim((string)($params['service_name'] ?? $serviceKey));
        $providerId = trim((string)($params['provider_id'] ?? ''));
        $rawMode = strtolower(trim((string)($params['fulfilment_mode'] ?? 'external')));
        $isManual = in_array($rawMode, ['internal_manual', 'hambak_manual', 'manual'], true)
            || strtolower($providerId) === 'hambak_manual';
        $fulfilmentMode = $isManual ? 'internal_manual' : 'external';
        $isActive = array_key_exists('is_active', $params) ? (bool)$params['is_active'] : true;

        $customerPrice = round((float)($params['customer_price'] ?? 0.0), 2);
        $providerCost = array_key_exists('provider_cost', $params) && $params['provider_cost'] !== null
            ? round(max(0.0, (float)$params['provider_cost']), 2)
            : null;
        $internalCost = array_key_exists('internal_fulfilment_cost', $params) && $params['internal_fulfilment_cost'] !== null
            ? round(max(0.0, (float)$params['internal_fulfilment_cost']), 2)
            : null;
        $providerFee = round(max(0.0, (float)($params['provider_fee'] ?? 0.0)), 2);

        $commission = array_key_exists('commission', $params) && $params['commission'] !== null
            ? round(max(0.0, (float)$params['commission']), 2)
            : 0.0;
        if ($commission === 0.0 && !empty($params['user_id']) && !empty($params['include_referral_commission'])) {
            $commission = $this->estimateReferralCommission((string)$params['user_id'], $customerPrice, $domain);
        }

        $discountPercent = array_key_exists('customer_discount_percent', $params) && $params['customer_discount_percent'] !== null
            ? round((float)$params['customer_discount_percent'], 4)
            : null;

        $allowUnverifiedWithPosRef = array_key_exists('allow_unverified_cost_if_positive_ref', $params)
            ? (bool)$params['allow_unverified_cost_if_positive_ref']
            : true;
        $blockUnverified = !empty($params['block_unverified_cost']);

        // Determine SINGLE active cost basis — NEVER double-count external + internal costs
        $costBasis = 'provider_cost';
        $effectiveCost = 0.0;
        $costVerified = true;
        $externalModeLossRisk = false;
        $externalModeMargin = null;

        if ($providerCost !== null && $providerCost > 0) {
            $externalModeMargin = round($customerPrice - ($providerCost + $providerFee + $commission), 2);
        }

        if ($isManual) {
            if ($internalCost !== null && $internalCost > 0) {
                $costBasis = 'internal_fulfilment_cost';
                $effectiveCost = $internalCost;
                $costVerified = true;
            } else {
                $costBasis = 'unverified';
                $effectiveCost = 0.0;
                $costVerified = false;
            }
            if ($externalModeMargin !== null && $externalModeMargin < 0) {
                $externalModeLossRisk = true;
            }
        } else {
            if ($providerCost !== null && $providerCost > 0) {
                $costBasis = 'provider_cost';
                $effectiveCost = $providerCost;
                $costVerified = true;
            } else {
                $costBasis = 'unverified';
                $effectiveCost = 0.0;
                $costVerified = false;
            }
        }

        $totalCost = round($effectiveCost + $providerFee + $commission, 2);
        $expectedMargin = $costVerified ? round($customerPrice - $totalCost, 2) : null;
        $expectedLoss = ($expectedMargin !== null && $expectedMargin < 0) ? round(abs($expectedMargin), 2) : 0.0;

        $base = [
            'service_domain' => $domain,
            'service_key' => $serviceKey,
            'service_name' => $serviceName,
            'provider_id' => $providerId,
            'fulfilment_mode' => $fulfilmentMode,
            'cost_basis' => $costBasis,
            'is_active' => $isActive,
            'customer_price' => $customerPrice,
            'provider_cost' => $providerCost,
            'internal_fulfilment_cost' => $internalCost,
            'effective_cost' => $effectiveCost,
            'provider_fee' => $providerFee,
            'commission' => $commission,
            'total_cost' => $totalCost,
            'expected_margin' => $expectedMargin,
            'expected_loss' => $expectedLoss,
            'external_mode_loss_risk' => $externalModeLossRisk,
            'external_mode_margin' => $externalModeMargin,
            'cost_verified' => $costVerified,
            'exception' => null,
            'block_code' => null,
            'customer_message' => '',
            'admin_reason' => '',
            'allowed' => true,
            'pricing_status' => 'profitable',
        ];

        if (!$isActive) {
            $base['allowed'] = false;
            $base['pricing_status'] = 'inactive';
            $base['block_code'] = 'SERVICE_INACTIVE';
            $base['customer_message'] = self::SAFE_INACTIVE_MESSAGE;
            $base['admin_reason'] = 'Service is inactive.';
            return $base;
        }

        if ($customerPrice <= 0.0) {
            $base['allowed'] = false;
            $base['pricing_status'] = 'loss_blocked';
            $base['block_code'] = 'INVALID_SELLING_PRICE';
            $base['customer_message'] = self::SAFE_BLOCK_MESSAGE;
            $base['admin_reason'] = 'Customer selling price must be greater than ₦0.00.';
            return $base;
        }

        // Unverified cost handling
        if (!$costVerified) {
            $base['pricing_status'] = 'unverified_cost';
            // If reference external cost is known and already exceeds selling price, treat as loss-risk block
            if ($isManual && $externalModeMargin !== null && $externalModeMargin < 0) {
                $refLoss = round(abs($externalModeMargin), 2);
                $exception = $this->findActiveException($domain, $serviceKey, $customerPrice, $refLoss, $discountPercent);
                if ($exception !== null) {
                    $base['allowed'] = true;
                    $base['pricing_status'] = 'subsidy_approved';
                    $base['expected_loss'] = $refLoss;
                    $base['exception'] = $exception;
                    $base['admin_reason'] = 'Unverified manual cost with negative external reference allowed under approved subsidy exception.';
                    return $base;
                }
                $base['allowed'] = false;
                $base['pricing_status'] = 'loss_blocked';
                $base['block_code'] = 'LOSS_MAKING_SERVICE_BLOCKED';
                $base['expected_loss'] = $refLoss;
                $base['customer_message'] = self::SAFE_BLOCK_MESSAGE;
                $base['admin_reason'] = 'Internal fulfilment cost is unverified (₦0) and external reference wholesale cost exceeds selling price.';
                return $base;
            }

            if ($blockUnverified || (!$allowUnverifiedWithPosRef && !($isManual && $externalModeMargin !== null && $externalModeMargin >= 0))) {
                $base['allowed'] = false;
                $base['block_code'] = 'UNVERIFIED_COST_BLOCKED';
                $base['customer_message'] = self::SAFE_BLOCK_MESSAGE;
                $base['admin_reason'] = 'Service cost is unverified and requires administrator verification.';
                return $base;
            }

            // Flagged for admin review, allowed because reference cost is profitable (or not negative)
            $base['allowed'] = true;
            $base['admin_reason'] = $isManual
                ? 'Internal fulfilment cost is ₦0.00 (unverified); flagged for administrator review.'
                : 'Provider cost is unverified; flagged for administrator review.';
            return $base;
        }

        // Verified cost comparison: block any confirmed loss unless approved promotional subsidy exists
        if ($expectedMargin < 0) {
            $exception = $this->findActiveException($domain, $serviceKey, $customerPrice, $expectedLoss, $discountPercent);
            if ($exception !== null) {
                $base['allowed'] = true;
                $base['pricing_status'] = 'subsidy_approved';
                $base['exception'] = $exception;
                $base['admin_reason'] = sprintf(
                    'Approved promotional subsidy exception #%s by %s (max loss ₦%.2f, expected loss ₦%.2f).',
                    $exception['id'],
                    $exception['approved_by_name'] ?: $exception['approved_by'],
                    (float)$exception['max_expected_loss_per_txn'],
                    $expectedLoss
                );
                return $base;
            }

            $base['allowed'] = false;
            $base['pricing_status'] = 'loss_blocked';
            $base['block_code'] = 'LOSS_MAKING_SERVICE_BLOCKED';
            $base['customer_message'] = self::SAFE_BLOCK_MESSAGE;
            $base['admin_reason'] = sprintf(
                'Blocked confirmed negative margin on %s:%s (selling ₦%.2f < total cost ₦%.2f [base ₦%.2f + fee ₦%.2f + comm ₦%.2f], loss ₦%.2f).',
                $domain,
                $serviceKey,
                $customerPrice,
                $totalCost,
                $effectiveCost,
                $providerFee,
                $commission,
                $expectedLoss
            );
            return $base;
        }

        if ($expectedMargin === 0.0) {
            $base['pricing_status'] = 'break_even';
            $base['admin_reason'] = 'Break-even pricing (₦0.00 net margin).';
            return $base;
        }

        $base['pricing_status'] = 'profitable';
        $base['admin_reason'] = sprintf('Profitable (+₦%.2f expected margin).', $expectedMargin);
        return $base;
    }

    /**
     * Convenience helper for controllers: evaluates pricing and immediately responds HTTP 409
     * with a strictly customer-safe message (NO provider cost / margin leaked) when blocked.
     */
    public function enforceOrRespond(array $params): array
    {
        if (AdminOpsContext::isActive()) {
            return [
                'allowed' => true,
                'execution_context' => AdminOpsContext::CONTEXT_ADMIN_INTERNAL,
                'service_domain' => (string)($params['service_domain'] ?? ''),
                'service_key' => (string)($params['service_key'] ?? ''),
                'block_code' => null,
                'admin_reason' => 'ADMIN_INTERNAL cost-mode execution bypasses retail margin floor.',
                'customer_message' => '',
            ];
        }
        $eval = $this->evaluate($params);
        if (!$eval['allowed']) {
            error_log(sprintf(
                '[PricingSafeguard BLOCKED] domain=%s key=%s code=%s user=%s reason=%s',
                $eval['service_domain'],
                $eval['service_key'],
                (string)$eval['block_code'],
                (string)($params['user_id'] ?? 'unknown'),
                $eval['admin_reason']
            ));
            Response::json([
                'success' => false,
                'status' => 'error',
                'code' => $eval['block_code'] ?? 'LOSS_MAKING_SERVICE_BLOCKED',
                'message' => $eval['customer_message'] ?: self::SAFE_BLOCK_MESSAGE,
            ], 409);
        }
        return $eval;
    }

    /**
     * Finds a matching active, unexpired promotional subsidy exception that covers
     * the transaction's selling price / discount and expected loss.
     */
    public function findActiveException(
        string $domain,
        string $serviceKey,
        float $customerPrice,
        float $expectedLoss,
        ?float $discountPercent = null
    ): ?array {
        try {
            $candidates = [$serviceKey];
            if ($domain === 'airtime' && $serviceKey !== 'airtime:*') {
                $candidates[] = 'airtime:*';
            }
            $placeholders = implode(',', array_fill(0, count($candidates), '?'));
            $sql = "SELECT * FROM pricing_subsidy_exceptions
                    WHERE service_domain = ?
                      AND service_key IN ({$placeholders})
                      AND status = 'active'
                      AND (expires_at IS NULL OR expires_at > NOW())
                    ORDER BY CASE WHEN service_key = ? THEN 0 ELSE 1 END, approved_at DESC";
            $rows = $this->db->fetchAll($sql, array_merge([$domain], $candidates, [$serviceKey]));

            foreach ($rows as $row) {
                $maxLoss = round((float)($row['max_expected_loss_per_txn'] ?? 0), 2);
                if ($expectedLoss > $maxLoss + 0.001) {
                    continue;
                }
                if ($row['approved_selling_price'] !== null && $row['approved_selling_price'] !== '') {
                    $minApprovedPrice = round((float)$row['approved_selling_price'], 2);
                    if ($customerPrice + 0.001 < $minApprovedPrice) {
                        continue;
                    }
                }
                if ($discountPercent !== null && $row['approved_discount_percent'] !== null && $row['approved_discount_percent'] !== '') {
                    $maxApprovedDisc = round((float)$row['approved_discount_percent'], 4);
                    if ($discountPercent > $maxApprovedDisc + 0.0001) {
                        continue;
                    }
                }
                return $row;
            }
        } catch (Throwable) {
            return null;
        }
        return null;
    }

    /**
     * Records usage of an approved promotional subsidy exception against a transaction.
     * Required fields: admin_id, service, transaction_reference, approved_selling_price,
     * expected_loss, reason, approved_at.
     */
    public function recordExceptionUsage(array $eval, string $transactionReference, string $userId): void
    {
        $exception = $eval['exception'] ?? null;
        if (!is_array($exception) || empty($exception['id'])) {
            return;
        }
        try {
            $this->db->execute(
                "INSERT INTO pricing_exception_usage_logs
                    (id, exception_id, admin_id, service_domain, service_key, service_name,
                     transaction_reference, user_id, approved_selling_price, expected_cost,
                     fees_and_commission, expected_loss, reason, approved_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    self::uuid(),
                    (string)$exception['id'],
                    (string)$exception['approved_by'],
                    (string)$eval['service_domain'],
                    (string)$eval['service_key'],
                    (string)($eval['service_name'] ?? $eval['service_key']),
                    $transactionReference,
                    $userId,
                    round((float)$eval['customer_price'], 2),
                    round((float)$eval['effective_cost'], 2),
                    round((float)($eval['provider_fee'] + $eval['commission']), 2),
                    round((float)$eval['expected_loss'], 2),
                    (string)$exception['reason'],
                    (string)$exception['approved_at'],
                ]
            );
        } catch (Throwable $e) {
            error_log('[PricingSafeguard recordExceptionUsage Error]: ' . $e->getMessage());
        }
    }

    /**
     * Admin: Approves a documented promotional subsidy exception.
     */
    public function approveException(array $payload, array $admin): array
    {
        $domain = trim((string)($payload['service_domain'] ?? ''));
        $allowedDomains = [
            'airtime', 'telecom_plan', 'airtime_pin', 'data_pin',
            'cable', 'electricity', 'exam', 'bulksms', 'service_catalogue',
        ];
        if (!in_array($domain, $allowedDomains, true)) {
            throw new \InvalidArgumentException('Invalid service_domain.');
        }

        $serviceKey = trim((string)($payload['service_key'] ?? ''));
        if ($serviceKey === '' || strlen($serviceKey) > 120) {
            throw new \InvalidArgumentException('service_key is required (max 120 chars).');
        }

        $serviceName = trim((string)($payload['service_name'] ?? $serviceKey));
        $reason = trim((string)($payload['reason'] ?? ''));
        if (strlen($reason) < 8) {
            throw new \InvalidArgumentException('A documented justification reason (at least 8 characters) is required.');
        }

        $maxLoss = round((float)($payload['max_expected_loss_per_txn'] ?? 0), 2);
        if ($maxLoss <= 0) {
            throw new \InvalidArgumentException('max_expected_loss_per_txn must be greater than 0.');
        }

        $approvedPrice = null;
        if (isset($payload['approved_selling_price']) && $payload['approved_selling_price'] !== '' && $payload['approved_selling_price'] !== null) {
            $approvedPrice = round((float)$payload['approved_selling_price'], 2);
            if ($approvedPrice <= 0) {
                throw new \InvalidArgumentException('approved_selling_price must be greater than 0.');
            }
        }

        $approvedDisc = null;
        if (isset($payload['approved_discount_percent']) && $payload['approved_discount_percent'] !== '' && $payload['approved_discount_percent'] !== null) {
            $approvedDisc = round((float)$payload['approved_discount_percent'], 2);
            if ($approvedDisc < 0 || $approvedDisc > 50) {
                throw new \InvalidArgumentException('approved_discount_percent must be between 0 and 50.');
            }
        }

        $expiresAt = null;
        if (!empty($payload['expires_at'])) {
            $ts = strtotime((string)$payload['expires_at']);
            if ($ts === false || $ts <= time()) {
                throw new \InvalidArgumentException('expires_at must be a valid future date/time.');
            }
            $expiresAt = date('Y-m-d H:i:s', $ts);
        }

        $adminId = (string)($admin['id'] ?? $admin['user_id'] ?? 'admin');
        $adminName = trim((string)($admin['full_name'] ?? $admin['name'] ?? $admin['email'] ?? $adminId));
        $id = self::uuid();
        $now = date('Y-m-d H:i:s');

        $this->db->execute(
            "INSERT INTO pricing_subsidy_exceptions
                (id, service_domain, service_key, service_name, approved_selling_price,
                 approved_discount_percent, max_expected_loss_per_txn, reason, status,
                 approved_by, approved_by_name, approved_at, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)",
            [
                $id, $domain, $serviceKey, $serviceName, $approvedPrice,
                $approvedDisc, $maxLoss, $reason, $adminId, $adminName, $now, $expiresAt,
            ]
        );

        $row = $this->db->fetchOne('SELECT * FROM pricing_subsidy_exceptions WHERE id = ? LIMIT 1', [$id]);
        return $row ?? ['id' => $id];
    }

    /**
     * Admin: Revokes an existing promotional subsidy exception.
     */
    public function revokeException(string $id, string $reason, array $admin): array
    {
        $existing = $this->db->fetchOne('SELECT * FROM pricing_subsidy_exceptions WHERE id = ? LIMIT 1', [$id]);
        if (!$existing) {
            throw new \RuntimeException('Subsidy exception not found.');
        }
        $adminId = (string)($admin['id'] ?? $admin['user_id'] ?? 'admin');
        $cleanReason = trim($reason) !== '' ? substr(trim($reason), 0, 500) : 'Revoked by administrator';

        $this->db->execute(
            "UPDATE pricing_subsidy_exceptions
             SET status = 'revoked', revoked_by = ?, revoked_at = NOW(), revoke_reason = ?
             WHERE id = ?",
            [$adminId, $cleanReason, $id]
        );

        return $this->db->fetchOne('SELECT * FROM pricing_subsidy_exceptions WHERE id = ? LIMIT 1', [$id]) ?? $existing;
    }

    public function listExceptions(?string $status = null): array
    {
        try {
            // Auto-mark expired exceptions
            $this->db->execute(
                "UPDATE pricing_subsidy_exceptions SET status = 'expired'
                 WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= NOW()"
            );
            if ($status !== null && in_array($status, ['active', 'revoked', 'expired'], true)) {
                return $this->db->fetchAll(
                    'SELECT * FROM pricing_subsidy_exceptions WHERE status = ? ORDER BY approved_at DESC LIMIT 200',
                    [$status]
                );
            }
            return $this->db->fetchAll('SELECT * FROM pricing_subsidy_exceptions ORDER BY approved_at DESC LIMIT 200');
        } catch (Throwable) {
            return [];
        }
    }

    public function listExceptionUsageLogs(int $limit = 100): array
    {
        $safeLimit = max(1, min(500, $limit));
        try {
            return $this->db->fetchAll(
                "SELECT * FROM pricing_exception_usage_logs ORDER BY created_at DESC LIMIT {$safeLimit}"
            );
        } catch (Throwable) {
            return [];
        }
    }

    public function getCostVerification(string $domain, string $serviceKey): ?array
    {
        try {
            return $this->db->fetchOne(
                'SELECT * FROM pricing_cost_verifications WHERE service_domain = ? AND service_key = ? LIMIT 1',
                [$domain, $serviceKey]
            );
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Admin: Updates airtime customer discount & verified provider wholesale discount.
     * Prevents unapproved loss-making customer discount > provider discount unless an
     * active subsidy exception exists for airtime:*.
     */
    public function updateAirtimeConfig(
        float $customerDiscount,
        float $wholesaleDiscount,
        array $admin,
        string $evidenceNote = ''
    ): array {
        if ($customerDiscount < 0 || $customerDiscount > 50) {
            throw new \InvalidArgumentException('customer_discount_percent must be between 0 and 50.');
        }
        if ($wholesaleDiscount < 0 || $wholesaleDiscount > 50) {
            throw new \InvalidArgumentException('provider_wholesale_discount_percent must be between 0 and 50.');
        }
        $customerDiscount = round($customerDiscount, 2);
        $wholesaleDiscount = round($wholesaleDiscount, 2);

        if ($customerDiscount > $wholesaleDiscount) {
            $sampleLoss = round(100.0 * (($customerDiscount - $wholesaleDiscount) / 100.0), 2);
            $exc = $this->findActiveException('airtime', 'airtime:*', round(100.0 - $customerDiscount, 2), $sampleLoss, $customerDiscount);
            if ($exc === null) {
                throw new \DomainException(sprintf(
                    'Customer airtime discount (%.2f%%) exceeds verified provider wholesale discount (%.2f%%). Approve a documented promotional subsidy exception for airtime:* first.',
                    $customerDiscount,
                    $wholesaleDiscount
                ));
            }
        }

        $this->db->execute(
            "INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES ('set_airtime_discount_percent', 'airtime_discount_percent', ?, 'telecom', 'Customer Airtime VTU Discount %', NOW())
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()",
            [number_format($customerDiscount, 2, '.', '')]
        );
        $this->db->execute(
            "INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES ('set_airtime_wholesale_discount', 'airtime_wholesale_discount_percent', ?, 'telecom', 'Verified Provider Airtime Wholesale Discount %', NOW())
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = NOW()",
            [number_format($wholesaleDiscount, 2, '.', '')]
        );

        $this->upsertCostVerification(
            'airtime',
            'airtime:*',
            null,
            round(100.0 - $wholesaleDiscount, 2),
            null,
            round(100.0 - $customerDiscount, 2),
            trim($evidenceNote) !== '' ? $evidenceNote : sprintf('Verified airtime provider discount %.2f%% / customer discount %.2f%%', $wholesaleDiscount, $customerDiscount),
            $admin
        );

        return $this->readAirtimeConfig();
    }

    /**
     * Admin: Records explicit cost verification and optional admin-approved cost/price update.
     * NEVER modifies historical transactions.
     */
    public function verifyOrUpdateServicePricing(array $payload, array $admin): array
    {
        $domain = trim((string)($payload['service_domain'] ?? ''));
        $serviceKey = trim((string)($payload['service_key'] ?? ''));
        $evidenceNote = trim((string)($payload['evidence_note'] ?? 'Verified by administrator'));
        if ($domain === '' || $serviceKey === '') {
            throw new \InvalidArgumentException('service_domain and service_key are required.');
        }

        $hasSelling = isset($payload['selling_price']) && $payload['selling_price'] !== '' && $payload['selling_price'] !== null;
        $hasProviderCost = isset($payload['provider_cost']) && $payload['provider_cost'] !== '' && $payload['provider_cost'] !== null;
        $hasInternalCost = isset($payload['internal_fulfilment_cost']) && $payload['internal_fulfilment_cost'] !== '' && $payload['internal_fulfilment_cost'] !== null;

        $sellingPrice = $hasSelling ? round((float)$payload['selling_price'], 2) : null;
        $providerCost = $hasProviderCost ? round((float)$payload['provider_cost'], 2) : null;
        $internalCost = $hasInternalCost ? round((float)$payload['internal_fulfilment_cost'], 2) : null;

        if ($domain === 'telecom_plan') {
            $row = $this->db->fetchOne('SELECT * FROM telecom_plans WHERE id = ? LIMIT 1', [$serviceKey]);
            if (!$row) {
                throw new \RuntimeException('Telecom plan not found.');
            }
            $newSell = $sellingPrice ?? (float)$row['price'];
            $newWc = $providerCost ?? (float)$row['wholesale_cost'];
            if ($newSell < $newWc) {
                $loss = round($newWc - $newSell, 2);
                if (!$this->findActiveException('telecom_plan', $serviceKey, $newSell, $loss)) {
                    throw new \DomainException(sprintf(
                        'Cannot save selling price ₦%.2f below verified wholesale cost ₦%.2f without an active subsidy exception.',
                        $newSell,
                        $newWc
                    ));
                }
            }
            if ($hasSelling || $hasProviderCost) {
                $this->db->execute(
                    'UPDATE telecom_plans SET price = ?, wholesale_cost = ?, updated_at = NOW() WHERE id = ?',
                    [$newSell, $newWc, $serviceKey]
                );
            }
            $this->upsertCostVerification($domain, $serviceKey, (string)($row['provider_id'] ?? ''), $newWc, null, $newSell, $evidenceNote, $admin);
            return ['service_domain' => $domain, 'service_key' => $serviceKey, 'selling_price' => $newSell, 'provider_cost' => $newWc];
        }

        if ($domain === 'service_catalogue') {
            $row = $this->db->fetchOne('SELECT * FROM service_catalogue WHERE service_key = ? LIMIT 1', [$serviceKey]);
            if (!$row) {
                throw new \RuntimeException('Service catalogue entry not found.');
            }
            $newSell = $sellingPrice ?? (float)$row['selling_price'];
            $newWc = $providerCost ?? (float)$row['wholesale_cost'];
            $newIc = $internalCost ?? (float)$row['internal_fulfilment_cost'];
            $mode = strtolower((string)($row['fulfilment_mode'] ?? 'provider_instant'));
            $isManual = in_array($mode, ['internal_manual', 'hambak_manual', 'manual'], true)
                || strtolower((string)($row['provider_id'] ?? '')) === 'hambak_manual';

            $activeCost = $isManual ? $newIc : $newWc;
            if ($activeCost > 0 && $newSell < $activeCost) {
                $loss = round($activeCost - $newSell, 2);
                if (!$this->findActiveException('service_catalogue', $serviceKey, $newSell, $loss)) {
                    throw new \DomainException(sprintf(
                        'Cannot save selling price ₦%.2f below active %s cost ₦%.2f without an active subsidy exception.',
                        $newSell,
                        $isManual ? 'internal fulfilment' : 'provider wholesale',
                        $activeCost
                    ));
                }
            }
            if ($hasSelling || $hasProviderCost || $hasInternalCost) {
                $this->db->execute(
                    'UPDATE service_catalogue SET selling_price = ?, wholesale_cost = ?, internal_fulfilment_cost = ?, updated_at = NOW() WHERE service_key = ?',
                    [$newSell, $newWc, $newIc, $serviceKey]
                );
            }
            $this->upsertCostVerification($domain, $serviceKey, (string)($row['provider_id'] ?? ''), $newWc, $newIc, $newSell, $evidenceNote, $admin);
            return [
                'service_domain' => $domain,
                'service_key' => $serviceKey,
                'selling_price' => $newSell,
                'provider_cost' => $newWc,
                'internal_fulfilment_cost' => $newIc,
            ];
        }

        // Generic record-only verification for cable/exam/airtime_pin/electricity
        $this->upsertCostVerification($domain, $serviceKey, null, $providerCost, $internalCost, $sellingPrice, $evidenceNote, $admin);
        return ['service_domain' => $domain, 'service_key' => $serviceKey, 'verified' => true];
    }

    public function upsertCostVerification(
        string $domain,
        string $serviceKey,
        ?string $providerId,
        ?float $providerCost,
        ?float $internalCost,
        ?float $sellingPrice,
        string $evidenceNote,
        array $admin
    ): void {
        $adminId = (string)($admin['id'] ?? $admin['user_id'] ?? 'admin');
        $adminName = trim((string)($admin['full_name'] ?? $admin['name'] ?? $admin['email'] ?? $adminId));
        $this->db->execute(
            "INSERT INTO pricing_cost_verifications
                (id, service_domain, service_key, provider_id, verified_provider_cost,
                 verified_internal_cost, verified_selling_price, evidence_note,
                 verified_by, verified_by_name, verified_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
             ON DUPLICATE KEY UPDATE
                provider_id = COALESCE(VALUES(provider_id), provider_id),
                verified_provider_cost = VALUES(verified_provider_cost),
                verified_internal_cost = VALUES(verified_internal_cost),
                verified_selling_price = VALUES(verified_selling_price),
                evidence_note = VALUES(evidence_note),
                verified_by = VALUES(verified_by),
                verified_by_name = VALUES(verified_by_name),
                verified_at = NOW()",
            [
                self::uuid(),
                $domain,
                $serviceKey,
                $providerId,
                $providerCost,
                $internalCost,
                $sellingPrice,
                substr($evidenceNote, 0, 500),
                $adminId,
                substr($adminName, 0, 160),
            ]
        );
    }

    /**
     * Returns an associative map of `telecom_plan.id => true` for active plans that
     * are currently negative-margin AND do not have an active approved subsidy exception.
     * Used by customer-facing catalog endpoints to filter/flag blocked plans safely.
     */
    public function getBlockedTelecomPlanIds(): array
    {
        $blocked = [];
        try {
            $negRows = $this->db->fetchAll(
                "SELECT id, price, wholesale_cost FROM telecom_plans
                 WHERE is_active = 1 AND wholesale_cost > 0 AND price < wholesale_cost"
            );
            foreach ($negRows as $r) {
                $id = (string)$r['id'];
                $sell = round((float)$r['price'], 2);
                $wc = round((float)$r['wholesale_cost'], 2);
                $loss = round($wc - $sell, 2);
                if ($this->findActiveException('telecom_plan', $id, $sell, $loss) === null) {
                    $blocked[$id] = true;
                }
            }
        } catch (Throwable) {
            return [];
        }
        return $blocked;
    }

    /**
     * Full admin pricing governance overview across ALL active service domains.
     * Strictly admin-only (RBAC enforced at controller level).
     */
    public function getPricingGovernanceOverview(): array
    {
        $airtime = $this->readAirtimeConfig();
        $exceptions = $this->listExceptions();
        $usageLogs = $this->listExceptionUsageLogs(100);

        $verifMap = [];
        try {
            foreach ($this->db->fetchAll('SELECT * FROM pricing_cost_verifications') as $v) {
                $verifMap[$v['service_domain'] . '::' . $v['service_key']] = $v;
            }
        } catch (Throwable) {
        }

        $items = [];
        $summary = [
            'total_active_services' => 0,
            'profitable' => 0,
            'break_even' => 0,
            'loss_blocked' => 0,
            'subsidy_approved' => 0,
            'unverified_cost' => 0,
            'external_mode_loss_risk_count' => 0,
            'active_exceptions' => 0,
        ];

        foreach ($exceptions as $ex) {
            if (($ex['status'] ?? '') === 'active') {
                $summary['active_exceptions']++;
            }
        }

        // 1. Airtime VTU (per ₦100 reference)
        $airtimeStatus = $airtime['pricing_status'];
        $summary['total_active_services']++;
        if (isset($summary[$airtimeStatus])) {
            $summary[$airtimeStatus]++;
        }
        $items[] = [
            'service_domain' => 'airtime',
            'service_key' => 'airtime:*',
            'service_name' => sprintf('Airtime VTU (per ₦100 face value — %.2f%% cust disc / %.2f%% prov disc)', $airtime['customer_discount_percent'], $airtime['provider_wholesale_discount_percent']),
            'category' => 'Airtime VTU',
            'provider_id' => $airtime['active_provider'],
            'fulfilment_mode' => 'external',
            'selling_price' => $airtime['sample_100_charge'],
            'provider_cost' => $airtime['sample_100_cost'],
            'internal_fulfilment_cost' => null,
            'expected_margin' => $airtime['sample_100_margin'],
            'pricing_status' => $airtimeStatus,
            'external_mode_loss_risk' => false,
            'admin_price_locked' => false,
            'last_cost_verified_at' => $airtime['last_cost_verified_at'],
            'updated_at' => $airtime['customer_discount_updated_at'],
            'approval_status' => $airtime['active_exception'] ? 'subsidy_approved' : ($airtimeStatus === 'loss_blocked' ? 'blocked_unapproved' : 'standard'),
            'active_exception' => $airtime['active_exception'],
            'cost_basis' => 'provider_cost',
        ];

        // 2. Service Catalogue (NIN/BVN/Modification/Enrolment/Additional)
        try {
            $tiersByKey = [];
            try {
                foreach ($this->db->fetchAll('SELECT * FROM service_manual_cost_tiers ORDER BY service_key, is_default DESC, internal_cost ASC') as $t) {
                    $tiersByKey[(string)$t['service_key']][] = $t;
                }
            } catch (Throwable) {
            }

            $catRows = $this->db->fetchAll(
                "SELECT id, service_key, name, category_code, provider_id, fulfilment_mode,
                        wholesale_cost, internal_fulfilment_cost, selling_price, is_active, updated_at
                 FROM service_catalogue
                 WHERE is_active = 1
                 ORDER BY category_code, name"
            );
            foreach ($catRows as $r) {
                $key = (string)$r['service_key'];
                $eval = $this->evaluate([
                    'service_domain' => 'service_catalogue',
                    'service_key' => $key,
                    'service_name' => (string)$r['name'],
                    'provider_id' => (string)($r['provider_id'] ?? ''),
                    'fulfilment_mode' => (string)($r['fulfilment_mode'] ?? 'provider_instant'),
                    'is_active' => (bool)$r['is_active'],
                    'customer_price' => (float)$r['selling_price'],
                    'provider_cost' => (float)$r['wholesale_cost'],
                    'internal_fulfilment_cost' => (float)$r['internal_fulfilment_cost'],
                ]);
                $v = $verifMap['service_catalogue::' . $key] ?? null;
                $st = $eval['pricing_status'];
                $summary['total_active_services']++;
                if (isset($summary[$st])) {
                    $summary[$st]++;
                }
                if ($eval['external_mode_loss_risk']) {
                    $summary['external_mode_loss_risk_count']++;
                }
                $items[] = [
                    'service_domain' => 'service_catalogue',
                    'service_key' => $key,
                    'service_name' => (string)$r['name'],
                    'category' => strtoupper((string)($r['category_code'] ?? 'IDENTITY')),
                    'provider_id' => (string)($r['provider_id'] ?? ''),
                    'fulfilment_mode' => $eval['fulfilment_mode'],
                    'selling_price' => $eval['customer_price'],
                    'provider_cost' => $eval['provider_cost'],
                    'internal_fulfilment_cost' => $eval['internal_fulfilment_cost'],
                    'expected_margin' => $eval['expected_margin'],
                    'external_mode_margin' => $eval['external_mode_margin'],
                    'external_mode_loss_risk' => $eval['external_mode_loss_risk'],
                    'pricing_status' => $st,
                    'admin_price_locked' => false,
                    'last_cost_verified_at' => $v['verified_at'] ?? null,
                    'updated_at' => $r['updated_at'] ?? null,
                    'approval_status' => $eval['exception'] ? 'subsidy_approved' : ($st === 'loss_blocked' ? 'blocked_unapproved' : ($st === 'unverified_cost' ? 'pending_verification' : 'standard')),
                    'active_exception' => $eval['exception'],
                    'cost_basis' => $eval['cost_basis'],
                    'tiers' => $tiersByKey[$key] ?? [],
                ];
            }
        } catch (Throwable) {
        }

        // 3. Active Telecom Data Plans
        try {
            $planRows = $this->db->fetchAll(
                "SELECT id, provider_plan_id, network, name, size, plan_type, wholesale_cost, price,
                        pricing_mode, markup_percent, admin_price_locked, is_active, provider_id, updated_at
                 FROM telecom_plans
                 WHERE is_active = 1
                 ORDER BY (price - wholesale_cost) ASC, network, name"
            );
            foreach ($planRows as $r) {
                $id = (string)$r['id'];
                $eval = $this->evaluate([
                    'service_domain' => 'telecom_plan',
                    'service_key' => $id,
                    'service_name' => trim((string)$r['network'] . ' ' . (string)$r['name']),
                    'provider_id' => (string)($r['provider_id'] ?? $airtime['active_provider']),
                    'fulfilment_mode' => 'external',
                    'is_active' => (bool)$r['is_active'],
                    'customer_price' => (float)$r['price'],
                    'provider_cost' => (float)$r['wholesale_cost'],
                ]);
                $v = $verifMap['telecom_plan::' . $id] ?? null;
                $st = $eval['pricing_status'];
                $summary['total_active_services']++;
                if (isset($summary[$st])) {
                    $summary[$st]++;
                }
                $items[] = [
                    'service_domain' => 'telecom_plan',
                    'service_key' => $id,
                    'provider_plan_id' => (string)($r['provider_plan_id'] ?? ''),
                    'service_name' => (string)$r['name'],
                    'category' => 'DATA (' . strtoupper((string)$r['network']) . ')',
                    'provider_id' => (string)($r['provider_id'] ?? $airtime['active_provider']),
                    'fulfilment_mode' => 'external',
                    'selling_price' => $eval['customer_price'],
                    'provider_cost' => $eval['provider_cost'],
                    'internal_fulfilment_cost' => null,
                    'expected_margin' => $eval['expected_margin'],
                    'external_mode_loss_risk' => false,
                    'pricing_status' => $st,
                    'admin_price_locked' => !empty($r['admin_price_locked']),
                    'pricing_mode' => (string)($r['pricing_mode'] ?? ''),
                    'markup_percent' => isset($r['markup_percent']) ? (float)$r['markup_percent'] : null,
                    'last_cost_verified_at' => $v['verified_at'] ?? ($r['updated_at'] ?? null),
                    'updated_at' => $r['updated_at'] ?? null,
                    'approval_status' => $eval['exception'] ? 'subsidy_approved' : ($st === 'loss_blocked' ? 'blocked_unapproved' : 'standard'),
                    'active_exception' => $eval['exception'],
                    'cost_basis' => 'provider_cost',
                ];
            }
        } catch (Throwable) {
        }

        // 4. Other Telecom Sub-Catalogs (summary + any zero/neg/all rows for governance)
        $subTables = [
            ['table' => 'airtime_pin_denominations', 'domain' => 'airtime_pin', 'label' => 'AIRTIME PIN', 'name_col' => "CONCAT(network, ' ₦', denomination, ' PIN')", 'sell_col' => 'price', 'cost_col' => 'wholesale_cost'],
            ['table' => 'cable_packages', 'domain' => 'cable', 'label' => 'CABLE TV', 'name_col' => "CONCAT(UPPER(provider), ' - ', name)", 'sell_col' => 'price', 'cost_col' => 'wholesale_cost'],
            ['table' => 'exam_packages', 'domain' => 'exam', 'label' => 'EXAM PIN', 'name_col' => 'exam_name', 'sell_col' => 'price', 'cost_col' => 'wholesale_cost'],
        ];
        $subCatalogSummary = [];
        foreach ($subTables as $cfg) {
            try {
                $rows = $this->db->fetchAll(
                    "SELECT id, {$cfg['name_col']} AS display_name, {$cfg['sell_col']} AS sell_p, {$cfg['cost_col']} AS cost_p, updated_at
                     FROM {$cfg['table']} WHERE is_active = 1 ORDER BY ({$cfg['sell_col']} - {$cfg['cost_col']}) ASC"
                );
                $negCount = 0;
                foreach ($rows as $r) {
                    $sell = round((float)$r['sell_p'], 2);
                    $cost = round((float)$r['cost_p'], 2);
                    $summary['total_active_services']++;
                    if ($cost <= 0) {
                        $summary['unverified_cost']++;
                    } elseif ($sell < $cost) {
                        $negCount++;
                        $eval = $this->evaluate([
                            'service_domain' => $cfg['domain'],
                            'service_key' => (string)$r['id'],
                            'service_name' => (string)$r['display_name'],
                            'customer_price' => $sell,
                            'provider_cost' => $cost,
                        ]);
                        $st = $eval['pricing_status'];
                        if (isset($summary[$st])) {
                            $summary[$st]++;
                        }
                        $items[] = [
                            'service_domain' => $cfg['domain'],
                            'service_key' => (string)$r['id'],
                            'service_name' => (string)$r['display_name'],
                            'category' => $cfg['label'],
                            'provider_id' => $airtime['active_provider'],
                            'fulfilment_mode' => 'external',
                            'selling_price' => $sell,
                            'provider_cost' => $cost,
                            'internal_fulfilment_cost' => null,
                            'expected_margin' => round($sell - $cost, 2),
                            'external_mode_loss_risk' => false,
                            'pricing_status' => $st,
                            'admin_price_locked' => false,
                            'last_cost_verified_at' => $r['updated_at'] ?? null,
                            'updated_at' => $r['updated_at'] ?? null,
                            'approval_status' => $eval['exception'] ? 'subsidy_approved' : 'blocked_unapproved',
                            'active_exception' => $eval['exception'],
                            'cost_basis' => 'provider_cost',
                        ];
                    } elseif ($sell === $cost) {
                        $summary['break_even']++;
                    } else {
                        $summary['profitable']++;
                    }
                }
                $subCatalogSummary[$cfg['domain']] = [
                    'active_count' => count($rows),
                    'negative_margin_count' => $negCount,
                ];
            } catch (Throwable) {
                $subCatalogSummary[$cfg['domain']] = ['active_count' => 0, 'negative_margin_count' => 0];
            }
        }

        // Electricity discos summary
        try {
            $discos = $this->db->fetchAll(
                "SELECT id, name, code, api_discount, convenience_fee, discount_percent, provider_id FROM electricity_discos WHERE is_active = 1"
            );
            $negDiscos = 0;
            foreach ($discos as $d) {
                $summary['total_active_services']++;
                $custDisc = (float)($d['discount_percent'] ?? 0);
                $apiDisc = (float)($d['api_discount'] ?? 0);
                $fee = (float)($d['convenience_fee'] ?? 0);
                if ($custDisc > $apiDisc && $fee <= 0) {
                    $negDiscos++;
                    $summary['loss_blocked']++;
                } else {
                    $summary['profitable']++;
                }
            }
            $subCatalogSummary['electricity'] = [
                'active_count' => count($discos),
                'negative_margin_count' => $negDiscos,
            ];
        } catch (Throwable) {
            $subCatalogSummary['electricity'] = ['active_count' => 0, 'negative_margin_count' => 0];
        }

        return [
            'generated_at' => date('c'),
            'summary' => $summary,
            'airtime' => $airtime,
            'sub_catalogs' => $subCatalogSummary,
            'items' => $items,
            'exceptions' => $exceptions,
            'usage_logs' => $usageLogs,
        ];
    }
}
