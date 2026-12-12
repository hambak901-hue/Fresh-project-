<?php
/**
 * @file ProviderCostExtractor.php
 * Extracts documented upstream provider costs and separates:
 *   1. Customer selling price
 *   2. External provider wholesale cost
 *   3. Internal HAMBAK fulfilment cost
 *   4. HAMBAK margin
 * Never alters provider HTTP payloads, endpoints, credentials, or mappings.
 */

declare(strict_types=1);

namespace HambakTech\Services;

class ProviderCostExtractor
{
    public static function extract(
        string $providerId,
        array $providerResult,
        float $configuredWholesaleCost = 0.0,
        float $customerSellingPrice = 0.0,
        array $context = []
    ): array {
        $pid = strtolower(trim($providerId));
        $fulfilmentMode = strtolower(trim((string)($context['fulfilment_mode'] ?? '')));
        $configuredWholesaleCost = round(max(0.0, $configuredWholesaleCost), 2);
        $customerSellingPrice = round(max(0.0, $customerSellingPrice), 2);

        if ($fulfilmentMode === 'internal_manual' || $pid === 'hambak_manual') {
            $manualCost = round(max(0.0, (float)($context['internal_fulfilment_cost'] ?? 0.0)), 2);
            return [
                'face_value' => isset($context['face_value']) && is_numeric($context['face_value']) ? round((float)$context['face_value'], 2) : null,
                'customer_selling_price' => $customerSellingPrice,
                'configured_wholesale_cost' => 0.0,
                'estimated_wholesale_cost' => 0.0,
                'external_provider_cost' => 0.0,
                'internal_fulfilment_cost' => $manualCost,
                'provider_debit' => null,
                'commission' => null,
                'discount' => null,
                'convenience_fee' => null,
                'tax' => null,
                'net_provider_cost' => $manualCost,
                'hambak_margin' => round($customerSellingPrice - $manualCost, 2),
                'actual_cost_available' => true,
                'cost_source' => 'internal_manual',
                'cost_classification' => 'internal_manual_cost',
            ];
        }

        $raw = is_array($providerResult['raw'] ?? null)
            ? $providerResult['raw']
            : (is_array($providerResult['data'] ?? null) ? $providerResult['data'] : $providerResult);
        $txNode = is_array($raw['content']['transactions'] ?? null)
            ? $raw['content']['transactions']
            : (is_array($providerResult['content']['transactions'] ?? null) ? $providerResult['content']['transactions'] : []);

        $faceValue = self::pickNumeric($context['face_value'] ?? null, $providerResult['face_value'] ?? null, $txNode['amount'] ?? null, $raw['amount'] ?? null);
        $commission = self::pickNumeric($txNode['commission'] ?? null, $providerResult['commission'] ?? null, $raw['commission'] ?? null);
        $discount = self::pickNumeric($txNode['discount'] ?? null, $providerResult['discount'] ?? null, $raw['discount'] ?? null, $raw['api_discount'] ?? null);
        $convenienceFee = self::pickNumeric($txNode['convinience_fee'] ?? null, $txNode['convenience_fee'] ?? null, $providerResult['convenience_fee'] ?? null, $raw['convenience_fee'] ?? null);
        $tax = self::pickNumeric($txNode['tax'] ?? null, $providerResult['tax'] ?? null, $raw['tax'] ?? null);

        // Wallet delta extraction (old_wallet - new_wallet / old_balance - new_balance / balance_before - balance_after)
        $providerDebit = self::extractWalletDelta($providerResult, $raw);

        $netCost = null;
        $actualAvailable = false;
        $costSource = $configuredWholesaleCost > 0 ? 'catalogue_wholesale_estimated' : 'unavailable';

        if ($providerDebit !== null && $providerDebit > 0) {
            $netCost = $providerDebit;
            $actualAvailable = true;
            $costSource = 'provider_actual_debit';
        } elseif ($pid === 'vtpass') {
            $vtTotal = self::pickNumeric($txNode['total_amount'] ?? null, $raw['total_amount'] ?? null, $providerResult['total_amount'] ?? null, $txNode['amount'] ?? null, $providerResult['amount'] ?? null);
            if ($vtTotal !== null && $vtTotal > 0 && $commission !== null && $commission >= 0) {
                $netCost = round(max(0.0, $vtTotal - $commission), 2);
                $actualAvailable = true;
                $costSource = 'provider_actual_net_commission';
            }
        } else {
            // Check explicit documented cost/amount_charged fields (never treat missing/0 as 0.0)
            $explicitActual = !empty($providerResult['actual_cost_available'])
                ? self::pickNumeric($providerResult['provider_cost'] ?? null)
                : null;
            if ($explicitActual === null) {
                $explicitActual = self::pickNumeric(
                    $providerResult['cost_price'] ?? null,
                    $raw['amount_charged'] ?? null,
                    $raw['charged_amount'] ?? null,
                    $raw['cost_price'] ?? null,
                    $raw['cost'] ?? null,
                    $raw['price'] ?? null,
                    $providerResult['price'] ?? null
                );
            }
            // Only accept providerResult['provider_cost'] directly if adapter didn't stub 0 when absent
            if ($explicitActual === null && isset($providerResult['provider_cost']) && is_numeric($providerResult['provider_cost']) && (float)$providerResult['provider_cost'] > 0) {
                if (!array_key_exists('actual_cost_available', $providerResult) || !empty($providerResult['actual_cost_available'])) {
                    $explicitActual = round((float)$providerResult['provider_cost'], 2);
                }
            }

            if ($explicitActual !== null && $explicitActual > 0) {
                $netCost = $explicitActual;
                $actualAvailable = true;
                $costSource = 'provider_actual_reported';
            }
        }

        if ($netCost === null) {
            $netCost = $configuredWholesaleCost;
        }

        $costClassification = $actualAvailable
            ? 'actual_provider_cost'
            : ($configuredWholesaleCost > 0 ? 'estimated_catalogue_wholesale' : 'unavailable');

        return [
            'face_value' => $faceValue,
            'customer_selling_price' => $customerSellingPrice,
            'configured_wholesale_cost' => $configuredWholesaleCost,
            'estimated_wholesale_cost' => $actualAvailable ? $configuredWholesaleCost : $netCost,
            'external_provider_cost' => $netCost,
            'internal_fulfilment_cost' => 0.0,
            'provider_debit' => $providerDebit,
            'commission' => $commission,
            'discount' => $discount,
            'convenience_fee' => $convenienceFee,
            'tax' => $tax,
            'net_provider_cost' => $netCost,
            'hambak_margin' => round($customerSellingPrice - $netCost, 2),
            'actual_cost_available' => $actualAvailable,
            'cost_source' => $costSource,
            'cost_classification' => $costClassification,
        ];
    }

