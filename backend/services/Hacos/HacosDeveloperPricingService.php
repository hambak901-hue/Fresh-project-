<?php
/**
 * @file HacosDeveloperPricingService.php
 * HACOS Phase 5A — Separate Developer API Pricing System.
 *
 * Guarantees:
 * - Completely separated from retail customer pricing tables (read-only snapshot links).
 * - NEVER alters, deletes, or silently reactivates retail plans or the 7 loss-protected Ulamadata plans.
 * - Flags loss-making plans (`developer_total < wholesale_cost`) as `blocked_loss` / `loss_protected = 1`
 *   and prevents automatic activation without explicit CEO review.
 * - Public developer pricing responses NEVER expose wholesale costs or internal margins.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use Throwable;

class HacosDeveloperPricingService
{
    public const VALID_DOMAINS = ['telecom', 'data', 'airtime', 'cable', 'electricity', 'education', 'identity', 'printing', 'bills'];

    /**
     * Read-only sync of live catalogue items into separate `hacos_developer_api_pricing` rows.
     * Existing CEO-approved or customized developer prices are NEVER overwritten.
     * Loss-protected or negative-margin plans are inserted as `blocked_loss` for CEO review only.
     *
     * @return array<string, mixed>
     */
    public static function syncCatalogPricingReadOnly(Database $db): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $synced = 0;
        $flaggedLoss = 0;

        // 1. Base commercial service tariffs (airtime, data, cable, electricity, exam_pin, nin, bvn)
        $baseSeeds = [
            ['telecom', 'PUB-AIRTIME', 'Developer Airtime Vend Fee', 'public.telecom.airtime', 'hacos_commercial_services', 'csrv_pub_airtime', 8.00, 0.00, 0.00, 25.00, 2.00],
            ['telecom', 'PUB-DATA', 'Developer Data Bundle Vend Fee', 'public.telecom.data', 'hacos_commercial_services', 'csrv_pub_data', 16.00, 0.00, 0.00, 50.00, 2.00],
            ['cable', 'PUB-CABLE', 'Developer Cable TV Subscription Fee', 'public.bills.cable', 'hacos_commercial_services', 'csrv_pub_cable', 24.00, 0.00, 0.00, 75.00, 2.00],
            ['electricity', 'PUB-ELECTRICITY', 'Developer Electricity Bill Vend Fee', 'public.bills.electricity', 'hacos_commercial_services', 'csrv_pub_elec', 32.00, 0.00, 0.00, 100.00, 2.00],
            ['education', 'PUB-EXAM-PIN', 'Developer Education Exam PIN Fee', 'public.education.exam_pin', 'hacos_commercial_services', 'csrv_pub_exam', 80.00, 0.00, 0.00, 200.00, 2.00],
            ['identity', 'PUB-NIN-VERIFY', 'Developer NIN Verification (Masked)', 'public.identity.nin_verify', 'hacos_commercial_services', 'csrv_pub_nin', 96.00, 250.00, 250.00, 0.00, 2.00],
            ['identity', 'PUB-BVN-VERIFY', 'Developer BVN Verification (Masked)', 'public.identity.bvn_verify', 'hacos_commercial_services', 'csrv_pub_bvn', 80.00, 200.00, 200.00, 0.00, 2.00],
        ];
        foreach ($baseSeeds as $bs) {
            $id = 'hdap_' . substr(hash('sha256', $bs[0] . '|' . $bs[1]), 0, 16);
            $res = $db->execute(
                'INSERT IGNORE INTO `hacos_developer_api_pricing`
                 (`id`, `service_domain`, `service_key`, `service_name`, `endpoint_key`, `linked_retail_table`, `linked_retail_id`,
                  `wholesale_cost_ngn`, `retail_price_ngn`, `developer_unit_price_ngn`, `developer_fee_ngn`, `min_margin_pct`,
                  `loss_protected`, `ceo_approved`, `status`, `notes`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, "pending_ceo_review", "Seeded read-only; awaits CEO approval before live developer billing.")',
                [$id, $bs[0], $bs[1], $bs[2], $bs[3], $bs[4], $bs[5], $bs[6], $bs[7], $bs[8], $bs[9], $bs[10]]
            );
            if ($res > 0) {
                $synced++;
            }
        }

        // 2. Read-only snapshot from live `telecom_plans` (with `data_plans` fallback; detects & preserves loss-protected Ulamadata plans!)
        try {
            $dataTable = 'telecom_plans';
            $cols = self::tableColumns($db, 'telecom_plans');
            if (empty($cols)) {
                $dataTable = 'data_plans';
                $cols = self::tableColumns($db, 'data_plans');
            }
            if (!empty($cols)) {
                $hasApiPrice = in_array('api_price', $cols, true);
                $hasWholesale = in_array('wholesale_cost', $cols, true);
                $hasCostPrice = in_array('cost_price', $cols, true);
                $hasRetail = in_array('selling_price', $cols, true);
                $hasPrice = in_array('price', $cols, true);
                $hasCode = in_array('plan_code', $cols, true);
                $hasNetwork = in_array('network', $cols, true);
                $hasActive = in_array('is_active', $cols, true);
                $hasProvider = in_array('provider_id', $cols, true);
                $hasName = in_array('name', $cols, true);

                $costExpr = $hasWholesale ? 'COALESCE(wholesale_cost, 0)' : ($hasCostPrice ? 'COALESCE(cost_price, 0)' : ($hasApiPrice ? 'COALESCE(api_price, 0)' : '0'));
                $retailExpr = $hasRetail ? 'COALESCE(selling_price, 0)' : ($hasPrice ? 'COALESCE(price, 0)' : '0');
                $codeExpr = $hasCode ? 'COALESCE(NULLIF(plan_code, ""), id)' : 'id';
                $netExpr = $hasNetwork ? 'COALESCE(network, "UNKNOWN")' : '"UNKNOWN"';
                $nameExpr = $hasName ? 'COALESCE(name, id)' : 'id';
                $activeExpr = $hasActive ? 'COALESCE(is_active, 1)' : '1';
                $provExpr = $hasProvider ? 'COALESCE(provider_id, "")' : '""';

                $rows = $db->fetchAll(
                    "SELECT id, {$codeExpr} AS plan_code, {$netExpr} AS network, {$nameExpr} AS name,
                            {$costExpr} AS wholesale_cost, {$retailExpr} AS retail_price,
                            {$activeExpr} AS is_active, {$provExpr} AS provider_id
                     FROM `{$dataTable}`
                     ORDER BY network ASC, retail_price ASC
                     LIMIT 500"
                );
                foreach ($rows as $r) {
                    $code = strtoupper(trim((string)($r['plan_code'] ?? $r['id'])));
                    $wholesale = round((float)($r['wholesale_cost'] ?? 0), 2);
                    $retail = round((float)($r['retail_price'] ?? 0), 2);
                    $isActive = (int)($r['is_active'] ?? 1) === 1;
                    $isLoss = ($wholesale > 0 && $retail < $wholesale);
                    $status = $isLoss ? 'blocked_loss' : ($isActive ? 'pending_ceo_review' : 'paused');
                    $lossReason = $isLoss
                        ? sprintf('Loss-protected plan preserved untouched (wholesale ₦%.2f vs retail ₦%.2f). CEO pricing review required before developer enablement.', $wholesale, $retail)
                        : null;
                    if ($isLoss) {
                        $flaggedLoss++;
                    }
                    $devPrice = $isLoss ? round($wholesale * 1.03, 2) : $retail;
                    $id = 'hdap_' . substr(hash('sha256', 'data|' . $code), 0, 16);
                    $inserted = $db->execute(
                        'INSERT IGNORE INTO `hacos_developer_api_pricing`
                         (`id`, `service_domain`, `service_key`, `service_name`, `endpoint_key`, `linked_retail_table`, `linked_retail_id`,
                          `wholesale_cost_ngn`, `retail_price_ngn`, `developer_unit_price_ngn`, `developer_fee_ngn`, `min_margin_pct`,
                          `loss_protected`, `loss_reason`, `ceo_approved`, `status`, `notes`)
                         VALUES (?, "data", ?, ?, "public.telecom.data", ?, ?, ?, ?, ?, 0.00, 2.00, ?, ?, 0, ?, ?)',
                        [
                            $id,
                            $code,
                            trim((string)($r['network'] ?? '')) . ' — ' . trim((string)($r['name'] ?? $code)),
                            $dataTable,
                            (string)$r['id'],
                            $wholesale,
                            $retail,
                            $devPrice,
                            $isLoss ? 1 : 0,
                            $lossReason,
                            $status,
                            $isLoss ? "Preserved read-only from retail {$dataTable}; loss-protected safeguard active." : "Synced read-only from retail {$dataTable}; awaits CEO approval.",
                        ]
                    );
                    if ($inserted > 0) {
                        $synced++;
                    }
                }
            }
        } catch (Throwable) {
        }

        // 3. Read-only snapshot from live `cable_packages`
        try {
            $cols = self::tableColumns($db, 'cable_packages');
            if (!empty($cols)) {
                $codeExpr = in_array('code', $cols, true) ? 'COALESCE(NULLIF(code, ""), id)' : 'id';
                $provExpr = in_array('provider', $cols, true) ? 'COALESCE(provider, "CABLE")' : '"CABLE"';
                $priceExpr = in_array('price', $cols, true) ? 'COALESCE(price, 0)' : '0';
                $discExpr = in_array('api_discount', $cols, true) ? 'COALESCE(api_discount, 0)' : '0';
                $rows = $db->fetchAll(
                    "SELECT id, {$codeExpr} AS pkg_code, {$provExpr} AS provider, name, {$priceExpr} AS price, {$discExpr} AS api_discount
                     FROM cable_packages WHERE is_active = 1 ORDER BY provider ASC, price ASC LIMIT 200"
                );
                foreach ($rows as $r) {
                    $code = strtoupper(trim((string)($r['pkg_code'] ?? $r['id'])));
                    $retail = round((float)($r['price'] ?? 0), 2);
                    $disc = max(0.0, min(50.0, (float)($r['api_discount'] ?? 0)));
                    $wholesale = $disc > 0 ? round($retail * (1 - ($disc / 100)), 2) : $retail;
                    $id = 'hdap_' . substr(hash('sha256', 'cable|' . $code), 0, 16);
                    $inserted = $db->execute(
                        'INSERT IGNORE INTO `hacos_developer_api_pricing`
                         (`id`, `service_domain`, `service_key`, `service_name`, `endpoint_key`, `linked_retail_table`, `linked_retail_id`,
                          `wholesale_cost_ngn`, `retail_price_ngn`, `developer_unit_price_ngn`, `developer_fee_ngn`, `min_margin_pct`,
                          `loss_protected`, `ceo_approved`, `status`, `notes`)
                         VALUES (?, "cable", ?, ?, "public.bills.cable", "cable_packages", ?, ?, ?, ?, 0.00, 1.00, 0, 0, "pending_ceo_review", "Synced read-only from live cable_packages.")',
                        [
                            $id,
                            $code,
                            strtoupper(trim((string)($r['provider'] ?? 'CABLE'))) . ' — ' . trim((string)($r['name'] ?? $code)),
                            (string)$r['id'],
                            $wholesale,
                            $retail,
                            $retail,
                        ]
                    );
                    if ($inserted > 0) {
                        $synced++;
                    }
                }
            }
        } catch (Throwable) {
        }

        return ['synced_new_rows' => $synced, 'loss_protected_flagged' => $flaggedLoss];
    }

    /**
     * Admin view of separate developer API pricing including wholesale costs & loss-protected plans.
     *
     * @return array<string, mixed>
     */
    public static function listAdminPricing(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.commercial.view', $db, $request);
        self::syncCatalogPricingReadOnly($db);

        $domain = strtolower(trim((string)$request->query('domain', '')));
        $onlyLoss = $request->query('loss_protected', '') === '1';

        $sql = 'SELECT * FROM `hacos_developer_api_pricing` WHERE 1=1';
        $params = [];
        if ($domain !== '') {
            $sql .= ' AND `service_domain` = ?';
            $params[] = $domain;
        }
        if ($onlyLoss) {
            $sql .= ' AND `loss_protected` = 1';
        }
        $sql .= ' ORDER BY `loss_protected` DESC, `service_domain` ASC, `service_key` ASC LIMIT 300';

        $rows = $db->fetchAll($sql, $params);
        $items = [];
        $lossCount = 0;
        $approvedCount = 0;
        $pendingCount = 0;

        foreach ($rows as $r) {
            $ws = (float)$r['wholesale_cost_ngn'];
            $devTotal = (float)$r['developer_unit_price_ngn'] + (float)$r['developer_fee_ngn'];
            $marginNgn = round($devTotal - $ws, 2);
            $marginPct = $ws > 0 ? round(($marginNgn / $ws) * 100, 2) : null;
            $r['wholesale_cost_ngn'] = $ws;
            $r['retail_price_ngn'] = (float)$r['retail_price_ngn'];
            $r['developer_unit_price_ngn'] = (float)$r['developer_unit_price_ngn'];
            $r['developer_fee_ngn'] = (float)$r['developer_fee_ngn'];
            $r['min_margin_pct'] = (float)$r['min_margin_pct'];
            $r['margin_ngn'] = $marginNgn;
            $r['margin_pct'] = $marginPct;
            $r['loss_protected'] = !empty($r['loss_protected']);
            $r['ceo_approved'] = !empty($r['ceo_approved']);
            if ($r['loss_protected']) {
                $lossCount++;
            }
            if ($r['status'] === 'approved' && $r['ceo_approved']) {
                $approvedCount++;
            } elseif (in_array($r['status'], ['pending_ceo_review', 'draft', 'blocked_loss'], true)) {
                $pendingCount++;
            }
            $items[] = $r;
        }

        // Also surface any pricing discrepancies (e.g., developer total < wholesale cost)
        $discrepancies = array_values(array_filter(
            $items,
            fn(array $i): bool => $i['wholesale_cost_ngn'] > 0 && ($i['developer_unit_price_ngn'] + $i['developer_fee_ngn']) < $i['wholesale_cost_ngn']
        ));

        return [
            'summary' => [
                'total' => count($items),
                'approved_count' => $approvedCount,
                'pending_review_count' => $pendingCount,
                'loss_protected_count' => $lossCount,
                'discrepancy_count' => count($discrepancies),
                'retail_tables_modified' => false,
            ],
            'items' => $items,
            'discrepancies' => $discrepancies,
        ];
    }

    /**
     * Public developer pricing view — CEO-approved, non-loss-making entries ONLY.
     * Zero wholesale cost or margin leakage.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listPublicApprovedPricing(Database $db, string $domain = ''): array
    {
        SchemaSync::syncHacosPhase5aApiOpsSchema($db);
        $sql = 'SELECT `service_domain`, `service_key`, `service_name`, `endpoint_key`,
                       `developer_unit_price_ngn`, `developer_fee_ngn`, `status`, `updated_at`
                FROM `hacos_developer_api_pricing`
                WHERE `ceo_approved` = 1 AND `status` = "approved" AND `loss_protected` = 0';
        $params = [];
        if ($domain !== '') {
            $sql .= ' AND `service_domain` = ?';
            $params[] = strtolower(trim($domain));
        }
        $sql .= ' ORDER BY `service_domain` ASC, `service_key` ASC LIMIT 250';
        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['developer_unit_price_ngn'] = (float)$r['developer_unit_price_ngn'];
            $r['developer_fee_ngn'] = (float)$r['developer_fee_ngn'];
            $r['total_developer_charge_ngn'] = round($r['developer_unit_price_ngn'] + $r['developer_fee_ngn'], 2);
            $r['currency'] = 'NGN';
        }
        unset($r);
        return $rows;
    }

    /**
     * Update or approve a separate developer API pricing rule.
     * Enforces CEO authority for approvals/price changes and blocks approving below wholesale cost.
     *
     * @return array<string, mixed>
     */
    public static function updateDeveloperPricing(Database $db, array $ctx, string $id, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'update_developer_api_pricing', true);

        $existing = $db->fetchOne('SELECT * FROM `hacos_developer_api_pricing` WHERE `id` = ? LIMIT 1', [$id]);
        if (!$existing) {
            Response::notFound('Developer pricing record not found.');
        }

        $devUnit = isset($payload['developer_unit_price_ngn'])
            ? max(0.0, round((float)$payload['developer_unit_price_ngn'], 2))
            : (float)$existing['developer_unit_price_ngn'];
        $devFee = isset($payload['developer_fee_ngn'])
            ? max(0.0, round((float)$payload['developer_fee_ngn'], 2))
            : (float)$existing['developer_fee_ngn'];
        $minMargin = isset($payload['min_margin_pct'])
            ? max(0.0, round((float)$payload['min_margin_pct'], 2))
            : (float)$existing['min_margin_pct'];
        $wholesale = (float)$existing['wholesale_cost_ngn'];
        $requestedStatus = strtolower(trim((string)($payload['status'] ?? $existing['status'])));
        $approve = !empty($payload['ceo_approved']) || $requestedStatus === 'approved';
        $notes = mb_substr(trim((string)($payload['notes'] ?? ($existing['notes'] ?? ''))), 0, 500);

        $totalDev = round($devUnit + $devFee, 2);
        $isBelowCost = $wholesale > 0 && $totalDev < $wholesale;
        if ($approve && $isBelowCost) {
            Response::error(
                sprintf('Blocked by loss-protection safeguard: developer total (₦%.2f) is below wholesale cost (₦%.2f). Raise developer price before approving.', $totalDev, $wholesale),
                422,
                null,
                'LOSS_PROTECTED_PRICE_BLOCKED'
            );
        }

        $finalStatus = $isBelowCost ? 'blocked_loss' : ($approve ? 'approved' : (in_array($requestedStatus, ['draft', 'pending_ceo_review', 'paused', 'blocked_loss'], true) ? $requestedStatus : 'pending_ceo_review'));
        $lossFlag = $isBelowCost ? 1 : (int)$existing['loss_protected'];
        if ($approve && !$isBelowCost) {
            $lossFlag = 0;
        }

        $db->execute(
            'UPDATE `hacos_developer_api_pricing`
             SET `developer_unit_price_ngn` = ?, `developer_fee_ngn` = ?, `min_margin_pct` = ?,
                 `loss_protected` = ?, `ceo_approved` = ?, `status` = ?, `notes` = ?,
                 `approved_by_user_id` = ?, `approved_at` = IF(? = 1, NOW(), approved_at)
             WHERE `id` = ?',
            [
                $devUnit, $devFee, $minMargin,
                $lossFlag, $approve ? 1 : 0, $finalStatus, $notes ?: null,
                $approve ? (string)$ctx['user_id'] : ($existing['approved_by_user_id'] ?? null),
                $approve ? 1 : 0,
                $id,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEVELOPER_PRICING_UPDATED',
            'developer_api_pricing',
            $id,
            [
                'service_key' => $existing['service_key'],
                'developer_unit_price_ngn' => $devUnit,
                'developer_fee_ngn' => $devFee,
                'ceo_approved' => $approve,
                'status' => $finalStatus,
            ],
            'success',
            $request
        );

        $updated = $db->fetchOne('SELECT * FROM `hacos_developer_api_pricing` WHERE `id` = ? LIMIT 1', [$id]);
        return $updated ?: [];
    }

    /**
     * @return array<int, string>
     */
    private static function tableColumns(Database $db, string $table): array
    {
        try {
            $rows = $db->fetchAll("SHOW COLUMNS FROM `{$table}`");
            return array_values(array_map(fn($r) => (string)$r['Field'], $rows));
        } catch (Throwable) {
            return [];
        }
    }
}
