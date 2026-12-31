<?php
/**
 * @file ProviderRevenueAllocationService.php
 * Immutable, idempotent per-order revenue splitting ledger across primary provider,
 * secondary slip provider, and HAMBAK platform margin.
 *
 * For Customer Express Personalization (₦500.00 retail — unchanged):
 *   - thegreendome (primary_provider): ₦295.00
 *   - 2sureverify  (slip_provider):    ₦85.00 (settled only when original PDF slip succeeds)
 *   - hambak       (platform_margin):  ₦120.00
 *
 * For Admin Ops Express Personalization (₦380.00 = ₦295.00 + ₦85.00):
 *   - thegreendome (primary_provider): ₦295.00 (thegreendome_wallet)
 *   - 2sureverify  (slip_provider):    ₦85.00 (admin_ops_2sv_slip)
 *   - hambak       (platform_margin):  ₦0.00
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Security;

class ProviderRevenueAllocationService
{
    public const ROLE_PRIMARY_PROVIDER = 'primary_provider';
    public const ROLE_SLIP_PROVIDER = 'slip_provider';
    public const ROLE_PLATFORM_MARGIN = 'platform_margin';

    public const EXPRESS_PRIMARY_COST = 295.00;
    public const EXPRESS_SLIP_COST = 85.00;

    private static bool $schemaEnsured = false;

    public static function ensureSchema(Database $db): void
    {
        if (self::$schemaEnsured) {
            return;
        }
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS `provider_revenue_allocations` (
                    `id` CHAR(36) NOT NULL,
                    `order_id` VARCHAR(64) NOT NULL,
                    `request_number` VARCHAR(64) NULL,
                    `user_id` VARCHAR(64) NOT NULL,
                    `service_key` VARCHAR(80) NOT NULL,
                    `execution_context` VARCHAR(24) NOT NULL DEFAULT \'CUSTOMER\',
                    `allocation_role` VARCHAR(32) NOT NULL,
                    `provider_id` VARCHAR(50) NOT NULL,
                    `provider_reference` VARCHAR(120) NULL,
                    `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
                    `currency` CHAR(3) NOT NULL DEFAULT \'NGN\',
                    `funding_source` VARCHAR(48) NOT NULL DEFAULT \'customer_wallet\',
                    `status` VARCHAR(24) NOT NULL DEFAULT \'allocated\',
                    `metadata_json` JSON NULL,
                    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (`id`),
                    UNIQUE KEY `uq_alloc_order_prov_role` (`order_id`, `provider_id`, `allocation_role`),
                    KEY `idx_alloc_provider` (`provider_id`),
                    KEY `idx_alloc_service_key` (`service_key`),
                    KEY `idx_alloc_status` (`status`),
                    KEY `idx_alloc_reqno` (`request_number`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            self::$schemaEnsured = true;
        } catch (Throwable $e) {
            Security::logPrivateError('RevenueAllocationSchema', $e->getMessage());
        }
    }

    /**
     * Records or updates one allocation line idempotently without downgrading a settled row.
     */
    public static function recordAllocation(
        Database $db,
        string $orderId,
        ?string $requestNumber,
        string $userId,
        string $serviceKey,
        string $executionContext,
        string $allocationRole,
        string $providerId,
        ?string $providerReference,
        float $amount,
        string $fundingSource,
        string $status = 'allocated',
        array $metadata = []
    ): array {
        self::ensureSchema($db);

        $orderId = trim($orderId);
        $providerId = strtolower(trim($providerId));
        $allocationRole = strtolower(trim($allocationRole));
        $executionContext = strtoupper(trim($executionContext)) === 'ADMIN_INTERNAL' ? 'ADMIN_INTERNAL' : 'CUSTOMER';
        $amount = round(max(0.0, $amount), 2);
        $allowedStatuses = ['allocated', 'settled', 'failed', 'reversed'];
        $status = in_array(strtolower(trim($status)), $allowedStatuses, true) ? strtolower(trim($status)) : 'allocated';
        $id = Security::generateUuid();
        $metaJson = !empty($metadata) ? json_encode($metadata, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;

        $db->execute(
            'INSERT INTO provider_revenue_allocations
             (id, order_id, request_number, user_id, service_key, execution_context, allocation_role, provider_id, provider_reference, amount, currency, funding_source, status, metadata_json, created_at, updated_at)
             VALUES
             (:id, :oid, :rno, :uid, :sk, :ctx, :role, :pid, :pref, :amt, "NGN", :fsrc, :st, :meta, NOW(), NOW())
             ON DUPLICATE KEY UPDATE
               provider_reference = COALESCE(NULLIF(VALUES(provider_reference), ""), provider_reference),
               status = CASE
                 WHEN status = "settled" AND VALUES(status) IN ("allocated", "failed") THEN status
                 WHEN status = "reversed" THEN status
                 ELSE VALUES(status)
               END,
               amount = CASE
                 WHEN status IN ("settled", "reversed") THEN amount
                 ELSE VALUES(amount)
               END,
               metadata_json = COALESCE(VALUES(metadata_json), metadata_json),
               updated_at = NOW()',
            [
                'id' => $id,
                'oid' => $orderId,
                'rno' => $requestNumber !== '' ? $requestNumber : null,
                'uid' => $userId,
                'sk' => strtolower(trim($serviceKey)),
                'ctx' => $executionContext,
                'role' => $allocationRole,
                'pid' => $providerId,
                'pref' => ($providerReference !== null && trim($providerReference) !== '') ? trim($providerReference) : null,
                'amt' => $amount,
                'fsrc' => trim($fundingSource) !== '' ? trim($fundingSource) : 'customer_wallet',
                'st' => $status,
                'meta' => $metaJson,
            ]
        );

        return $db->fetchOne(
            'SELECT * FROM provider_revenue_allocations
             WHERE order_id = :oid AND provider_id = :pid AND allocation_role = :role
             LIMIT 1',
            ['oid' => $orderId, 'pid' => $providerId, 'role' => $allocationRole]
        ) ?: [];
    }

    /**
     * Records the full 3-way Express Personalization revenue split:
     *   - primary_provider: thegreendome = ₦295.00
     *   - slip_provider:    2sureverify  = ₦85.00
     *   - platform_margin:  hambak       = max(0, customer_price - 295 - 85)
     *     (₦120.00 on ₦500 customer retail; ₦0.00 on ₦380 admin ops)
     */
    public static function recordExpressSplit(
        Database $db,
        array $orderRow,
        string $executionContext = 'CUSTOMER',
        string $primaryStatus = 'allocated',
        string $slipStatus = 'allocated',
        ?string $slipReference = null,
        ?string $slipType = 'ninStandard'
    ): array {
        $orderId = (string)($orderRow['id'] ?? '');
        if ($orderId === '') {
            return [];
        }
        $reqNo = isset($orderRow['request_number']) ? (string)$orderRow['request_number'] : null;
        $userId = (string)($orderRow['user_id'] ?? '');
        $serviceKey = strtolower(trim((string)($orderRow['service_key'] ?? 'nin_express_personalization')));
        $ctx = strtoupper(trim($executionContext)) === 'ADMIN_INTERNAL' ? 'ADMIN_INTERNAL' : 'CUSTOMER';

        $customerPrice = round((float)($orderRow['customer_price'] ?? ($ctx === 'ADMIN_INTERNAL' ? 380.00 : 500.00)), 2);
        $primaryCost = self::EXPRESS_PRIMARY_COST;
        $slipCost = self::EXPRESS_SLIP_COST;
        $platformMargin = round(max(0.0, $customerPrice - $primaryCost - $slipCost), 2);

        $primaryRef = !empty($orderRow['provider_reference'])
            ? (string)$orderRow['provider_reference']
            : (!empty($orderRow['provider_transaction_id']) ? (string)$orderRow['provider_transaction_id'] : null);

        $primarySource = ($ctx === 'ADMIN_INTERNAL') ? 'thegreendome_wallet' : 'customer_wallet';
        $slipSource = ($ctx === 'ADMIN_INTERNAL') ? 'admin_ops_2sv_slip' : 'customer_wallet';
        $marginStatus = ($primaryStatus === 'reversed') ? 'reversed' : (($primaryStatus === 'settled' && $slipStatus === 'settled') ? 'settled' : 'allocated');

        $rows = [];
        $rows['primary'] = self::recordAllocation(
            $db,
            $orderId,
            $reqNo,
            $userId,
            $serviceKey,
            $ctx,
            self::ROLE_PRIMARY_PROVIDER,
            'thegreendome',
            $primaryRef,
            $primaryCost,
            $primarySource,
            $primaryStatus,
            [
                'endpoint' => '/expresspersonalization/',
                'customer_price' => $customerPrice,
            ]
        );

        $rows['slip'] = self::recordAllocation(
            $db,
            $orderId,
            $reqNo,
            $userId,
            $serviceKey,
            $ctx,
            self::ROLE_SLIP_PROVIDER,
            '2sureverify',
            $slipReference,
            $slipCost,
            $slipSource,
            $slipStatus,
            [
                'endpoint' => '/api/v1/nin_v1.php',
                'slip_type' => $slipType ?: 'ninStandard',
                'primary_provider_id' => 'thegreendome',
            ]
        );

        $rows['margin'] = self::recordAllocation(
            $db,
            $orderId,
            $reqNo,
            $userId,
            $serviceKey,
            $ctx,
            self::ROLE_PLATFORM_MARGIN,
            'hambak',
            $reqNo,
            $platformMargin,
            $primarySource,
            $marginStatus,
            [
                'customer_price' => $customerPrice,
                'primary_cost' => $primaryCost,
                'slip_cost' => $slipCost,
                'net_margin' => $platformMargin,
            ]
        );

        return $rows;
    }

    /**
     * Marks all allocations for an order as reversed (e.g., if TheGreenDome fails/refunds before slip call).
     */
    public static function reverseForOrder(Database $db, string $orderId, string $reason = 'Order refunded before completion'): void
    {
        self::ensureSchema($db);
        try {
            $db->execute(
                'UPDATE provider_revenue_allocations
                 SET status = "reversed",
                     metadata_json = JSON_SET(COALESCE(metadata_json, "{}"), "$.reversal_reason", :reason),
                     updated_at = NOW()
                 WHERE order_id = :oid AND status <> "settled"',
                ['oid' => trim($orderId), 'reason' => mb_substr($reason, 0, 200)]
            );
        } catch (Throwable $e) {
            Security::logPrivateError('RevenueAllocationReverse', $e->getMessage(), ['order_id' => $orderId]);
        }
    }

    public static function listForOrder(Database $db, string $orderId): array
    {
        self::ensureSchema($db);
        return $db->fetchAll(
            'SELECT id, order_id, request_number, service_key, execution_context, allocation_role,
                    provider_id, provider_reference, amount, currency, funding_source, status,
                    metadata_json, created_at, updated_at
             FROM provider_revenue_allocations
             WHERE order_id = :oid
             ORDER BY FIELD(allocation_role, "primary_provider", "slip_provider", "platform_margin"), created_at ASC',
            ['oid' => trim($orderId)]
        );
    }

    public static function listRecentAndSummary(Database $db, int $limit = 100, ?string $providerId = null, ?string $status = null): array
    {
        self::ensureSchema($db);
        $where = ['1=1'];
        $params = [];
        if ($providerId !== null && trim($providerId) !== '') {
            $where[] = 'provider_id = :pid';
            $params['pid'] = strtolower(trim($providerId));
        }
        if ($status !== null && trim($status) !== '') {
            $where[] = 'status = :st';
            $params['st'] = strtolower(trim($status));
        }
        $whereSql = implode(' AND ', $where);
        $safeLimit = max(1, min(500, $limit));

        $rows = $db->fetchAll(
            "SELECT id, order_id, request_number, user_id, service_key, execution_context,
                    allocation_role, provider_id, provider_reference, amount, currency,
                    funding_source, status, metadata_json, created_at, updated_at
             FROM provider_revenue_allocations
             WHERE {$whereSql}
             ORDER BY created_at DESC
             LIMIT {$safeLimit}",
            $params
        );

        $summary = $db->fetchAll(
            "SELECT provider_id, allocation_role, status,
                    COUNT(*) AS entry_count,
                    ROUND(SUM(amount), 2) AS total_amount
             FROM provider_revenue_allocations
             WHERE {$whereSql}
             GROUP BY provider_id, allocation_role, status
             ORDER BY provider_id ASC, allocation_role ASC",
            $params
        );

        return [
            'allocations' => $rows,
            'summary' => $summary,
        ];
    }
}