    /**
     * Separate 4 financial values on an existing order record for admin reporting / DTOs.
     */
    public static function buildOrderCostBreakdown(array $row, string $domain = 'identity'): array
    {
        $isManual = strtolower((string)($row['fulfilment_mode'] ?? '')) === 'internal_manual'
            || strtolower((string)($row['provider_id'] ?? ($row['provider'] ?? ''))) === 'hambak_manual';

        $sellingPrice = match ($domain) {
            'verification' => round((float)($row['cost'] ?? 0), 2),
            'telecom' => round((float)($row['amount'] ?? 0), 2),
            'printing' => round((float)($row['total_amount'] ?? ($row['amount_paid'] ?? 0)), 2),
            default => round((float)($row['customer_price'] ?? 0), 2),
        };

        $storedBreakdown = null;
        $rawCb = $row['cost_breakdown'] ?? null;
        if (is_array($rawCb)) {
            $storedBreakdown = $rawCb;
        } elseif (is_string($rawCb) && trim($rawCb) !== '') {
            $decodedCb = json_decode($rawCb, true);
            if (is_array($decodedCb)) {
                $storedBreakdown = $decodedCb;
            }
        }
        if ($storedBreakdown === null && isset($row['metadata'])) {
            $meta = is_array($row['metadata'])
                ? $row['metadata']
                : (is_string($row['metadata']) ? json_decode($row['metadata'], true) : null);
            if (is_array($meta['cost_breakdown'] ?? null)) {
                $storedBreakdown = $meta['cost_breakdown'];
            }
        }

        $status = StatusNormalizationService::normalizeStatus(
            $domain,
            (string)($row['status'] ?? 'pending'),
            $row['provider_status'] ?? null,
            $isManual
        );

        if ($domain === 'printing') {
            $extCost = 0.0;
            $intCost = round(max(0.0, (float)($row['internal_production_cost'] ?? 0)), 2);
            $costClass = 'internal_manual_cost';
            $actualAvail = true;
            $costSource = 'printing_internal_production';
        } elseif ($domain === 'telecom') {
            $extCost = round(max(0.0, (float)($row['cost_price'] ?? 0)), 2);
            $intCost = 0.0;
            $actualAvail = (bool)($storedBreakdown['actual_cost_available'] ?? false);
            $costSource = (string)($storedBreakdown['cost_source'] ?? ($extCost > 0 ? 'catalogue_wholesale_estimated' : 'unavailable'));
            $costClass = (string)($storedBreakdown['cost_classification'] ?? ($actualAvail ? 'actual_provider_cost' : ($extCost > 0 ? 'estimated_catalogue_wholesale' : 'unavailable')));
        } elseif ($isManual) {
            $extCost = 0.0;
            $intCost = round(max(0.0, (float)($row['internal_fulfilment_cost'] ?? 0)), 2);
            $costClass = 'internal_manual_cost';
            $actualAvail = true;
            $costSource = 'internal_manual';
        } else {
            $extCost = round(max(0.0, (float)($row['provider_cost'] ?? 0)), 2);
            $intCost = 0.0;
            $actualAvail = (bool)($storedBreakdown['actual_cost_available'] ?? false);
            $costSource = (string)($storedBreakdown['cost_source'] ?? ($extCost > 0 ? 'provider_recorded_cost' : 'unavailable'));
            $costClass = (string)($storedBreakdown['cost_classification'] ?? ($actualAvail ? 'actual_provider_cost' : ($extCost > 0 ? 'estimated_catalogue_wholesale' : 'unavailable')));
        }

        if (in_array($status, [
            StatusNormalizationService::STATUS_REFUNDED,
            StatusNormalizationService::STATUS_CANCELLED,
            StatusNormalizationService::STATUS_FAILED,
            StatusNormalizationService::STATUS_REJECTED,
        ], true)) {
            return [
                'customer_selling_price' => $sellingPrice,
                'external_provider_cost' => 0.0,
                'internal_fulfilment_cost' => 0.0,
                'effective_cost' => 0.0,
                'hambak_margin' => 0.0,
                'actual_cost_available' => false,
                'cost_source' => 'failed_or_rejected_no_profit',
                'cost_classification' => 'failed_or_rejected_no_profit',
            ];
        }

        $effectiveCost = round($extCost + $intCost, 2);
        return [
            'customer_selling_price' => $sellingPrice,
            'external_provider_cost' => $extCost,
            'internal_fulfilment_cost' => $intCost,
            'effective_cost' => $effectiveCost,
            'hambak_margin' => round($sellingPrice - $effectiveCost, 2),
            'actual_cost_available' => $actualAvail,
            'cost_source' => $costSource,
            'cost_classification' => $costClass,
        ];
    }

    private static function extractWalletDelta(array ...$nodes): ?float
    {
        $pairs = [
            ['old_wallet', 'new_wallet'],
            ['old_balance', 'new_balance'],
            ['balance_before', 'balance_after'],
            ['prev_balance', 'curr_balance'],
        ];
        foreach ($nodes as $node) {
            if (!is_array($node)) {
                continue;
            }
            $candidates = [$node];
            if (is_array($node['data'] ?? null)) {
                $candidates[] = $node['data'];
            }
            if (is_array($node['raw'] ?? null)) {
                $candidates[] = $node['raw'];
            }
            foreach ($candidates as $cand) {
                foreach ($pairs as [$oldKey, $newKey]) {
                    if (isset($cand[$oldKey], $cand[$newKey]) && is_numeric($cand[$oldKey]) && is_numeric($cand[$newKey])) {
                        $delta = round((float)$cand[$oldKey] - (float)$cand[$newKey], 2);
                        if ($delta > 0) {
                            return $delta;
                        }
                    }
                }
            }
        }
        return null;
    }

    private static function pickNumeric(mixed ...$values): ?float
    {
        foreach ($values as $v) {
            if ($v !== null && $v !== '' && is_numeric($v)) {
                return round((float)$v, 2);
            }
        }
        return null;
    }
}
