<?php
/**
 * @file AdminOpsWalletService.php
 * Isolated Admin NIN & BVN Operations Wallet, Manual Funding Approval & Cost-Mode Ledger Engine.
 *
 * Strictly independent from customer wallets (`wallets`, `wallet_ledger`, `transactions`).
 * - No Paystack funding.
 * - No customer-to-admin transfers.
 * - No direct balance edits.
 * - All credits come from Super Admin–approved funding requests with verified source & reference.
 * - All debits use server-resolved actual provider API costs (never customer selling prices).
 * - All refunds return exclusively to the Admin Operations Wallet with single-refund locking.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use RuntimeException;
use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;

class AdminOpsWalletService
{
    private Database $db;

    public const OPS_ALLOWED_ROLES = ['admin', 'superadmin', 'manager', 'staff'];

    public const NIN_BVN_SERVICE_PREFIXES = [
        'nin_', 'bvn_', 'phone_', 'demo_', 'vnin_', 'ipe_', 'npc_', 'child_', 'gender_', 'suspended_', 'second_nin_', 'modification_clearance',
    ];

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
    }

    public static function isAuthorizedOpsRole(?array $user): bool
    {
        if (!$user) {
            return false;
        }
        $role = strtolower(trim((string)($user['role'] ?? '')));
        return in_array($role, self::OPS_ALLOWED_ROLES, true);
    }

    public static function isSuperAdmin(?array $user): bool
    {
        if (!$user) {
            return false;
        }
        return strtolower(trim((string)($user['role'] ?? ''))) === 'superadmin';
    }

    public static function isNinBvnServiceKey(string $serviceKey): bool
    {
        $k = strtolower(trim($serviceKey));
        if ($k === '') {
            return false;
        }
        foreach (self::NIN_BVN_SERVICE_PREFIXES as $prefix) {
            if ($k === $prefix || str_starts_with($k, $prefix)) {
                return true;
            }
        }
        return false;
    }

    private function writeAudit(string $actorId, string $actorEmail, string $actorRole, string $action, string $entityType, string $entityId, string $outcome, string $reference, array $details): void
    {
        try {
            $this->db->execute(
                'INSERT INTO audit_logs (id, user_id, user_email, actor_role, action, entity_type, entity_id, outcome, request_reference, details, ip_address, user_agent, created_at)
                 VALUES (:id, :uid, :uem, :role, :action, :etype, :eid, :outcome, :ref, :det, :ip, :ua, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => $actorId,
                    'uem' => $actorEmail,
                    'role' => $actorRole,
                    'action' => $action,
                    'etype' => $entityType,
                    'eid' => $entityId,
                    'outcome' => $outcome,
                    'ref' => $reference,
                    'det' => json_encode($details, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                    'ip' => Security::resolveClientIp(),
                    'ua' => mb_substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 250),
                ]
            );
        } catch (Throwable) {
            // Never fail a financial commit solely due to secondary audit sink error
        }
    }

    private function isDuplicateKeyException(Throwable $e): bool
    {
        if ($e instanceof \PDOException) {
            $sqlState = (string)$e->getCode();
            $errCode = isset($e->errorInfo[1]) ? (int)$e->errorInfo[1] : 0;
            if ($sqlState === '23000' || $errCode === 1062) {
                return true;
            }
        }
        $msg = strtolower($e->getMessage());
        return str_contains($msg, 'duplicate entry') || str_contains($msg, 'sqlstate[23000]');
    }

    /**
     * Fetches or initializes an admin's isolated Operations Wallet.
     */
    public function getOrCreateWallet(string $userId, bool $forUpdate = false): array
    {
        $sql = 'SELECT * FROM admin_ops_wallets WHERE user_id = :uid LIMIT 1' . ($forUpdate ? ' FOR UPDATE' : '');
        $wallet = $this->db->fetchOne($sql, ['uid' => $userId]);
        if ($wallet) {
            return $wallet;
        }

        $user = $this->db->fetchOne('SELECT id, role, email FROM users WHERE id = :id LIMIT 1', ['id' => $userId]);
        if (!$user || !self::isAuthorizedOpsRole($user)) {
            throw new RuntimeException('Only authorized administrative accounts may hold an Operations Wallet.', 403);
        }

        $id = Security::generateUuid();
        $code = 'OPS-' . strtoupper(substr(hash('sha256', $userId), 0, 8));
        try {
            $this->db->execute(
                'INSERT INTO admin_ops_wallets (id, user_id, wallet_code, balance, total_approved_funding, total_expenditure, total_refunded, currency, status, ledger_version, created_at, updated_at)
                 VALUES (:id, :uid, :code, 0.00, 0.00, 0.00, 0.00, "NGN", "active", 0, NOW(), NOW())',
                ['id' => $id, 'uid' => $userId, 'code' => $code]
            );
        } catch (Throwable $e) {
            if (!$this->isDuplicateKeyException($e)) {
                throw $e;
            }
        }

        $wallet = $this->db->fetchOne($sql, ['uid' => $userId]);
        if (!$wallet) {
            throw new RuntimeException('Unable to initialize Admin Operations Wallet.');
        }
        return $wallet;
    }

    /**
     * Strictly resolves the actual applicable provider API cost for a service using the existing
     * FulfilmentRouterService and provider_service_mappings.
     * NEVER accepts client-supplied values and NEVER falls back to customer selling price.
     */
    public function resolveStrictProviderCost(string $serviceKey, ?string $providerIdOverride = null): array
    {
        $cleanKey = strtolower(trim($serviceKey));
        if ($cleanKey === '') {
            throw new RuntimeException('Service key is required to resolve provider API cost.', 422);
        }

        $ovPid = ($providerIdOverride !== null && trim($providerIdOverride) !== '')
            ? strtolower(trim($providerIdOverride))
            : null;

        $router = new FulfilmentRouterService($this->db);
        $route = $router->resolveRoute($cleanKey, $ovPid);
        if (!$route) {
            throw new RuntimeException("Provider routing for '{$cleanKey}' is not configured.", 422);
        }

        $providerId = strtolower(trim((string)($route['provider_id'] ?? $route['primary_provider_id'] ?? '')));
        $fulfilmentMode = strtolower(trim((string)($route['fulfilment_mode'] ?? '')));
        $catCode = strtolower(trim((string)($route['category_code'] ?? '')));

        if ($ovPid !== null) {
            if (FulfilmentRouterService::isManualOnlyService($cleanKey, $catCode) && $providerId !== 'hambak_manual') {
                throw new RuntimeException("Service '{$cleanKey}' uses internal manual fulfilment only.", 422);
            }
            if ($providerId === 'hambak_manual' && empty($route['internal_manual_eligible'])) {
                throw new RuntimeException("Service '{$cleanKey}' is not eligible for internal manual fulfilment.", 422);
            }
            if ($providerId === 'veripine' && in_array($catCode, ['nin_modification', 'bvn_modification', 'enrolment', 'nin_enrolment', 'additional_services'], true)) {
                throw new RuntimeException("Provider 'veripine' does not support '{$cleanKey}'.", 422);
            }
            if ($providerId === 'thegreendome' && !FulfilmentRouterService::isSupportedByTheGreenDome($cleanKey, $catCode)) {
                throw new RuntimeException("Provider 'thegreendome' does not support '{$cleanKey}'.", 422);
            }
            if ($cleanKey === 'bvn_retrieval' && $providerId !== '2sureverify') {
                throw new RuntimeException("Provider '{$providerId}' does not support BVN Retrieval. BVN services require an authorised external provider.", 422);
            }
        }

        if ($fulfilmentMode === 'internal_manual' || $providerId === 'hambak_manual') {
            $manualCost = round(max(0.0, (float)($route['internal_fulfilment_cost'] ?? 0)), 2);
            $cat = null;
            if ($manualCost <= 0) {
                $cat = $this->db->fetchOne(
                    'SELECT name, internal_fulfilment_cost FROM service_catalogue WHERE service_key = :sk LIMIT 1',
                    ['sk' => $cleanKey]
                );
                $manualCost = round(max(0.0, (float)($cat['internal_fulfilment_cost'] ?? 0)), 2);
            }
            $serviceName = (string)($route['name'] ?? $route['service_name'] ?? $cat['name'] ?? $cleanKey);
            if ($manualCost <= 0) {
                throw new RuntimeException("Internal fulfilment cost for '{$cleanKey}' cannot be reliably determined.", 422);
            }
            $markup = $this->computeMarkupForCost($cleanKey, $manualCost);
            return [
                'service_key' => $cleanKey,
                'service_name' => $serviceName,
                'provider_id' => 'hambak_manual',
                'provider_name' => (string)($route['provider_name'] ?? 'HAMBAK Manual Fulfilment Desk'),
                'provider_service_id' => 'internal://manual/' . $cleanKey,
                'provider_endpoint' => 'internal://manual/' . $cleanKey,
                'unit_cost' => $manualCost,
                'base_provider_cost' => $manualCost,
                'markup_type' => $markup['markup_type'],
                'markup_rate' => $markup['markup_rate'],
                'markup_amount' => $markup['markup_amount'],
                'total_charge' => $markup['total_charge'],
                'currency' => 'NGN',
                'cost_source' => 'internal_manual_cost',
                'fulfilment_mode' => 'internal_manual',
            ];
        }

        if ($providerId === '') {
            throw new RuntimeException("Active provider for '{$cleanKey}' could not be resolved.", 422);
        }

        $mapping = $this->db->fetchOne(
            'SELECT psm.provider_id, psm.service_key, psm.provider_endpoint, psm.provider_plan_code, psm.wholesale_cost, p.name AS provider_name
             FROM provider_service_mappings psm
             LEFT JOIN providers p ON LOWER(p.id) = LOWER(psm.provider_id)
             WHERE LOWER(psm.provider_id) = :pid AND psm.service_key = :sk AND psm.is_active = 1
             LIMIT 1',
            ['pid' => $providerId, 'sk' => $cleanKey]
        );

        $cat = $this->db->fetchOne(
            'SELECT name, wholesale_cost FROM service_catalogue WHERE service_key = :sk LIMIT 1',
            ['sk' => $cleanKey]
        );

        $mappingCost = $mapping ? round((float)($mapping['wholesale_cost'] ?? 0), 2) : 0.0;
        $costSource = 'provider_service_mapping';

        // Strict policy: only allow positive active provider mapping cost
        if ($mappingCost <= 0) {
            throw new RuntimeException(
                "Actual provider API cost for '{$cleanKey}' on provider '{$providerId}' is not configured or cannot be reliably determined. Execution blocked.",
                422
            );
        }

        // TheGreenDome direct-wallet policy inside Admin Ops: billed strictly at merchant wholesale tariff
        // directly from the live TheGreenDome account wallet (never from HAMBAK Ops Wallet, zero internal markup).
        // For Express Personalization, add the secondary 2SureVerify nin_v1.php slip fee (₦85.00) ONCE
        // as a separate allocation — never combined into TheGreenDome's ₦295.00 charge.
        $isTgdDirect = ($providerId === 'thegreendome');
        $isTgdExpressChain = ($isTgdDirect && ExpressSlipChainService::isExpressServiceKey($cleanKey));
        $slipAddonCost = $isTgdExpressChain ? ExpressSlipChainService::SLIP_COST : 0.00;
        $markup = $isTgdDirect
            ? ['markup_type' => 'none', 'markup_rate' => 0.0, 'markup_amount' => 0.0, 'total_charge' => round($mappingCost + $slipAddonCost, 2)]
            : $this->computeMarkupForCost($cleanKey, $mappingCost);
        $combinedTotal = round((float)$markup['total_charge'], 2);
        return [
            'service_key' => $cleanKey,
            'service_name' => (string)($cat['name'] ?? $route['name'] ?? $route['service_name'] ?? $cleanKey),
            'provider_id' => $providerId,
            'provider_name' => (string)($mapping['provider_name'] ?? $route['provider_name'] ?? $providerId),
            'provider_service_id' => (string)($mapping['provider_endpoint'] ?? $route['endpoint'] ?? $cleanKey),
            'provider_endpoint' => (string)($mapping['provider_endpoint'] ?? $route['endpoint'] ?? ''),
            'unit_cost' => $isTgdExpressChain ? $combinedTotal : $mappingCost,
            'base_provider_cost' => $mappingCost,
            'slip_addon_applied' => $isTgdExpressChain,
            'slip_addon_cost' => $slipAddonCost,
            'slip_addon_provider_id' => $isTgdExpressChain ? ExpressSlipChainService::SLIP_PROVIDER_ID : null,
            'slip_addon_endpoint' => $isTgdExpressChain ? ExpressSlipChainService::SLIP_ENDPOINT : null,
            'markup_type' => $markup['markup_type'],
            'markup_rate' => $markup['markup_rate'],
            'markup_amount' => $markup['markup_amount'],
            'total_charge' => $combinedTotal,
            'currency' => 'NGN',
            'cost_source' => $isTgdDirect ? 'thegreendome_direct_wallet' : $costSource,
            'funding_source' => $isTgdDirect ? 'thegreendome_wallet' : 'admin_ops_wallet',
            'direct_provider_wallet' => $isTgdDirect,
            'fulfilment_mode' => $fulfilmentMode ?: 'provider_api',
        ];
    }

    /**
     * Reads global Super Admin markup configuration (disabled by default).
     */
    public function getMarkupSettings(): array
    {
        $global = null;
        try {
            $global = $this->db->fetchOne('SELECT * FROM admin_ops_markup_settings WHERE id = "default" LIMIT 1');
        } catch (Throwable) {
            $global = null;
        }
        $overrides = [];
        try {
            $rows = $this->db->fetchAll('SELECT service_key, markup_type, fixed_amount, percentage_rate, is_active, updated_at FROM admin_ops_service_markups ORDER BY service_key ASC');
            foreach ($rows as $r) {
                $overrides[] = [
                    'service_key' => (string)$r['service_key'],
                    'markup_type' => (string)$r['markup_type'],
                    'fixed_amount' => round((float)$r['fixed_amount'], 2),
                    'percentage_rate' => round((float)$r['percentage_rate'], 4),
                    'is_active' => !empty($r['is_active']),
                    'updated_at' => $r['updated_at'] ?? null,
                ];
            }
        } catch (Throwable) {
            $overrides = [];
        }

        return [
            'enabled' => !empty($global['enabled']),
            'markup_type' => (string)($global['markup_type'] ?? 'none'),
            'fixed_amount' => round((float)($global['fixed_amount'] ?? 0), 2),
            'percentage_rate' => round((float)($global['percentage_rate'] ?? 0), 4),
            'updated_by' => $global['updated_by'] ?? null,
            'updated_at' => $global['updated_at'] ?? null,
            'service_overrides' => $overrides,
        ];
    }

    /**
     * Updates global Super Admin markup configuration. Never alters historical transactions.
     */
    public function saveMarkupSettings(array $superAdmin, bool $enabled, string $markupType, float $fixedAmount, float $percentageRate): array
    {
        if (!self::isSuperAdmin($superAdmin)) {
            throw new RuntimeException('Only Super Admin may configure operations markup settings.', 403);
        }
        $type = strtolower(trim($markupType));
        if (!in_array($type, ['none', 'fixed', 'percentage'], true)) {
            throw new RuntimeException('Invalid markup type. Allowed: none, fixed, percentage.', 422);
        }
        $fixed = round(max(0.0, $fixedAmount), 2);
        $pct = round(max(0.0, min(500.0, $percentageRate)), 4);
        if ($enabled && $type === 'fixed' && $fixed < 0) {
            throw new RuntimeException('Fixed markup amount cannot be negative.', 422);
        }
        if ($enabled && $type === 'percentage' && ($pct < 0 || $pct > 500)) {
            throw new RuntimeException('Percentage markup rate must be between 0 and 500.', 422);
        }

        $exists = $this->db->fetchOne('SELECT id FROM admin_ops_markup_settings WHERE id = "default" LIMIT 1');
        if ($exists) {
            $this->db->execute(
                'UPDATE admin_ops_markup_settings
                 SET enabled = :en, markup_type = :mt, fixed_amount = :fa, percentage_rate = :pr, updated_by = :by, updated_at = NOW()
                 WHERE id = "default"',
                ['en' => $enabled ? 1 : 0, 'mt' => $type, 'fa' => $fixed, 'pr' => $pct, 'by' => (string)$superAdmin['id']]
            );
        } else {
            $this->db->execute(
                'INSERT INTO admin_ops_markup_settings (id, enabled, markup_type, fixed_amount, percentage_rate, updated_by)
                 VALUES ("default", :en, :mt, :fa, :pr, :by)',
                ['en' => $enabled ? 1 : 0, 'mt' => $type, 'fa' => $fixed, 'pr' => $pct, 'by' => (string)$superAdmin['id']]
            );
        }

        $this->writeAudit(
            (string)$superAdmin['id'],
            (string)($superAdmin['email'] ?? ''),
            'superadmin',
            'ADMIN_OPS_MARKUP_SETTINGS_UPDATED',
            'admin_ops_markup_settings',
            'default',
            'success',
            'MARKUP-GLOBAL',
            ['enabled' => $enabled, 'markup_type' => $type, 'fixed_amount' => $fixed, 'percentage_rate' => $pct]
        );

        return $this->getMarkupSettings();
    }

    /**
     * Upserts a custom per-service markup override. Never alters historical transactions.
     */
    public function saveServiceMarkup(array $superAdmin, string $serviceKey, string $markupType, float $fixedAmount, float $percentageRate, bool $isActive = true): array
    {
        if (!self::isSuperAdmin($superAdmin)) {
            throw new RuntimeException('Only Super Admin may configure per-service markup overrides.', 403);
        }
        $cleanKey = strtolower(trim($serviceKey));
        if ($cleanKey === '' || !preg_match('/^[a-z0-9_-]{2,80}$/', $cleanKey)) {
            throw new RuntimeException('Invalid service key.', 422);
        }
        $type = strtolower(trim($markupType));
        if (!in_array($type, ['inherit', 'none', 'fixed', 'percentage'], true)) {
            throw new RuntimeException('Invalid service markup type. Allowed: inherit, none, fixed, percentage.', 422);
        }
        $fixed = round(max(0.0, $fixedAmount), 2);
        $pct = round(max(0.0, min(500.0, $percentageRate)), 4);

        $this->db->execute(
            'INSERT INTO admin_ops_service_markups (service_key, markup_type, fixed_amount, percentage_rate, is_active, updated_by, created_at, updated_at)
             VALUES (:sk, :mt, :fa, :pr, :act, :by, NOW(), NOW())
             ON DUPLICATE KEY UPDATE
             markup_type = VALUES(markup_type), fixed_amount = VALUES(fixed_amount), percentage_rate = VALUES(percentage_rate), is_active = VALUES(is_active), updated_by = VALUES(updated_by), updated_at = NOW()',
            ['sk' => $cleanKey, 'mt' => $type, 'fa' => $fixed, 'pr' => $pct, 'act' => $isActive ? 1 : 0, 'by' => (string)$superAdmin['id']]
        );

        $this->writeAudit(
            (string)$superAdmin['id'],
            (string)($superAdmin['email'] ?? ''),
            'superadmin',
            'ADMIN_OPS_SERVICE_MARKUP_UPDATED',
            'admin_ops_service_markups',
            $cleanKey,
            'success',
            'MARKUP-' . strtoupper($cleanKey),
            ['service_key' => $cleanKey, 'markup_type' => $type, 'fixed_amount' => $fixed, 'percentage_rate' => $pct, 'is_active' => $isActive]
        );

        return $this->getMarkupSettings();
    }

    /**
     * Computes authoritative markup for a base provider API cost.
     * Returns zero markup when global markup is disabled.
     */
    public function computeMarkupForCost(string $serviceKey, float $baseProviderCost): array
    {
        $base = round(max(0.0, $baseProviderCost), 2);
        $zero = ['markup_type' => 'none', 'markup_rate' => 0.0, 'markup_amount' => 0.0, 'total_charge' => $base];
        if ($base <= 0) {
            return $zero;
        }

        try {
            $global = $this->db->fetchOne('SELECT enabled, markup_type, fixed_amount, percentage_rate FROM admin_ops_markup_settings WHERE id = "default" LIMIT 1');
        } catch (Throwable) {
            return $zero;
        }
        if (!$global || empty($global['enabled'])) {
            return $zero;
        }

        $effectiveType = (string)($global['markup_type'] ?? 'none');
        $fixedAmt = (float)($global['fixed_amount'] ?? 0);
        $pctRate = (float)($global['percentage_rate'] ?? 0);

        try {
            $override = $this->db->fetchOne(
                'SELECT markup_type, fixed_amount, percentage_rate, is_active FROM admin_ops_service_markups WHERE service_key = :sk AND is_active = 1 LIMIT 1',
                ['sk' => strtolower(trim($serviceKey))]
            );
            if ($override && (string)$override['markup_type'] !== 'inherit') {
                $effectiveType = (string)$override['markup_type'];
                $fixedAmt = (float)$override['fixed_amount'];
                $pctRate = (float)$override['percentage_rate'];
            }
        } catch (Throwable) {
            // Fall back to global setting if override table is unavailable
        }

        if ($effectiveType === 'fixed' && $fixedAmt > 0) {
            $mAmt = round($fixedAmt, 2);
            return [
                'markup_type' => 'fixed',
                'markup_rate' => $mAmt,
                'markup_amount' => $mAmt,
                'total_charge' => round($base + $mAmt, 2),
            ];
        }
        if ($effectiveType === 'percentage' && $pctRate > 0) {
            $mAmt = round($base * ($pctRate / 100.0), 2);
            return [
                'markup_type' => 'percentage',
                'markup_rate' => round($pctRate, 4),
                'markup_amount' => $mAmt,
                'total_charge' => round($base + $mAmt, 2),
            ];
        }
        return $zero;
    }

    /**
     * Lists all compatible mapped providers (plus internal_manual when eligible) and their actual API cost
     * for a given service_key. Used for dynamic Admin Operations Workbench provider selection.
     */
    public function listProviderCostOptions(string $serviceKey, bool $isSuperAdmin = false, ?string $defaultProviderId = null): array
    {
        $cleanKey = strtolower(trim($serviceKey));
        if ($cleanKey === '') {
            return [];
        }

        $router = new FulfilmentRouterService($this->db);
        $baseRoute = $router->resolveRoute($cleanKey);
        if (!$baseRoute) {
            return [];
        }

        $catCode = strtolower(trim((string)($baseRoute['category_code'] ?? '')));
        $defaultPidLower = strtolower(trim((string)($defaultProviderId ?? $baseRoute['provider_id'] ?? '')));
        $manualOnly = FulfilmentRouterService::isManualOnlyService($cleanKey, $catCode);

        $options = [];
        $seen = [];

        if (!$manualOnly) {
            try {
                $mappings = $this->db->fetchAll(
                    'SELECT psm.provider_id, psm.provider_endpoint, psm.wholesale_cost, p.name AS provider_name
                     FROM provider_service_mappings psm
                     LEFT JOIN providers p ON LOWER(p.id) = LOWER(psm.provider_id)
                     WHERE psm.service_key = :sk AND psm.is_active = 1
                     ORDER BY psm.provider_id ASC',
                    ['sk' => $cleanKey]
                );
            } catch (Throwable) {
                $mappings = [];
            }

            foreach ($mappings as $m) {
                $pid = strtolower(trim((string)($m['provider_id'] ?? '')));
                if ($pid === '' || $pid === 'hambak_manual' || isset($seen[$pid])) {
                    continue;
                }
                if ($pid === 'veripine' && in_array($catCode, ['nin_modification', 'bvn_modification', 'enrolment', 'nin_enrolment', 'additional_services'], true)) {
                    continue;
                }
                if ($pid === 'thegreendome' && !FulfilmentRouterService::isSupportedByTheGreenDome($cleanKey, $catCode)) {
                    continue;
                }
                if ($cleanKey === 'bvn_retrieval' && $pid !== '2sureverify') {
                    continue;
                }

                $baseCost = round((float)($m['wholesale_cost'] ?? 0), 2);
                if ($baseCost <= 0) {
                    continue;
                }

                $seen[$pid] = true;
                $candRoute = $router->resolveRoute($cleanKey, $pid);
                $canRun = $candRoute ? $router->canDispatchExternal($candRoute) : ['allowed' => false, 'reason' => 'Route unavailable'];
                $isTgdDirect = ($pid === 'thegreendome');
                $isTgdExpressChain = ($isTgdDirect && ExpressSlipChainService::isExpressServiceKey($cleanKey));
                $slipAddonCost = $isTgdExpressChain ? ExpressSlipChainService::SLIP_COST : 0.00;
                $markup = $isTgdDirect
                    ? ['markup_type' => 'none', 'markup_rate' => 0.0, 'markup_amount' => 0.0, 'total_charge' => round($baseCost + $slipAddonCost, 2)]
                    : $this->computeMarkupForCost($cleanKey, $baseCost);
                $optTotalCharge = round((float)$markup['total_charge'], 2);

                $opt = [
                    'provider_id' => $pid,
                    'provider_name' => (string)($m['provider_name'] ?? $candRoute['provider_name'] ?? $pid),
                    'provider_endpoint' => (string)($m['provider_endpoint'] ?? $candRoute['endpoint'] ?? ''),
                    'fulfilment_mode' => (string)($candRoute['fulfilment_mode'] ?? 'provider_instant'),
                    'cost_source' => $isTgdDirect ? 'thegreendome_direct_wallet' : 'provider_service_mapping',
                    'funding_source' => $isTgdDirect ? 'thegreendome_wallet' : 'admin_ops_wallet',
                    'direct_provider_wallet' => $isTgdDirect,
                    'base_provider_cost' => $baseCost,
                    'slip_addon_applied' => $isTgdExpressChain,
                    'slip_addon_cost' => $slipAddonCost,
                    'slip_addon_provider_id' => $isTgdExpressChain ? ExpressSlipChainService::SLIP_PROVIDER_ID : null,
                    'provider_cost' => $isTgdExpressChain ? $optTotalCharge : ($isTgdDirect ? $baseCost : ($isSuperAdmin ? $baseCost : $optTotalCharge)),
                    'price' => $optTotalCharge,
                    'total_charge' => $optTotalCharge,
                    'currency' => 'NGN',
                    'is_default' => ($pid === $defaultPidLower),
                    'executable' => !empty($canRun['allowed']),
                    'unavailable_reason' => !empty($canRun['allowed']) ? null : (string)($canRun['reason'] ?? 'Provider unavailable'),
                ];
                if ($isSuperAdmin) {
                    $opt['markup_type'] = $markup['markup_type'];
                    $opt['markup_rate'] = $markup['markup_rate'];
                    $opt['markup_amount'] = $markup['markup_amount'];
                }
                if ($isTgdExpressChain) {
                    $opt['supports_subtypes'] = true;
                    $opt['default_slip_type'] = ExpressSlipChainService::DEFAULT_SLIP_TYPE;
                    $opt['subtypes'] = array_map(static function (array $st) use ($baseCost, $slipAddonCost, $optTotalCharge): array {
                        return [
                            'key' => $st['key'],
                            'label' => $st['label'],
                            'description' => $st['description'],
                            'base_provider_cost' => $baseCost,
                            'slip_addon_cost' => $slipAddonCost,
                            'provider_cost' => $optTotalCharge,
                            'price' => $optTotalCharge,
                            'total_charge' => $optTotalCharge,
                        ];
                    }, ExpressSlipChainService::getSlipOptions());
                }
                if (in_array($cleanKey, ['nin_validation', 'validation', 'ipe_clearance', 'ipe', 'nin_personalization_2', 'personalization_2', 'modification_clearance', 'nin_delinking', 'delinking'], true)) {
                    $optSupportsSub = ($pid === '2sureverify');
                    $opt['supports_subtypes'] = $optSupportsSub;
                    if ($optSupportsSub) {
                        $subDefs = match (true) {
                            in_array($cleanKey, ['nin_validation', 'validation'], true) => [
                                ['key' => 'fast', 'label' => 'Fast Validation', 'description' => 'Priority NIMC record validation (1–2 hours).'],
                                ['key' => 'no_record', 'label' => 'No Record Found', 'description' => 'Resolve NIN records returning "No Record Found" on NIMC portal.'],
                                ['key' => 'sim', 'label' => 'SIM Validation', 'description' => 'Validate NIN for telecommunications SIM registration linkage.'],
                                ['key' => 'v.nin_validation', 'label' => 'VNIN Validation', 'description' => 'Validate Virtual NIN / Tokenized NIN against NIMC registry.'],
                                ['key' => 'update_records', 'label' => 'Update Records', 'description' => 'Revalidate recently updated NIMC demographic fields.'],
                                ['key' => 'bank_validation', 'label' => 'Bank Validation', 'description' => 'Validate NIN for commercial bank / CBN / BVN tier linkage.'],
                                ['key' => 'modification', 'label' => 'Modification Validation', 'description' => 'Post-modification validation sync across NIMC nodes.'],
                                ['key' => 'photo_error', 'label' => 'Photograph Error', 'description' => 'Resolve missing, corrupted, or blurred NIMC photograph.'],
                            ],
                            in_array($cleanKey, ['ipe_clearance', 'ipe'], true) => [
                                ['key' => 'normal', 'label' => 'Normal IPE Clearance', 'description' => 'Standard NIMC In-Processing Error (IPE) clearance.'],
                                ['key' => 'nc_or_hit', 'label' => 'No Record / Biometric Hit (NC or Hit)', 'description' => 'Clear No-Center or Biometric Hit IPE flags.'],
                                ['key' => 'block', 'label' => 'Blocked / Suspended IPE', 'description' => 'Clear blocked or suspended NIMC enrolment tracking ID.'],
                                ['key' => 'modification', 'label' => 'Modification IPE', 'description' => 'Clear IPE stuck after a NIN modification submission.'],
                            ],
                            in_array($cleanKey, ['nin_personalization_2', 'personalization_2'], true) => [
                                ['key' => 'info', 'label' => 'Information Slip', 'description' => 'Standard NIMC information slip layout (default).'],
                                ['key' => 'standard', 'label' => 'Standard Slip', 'description' => 'Standard printable NIMC slip format.'],
                                ['key' => 'premium', 'label' => 'Premium Slip', 'description' => 'Premium improved NIN card slip format.'],
                            ],
                            $cleanKey === 'modification_clearance' => [
                                ['key' => 'name', 'label' => 'Name Correction', 'description' => 'Clear completed name modification.'],
                                ['key' => 'dob', 'label' => 'Date of Birth Correction', 'description' => 'Clear completed date of birth modification.'],
                                ['key' => 'phone', 'label' => 'Phone Number Correction', 'description' => 'Clear completed phone number modification.'],
                                ['key' => 'address', 'label' => 'Residential Address', 'description' => 'Clear completed residential address modification.'],
                                ['key' => 'gender', 'label' => 'Gender Correction', 'description' => 'Clear completed gender modification.'],
                                ['key' => 'over_age', 'label' => 'Over-Age DOB Adjustment', 'description' => 'Clear completed over-age DOB modification.'],
                                ['key' => 'dob_name', 'label' => 'DOB & Name Combination', 'description' => 'Clear combined DOB & name modification.'],
                                ['key' => 'name_phone', 'label' => 'Name & Phone Combination', 'description' => 'Clear combined name & phone modification.'],
                            ],
                            default => [
                                ['key' => 'email_retrieval', 'label' => 'Email Retrieval Only', 'description' => 'Retrieve the email address linked to your NIN.'],
                                ['key' => 'delinking', 'label' => 'Delink & Link New Email', 'description' => 'Unlink existing email and link a new email address.'],
                            ],
                        };
                        $opt['subtypes'] = array_map(static function (array $st) use ($baseCost, $markup, $isSuperAdmin): array {
                            $rowSub = [
                                'key' => $st['key'],
                                'label' => $st['label'],
                                'description' => $st['description'],
                                'provider_cost' => $isSuperAdmin ? $baseCost : $markup['total_charge'],
                                'price' => $markup['total_charge'],
                                'total_charge' => $markup['total_charge'],
                            ];
                            if ($isSuperAdmin) {
                                $rowSub['base_provider_cost'] = $baseCost;
                            }
                            return $rowSub;
                        }, $subDefs);
                    } else {
                        $opt['subtypes'] = [];
                    }
                }
                $options[] = $opt;
            }
        }

        $internalCost = round(max(0.0, (float)($baseRoute['internal_fulfilment_cost'] ?? 0)), 2);
        if (!empty($baseRoute['internal_manual_eligible']) && $internalCost > 0 && !isset($seen['hambak_manual'])) {
            $manualRoute = $router->resolveRoute($cleanKey, 'hambak_manual');
            $canManual = $manualRoute ? $router->canRouteManual($manualRoute) : ['allowed' => false, 'reason' => 'Manual desk unavailable'];
            $markup = $this->computeMarkupForCost($cleanKey, $internalCost);
            $opt = [
                'provider_id' => 'hambak_manual',
                'provider_name' => (string)($manualRoute['provider_name'] ?? 'HAMBAK Manual Fulfilment Desk'),
                'provider_endpoint' => 'internal://manual/' . $cleanKey,
                'fulfilment_mode' => 'internal_manual',
                'cost_source' => 'internal_manual_cost',
                'provider_cost' => $isSuperAdmin ? $internalCost : $markup['total_charge'],
                'price' => $markup['total_charge'],
                'currency' => 'NGN',
                'is_default' => ($defaultPidLower === 'hambak_manual'),
                'executable' => !empty($canManual['allowed']),
                'unavailable_reason' => !empty($canManual['allowed']) ? null : (string)($canManual['reason'] ?? 'Manual desk unavailable'),
            ];
            if ($isSuperAdmin) {
                $opt['base_provider_cost'] = $internalCost;
                $opt['markup_type'] = $markup['markup_type'];
                $opt['markup_rate'] = $markup['markup_rate'];
                $opt['markup_amount'] = $markup['markup_amount'];
                $opt['total_charge'] = $markup['total_charge'];
            }
            if (in_array($cleanKey, ['nin_validation', 'validation', 'ipe_clearance', 'ipe', 'nin_personalization_2', 'personalization_2', 'modification_clearance', 'nin_delinking', 'delinking'], true)) {
                $opt['supports_subtypes'] = false;
                $opt['subtypes'] = [];
            }
            $options[] = $opt;
        }

        usort($options, static function (array $a, array $b): int {
            if ($a['is_default'] !== $b['is_default']) {
                return $a['is_default'] ? -1 : 1;
            }
            if ($a['executable'] !== $b['executable']) {
                return $a['executable'] ? -1 : 1;
            }
            return ($a['price'] ?? 0) <=> ($b['price'] ?? 0);
        });

        return $options;
    }

    /**
     * Lists authoritative server-resolved costs for all active NIN & BVN services.
     * STRICT CONFIDENTIALITY: When $isSuperAdmin is false, markup fields and base provider cost
     * are NEVER exposed — standard admins only see their effective charge rate.
     */
    public function listCostCatalog(bool $isSuperAdmin = false): array
    {
        $rows = $this->db->fetchAll(
            'SELECT s.service_key, s.name, s.is_active, c.code AS category_code, s.provider_id, s.fulfilment_mode, s.internal_fulfilment_cost
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             WHERE s.is_active = 1
             ORDER BY c.code, s.name'
        );

        $items = [];
        foreach ($rows as $row) {
            $sk = (string)($row['service_key'] ?? '');
            if (!self::isNinBvnServiceKey($sk)) {
                continue;
            }
            $providerOptions = $this->listProviderCostOptions($sk, $isSuperAdmin, (string)($row['provider_id'] ?? ''));
            try {
                $resolved = $this->resolveStrictProviderCost($sk);
                $entry = [
                    'service_key' => $sk,
                    'name' => (string)($row['name'] ?? $sk),
                    'category_code' => (string)($row['category_code'] ?? ''),
                    'provider_id' => $resolved['provider_id'],
                    'provider_name' => $resolved['provider_name'] ?? $resolved['provider_id'],
                    'provider_endpoint' => $resolved['provider_endpoint'],
                    // Standard admins see only the total debit rate under provider_cost (no markup leakage!)
                    'provider_cost' => $isSuperAdmin ? $resolved['base_provider_cost'] : $resolved['total_charge'],
                    'currency' => 'NGN',
                    'cost_source' => $resolved['cost_source'],
                    'provider_options' => $providerOptions,
                    'executable' => true,
                    'error' => null,
                ];
                if ($isSuperAdmin) {
                    $entry['base_provider_cost'] = $resolved['base_provider_cost'];
                    $entry['markup_type'] = $resolved['markup_type'];
                    $entry['markup_rate'] = $resolved['markup_rate'];
                    $entry['markup_amount'] = $resolved['markup_amount'];
                    $entry['total_charge'] = $resolved['total_charge'];
                }
                $items[] = $entry;
            } catch (Throwable $e) {
                $items[] = [
                    'service_key' => $sk,
                    'name' => (string)($row['name'] ?? $sk),
                    'category_code' => (string)($row['category_code'] ?? ''),
                    'provider_id' => (string)($row['provider_id'] ?? ''),
                    'provider_name' => (string)($row['provider_id'] ?? ''),
                    'provider_endpoint' => '',
                    'provider_cost' => null,
                    'currency' => 'NGN',
                    'cost_source' => 'unavailable',
                    'provider_options' => $providerOptions,
                    'executable' => false,
                    'error' => $e->getMessage(),
                ];
            }
        }
        return $items;
    }

    public function getWalletSummary(string $userId): array
    {
        $wallet = $this->getOrCreateWallet($userId, false);
        $pending = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS total
             FROM admin_ops_funding_requests
             WHERE wallet_id = :wid AND status = "PENDING"',
            ['wid' => $wallet['id']]
        );
        $txCounts = $this->db->fetchOne(
            'SELECT
                COUNT(*) AS total_tx,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_tx,
                SUM(CASE WHEN status IN ("pending","processing") THEN 1 ELSE 0 END) AS pending_tx,
                SUM(CASE WHEN status IN ("failed","refunded") THEN 1 ELSE 0 END) AS failed_tx
             FROM admin_ops_transactions
             WHERE wallet_id = :wid',
            ['wid' => $wallet['id']]
        );

        return [
            'id' => $wallet['id'],
            'user_id' => $wallet['user_id'],
            'wallet_code' => $wallet['wallet_code'],
            'balance' => round((float)$wallet['balance'], 2),
            'total_approved_funding' => round((float)$wallet['total_approved_funding'], 2),
            'total_expenditure' => round((float)$wallet['total_expenditure'], 2),
            'total_refunded' => round((float)$wallet['total_refunded'], 2),
            'pending_funding_count' => (int)($pending['cnt'] ?? 0),
            'pending_funding_amount' => round((float)($pending['total'] ?? 0), 2),
            'total_transactions' => (int)($txCounts['total_tx'] ?? 0),
            'completed_transactions' => (int)($txCounts['completed_tx'] ?? 0),
            'pending_transactions' => (int)($txCounts['pending_tx'] ?? 0),
            'failed_transactions' => (int)($txCounts['failed_tx'] ?? 0),
            'currency' => (string)$wallet['currency'],
            'status' => (string)$wallet['status'],
            'ledger_version' => (int)$wallet['ledger_version'],
            'updated_at' => $wallet['updated_at'],
        ];
    }

    /**
     * Returns an Admin Operations Wallet overview formatted cleanly for the shared HAMBAK workbench
     * without leaking any customer wallet balance or Paystack DVA details.
     */
    public function getOpsWalletSummaryForUi(string $userId): array
    {
        $summary = $this->getWalletSummary($userId);
        return [
            'success' => true,
            'wallet_id' => (string)$summary['id'],
            'wallet_code' => (string)$summary['wallet_code'],
            'balance' => $summary['balance'],
            'currency' => $summary['currency'],
            'status' => $summary['status'],
            'totalSpent' => $summary['total_expenditure'],
            'totalFunded' => $summary['total_approved_funding'],
            'pendingFunding' => $summary['pending_funding_amount'],
            'transactionCount' => $summary['total_transactions'],
            'recentTransactions' => [],
            'activeGateway' => 'admin_ops_wallet',
            'availableGateways' => [],
            'bankDetails' => [
                'accountName' => 'Admin Operations Wallet',
                'bank' => 'Internal Operations Ledger',
                'accountNumber' => (string)$summary['wallet_code'],
            ],
            'execution_context' => 'ADMIN_INTERNAL',
        ];
    }

    /**
     * Admin-only live read of the configured TheGreenDome merchant wallet via GET /api/user/.
     * Never exposes Bearer tokens, headers, or credentials.
     */
    public function getLiveTheGreenDomeWallet(): array
    {
        $checkedAt = gmdate('c');
        try {
            $adapter = new \HambakTech\Adapters\Verification\TheGreenDomeAdapter();
            if (!$adapter->hasCredentials()) {
                return [
                    'provider_id' => 'thegreendome',
                    'provider_name' => 'TheGreenDome',
                    'balance' => null,
                    'currency' => 'NGN',
                    'reachable' => false,
                    'status' => 'unconfigured',
                    'http_code' => null,
                    'latency_ms' => 0,
                    'checked_at' => $checkedAt,
                    'error' => 'TheGreenDome API credentials are not configured.',
                ];
            }

            $res = $adapter->queryBalance();
            $ok = !empty($res['success']) && isset($res['balance']) && is_numeric($res['balance']);
            return [
                'provider_id' => 'thegreendome',
                'provider_name' => 'TheGreenDome',
                'balance' => $ok ? round((float)$res['balance'], 2) : null,
                'currency' => (string)($res['currency'] ?? 'NGN'),
                'reachable' => $ok,
                'status' => $ok ? 'live' : (string)($res['status'] ?? 'unavailable'),
                'http_code' => isset($res['code']) ? (int)$res['code'] : null,
                'latency_ms' => (int)($res['latency_ms'] ?? 0),
                'checked_at' => $checkedAt,
                'error' => $ok ? null : (string)($res['message'] ?? 'Unable to retrieve live TheGreenDome wallet balance.'),
            ];
        } catch (Throwable $e) {
            return [
                'provider_id' => 'thegreendome',
                'provider_name' => 'TheGreenDome',
                'balance' => null,
                'currency' => 'NGN',
                'reachable' => false,
                'status' => 'error',
                'http_code' => null,
                'latency_ms' => 0,
                'checked_at' => $checkedAt,
                'error' => 'Unable to reach TheGreenDome wallet service right now.',
            ];
        }
    }

    /**
     * Strictly verifies that the live TheGreenDome merchant wallet is reachable and covers
     * $requiredAmount BEFORE any Admin Ops TheGreenDome service is dispatched.
     * Throws 503 if unreachable, 402 if insufficient — NEVER falls back to HAMBAK Ops Wallet.
     */
    public function preflightTheGreenDomeBalance(float $requiredAmount, bool $forceFresh = true): array
    {
        $requiredAmount = round(max(0.0, $requiredAmount), 2);
        $snap = !$forceFresh ? AdminOpsContext::getProviderWalletSnapshot('thegreendome') : null;
        if (!is_array($snap)) {
            $snap = $this->getLiveTheGreenDomeWallet();
            AdminOpsContext::setProviderWalletSnapshot('thegreendome', $snap);
        }

        if (empty($snap['reachable']) || !isset($snap['balance']) || !is_numeric($snap['balance'])) {
            $reason = trim((string)($snap['error'] ?? 'gateway unavailable'));
            throw new RuntimeException(
                "TheGreenDome live wallet balance could not be verified ({$reason}). Request blocked — your HAMBAK Operations Wallet was NOT charged.",
                503
            );
        }

        $available = round((float)$snap['balance'], 2);
        if ($available + 0.0001 < $requiredAmount) {
            throw new RuntimeException(sprintf(
                'Insufficient TheGreenDome account balance (₦%s available, ₦%s required). Please fund your TheGreenDome account directly. Your HAMBAK Operations Wallet was NOT charged.',
                number_format($available, 2),
                number_format($requiredAmount, 2)
            ), 402);
        }

        return $snap;
    }

    /**
     * Atomically debits the Admin Operations Wallet using actual server-resolved provider cost.
     * When provider_id is `thegreendome` in ADMIN_INTERNAL mode, funds come STRICTLY from the live
     * TheGreenDome merchant wallet — `admin_ops_wallets` and `admin_ops_wallet_ledger` are NEVER touched.
     * Writes both `admin_ops_wallet_ledger` (DEBIT) and `admin_ops_transactions` for non-TheGreenDome providers.
     */
    public function debitForService(
        string $userId,
        float $amount,
        string $category,
        string $reference,
        string $description,
        ?array $metadata = null,
        ?string $idempotencyKey = null
    ): array {
        $amount = round($amount, 2);
        if ($amount <= 0) {
            throw new RuntimeException('Provider API cost must be greater than zero.', 422);
        }

        $costSpec = AdminOpsContext::getCostSpec() ?? [];
        $serviceKey = (string)($costSpec['service_key'] ?? AdminOpsContext::getServiceKey() ?? $category);
        $serviceName = (string)($costSpec['service_name'] ?? $serviceKey);
        $providerId = strtolower(trim((string)($costSpec['provider_id'] ?? AdminOpsContext::getRequestedProviderId() ?? 'unknown')));
        $providerServiceId = (string)($costSpec['provider_service_id'] ?? $serviceKey);
        $costSource = (string)($costSpec['cost_source'] ?? 'provider_service_mapping');
        $domain = AdminOpsContext::getDomain();
        $normKey = ($idempotencyKey !== null && trim($idempotencyKey) !== '') ? mb_substr('ops:' . trim($idempotencyKey), 0, 115) : null;
        $maskedId = isset($metadata['masked_identifier']) ? (string)$metadata['masked_identifier'] : (isset($metadata['search_value_masked']) ? (string)$metadata['search_value_masked'] : null);

        // STRICT ISOLATION: TheGreenDome requests in Admin Ops ALWAYS charge the live TheGreenDome account wallet,
        // NEVER the local HAMBAK Admin Operations Wallet (`admin_ops_wallets`).
        if ($providerId === 'thegreendome') {
            $unitBase = round((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? $amount), 2);
            $unitMarkup = round((float)($costSpec['markup_amount'] ?? 0.0), 2);
            $unitSlipAddon = round((float)($costSpec['slip_addon_cost'] ?? 0.0), 2);
            $unitTotal = round($unitBase + $unitMarkup + $unitSlipAddon, 2);
            if ($unitTotal > 0 && abs($amount - $unitTotal) > 0.01) {
                $qty = $amount / $unitTotal;
                $directCost = round($unitBase * $qty, 2);
            } else {
                $directCost = $unitBase > 0 ? $unitBase : $amount;
            }
            $directSlipAddonMeta = $unitSlipAddon > 0 ? [
                'slip_addon_applied' => true,
                'slip_addon_cost' => $unitSlipAddon,
                'slip_addon_provider_id' => (string)($costSpec['slip_addon_provider_id'] ?? ExpressSlipChainService::SLIP_PROVIDER_ID),
                'combined_total_charge' => $amount,
            ] : [];

            // Pre-flight live balance check (throws 503 if unreachable or 402 if insufficient — never debits HAMBAK Ops Wallet!)
            $tgdSnap = $this->preflightTheGreenDomeBalance($directCost, false);
            $tgdBefore = round((float)$tgdSnap['balance'], 2);
            $tgdAfter = round(max(0.0, $tgdBefore - $directCost), 2);

            return $this->db->withTransaction(function (Database $db) use (
                $userId, $directCost, $reference, $normKey, $metadata, $directSlipAddonMeta,
                $serviceKey, $serviceName, $providerId, $providerServiceId, $domain, $maskedId,
                $tgdSnap, $tgdBefore, $tgdAfter
            ) {
                // Idempotency check against admin_ops_transactions
                if ($normKey !== null) {
                    $existingKey = $db->fetchOne(
                        'SELECT * FROM admin_ops_transactions WHERE idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                        ['ikey' => $normKey]
                    );
                    if ($existingKey) {
                        $opsWalletRow = $this->getOrCreateWallet($userId, false);
                        $opsBal = round((float)($opsWalletRow['balance'] ?? 0), 2);
                        AdminOpsContext::setLastOpsTxId((string)$existingKey['id']);
                        return [
                            'transaction_id' => (string)$existingKey['id'],
                            'reference' => (string)$existingKey['reference'],
                            'status' => 'successful',
                            'balance_before' => $opsBal,
                            'balance_after' => $opsBal,
                            'amount' => 0.00,
                            'direct_provider_charge' => $directCost,
                            'funding_source' => 'thegreendome_wallet',
                            'ops_wallet_debited' => false,
                            'provider_wallet_balance_before' => $tgdBefore,
                            'provider_wallet_balance_after' => $tgdAfter,
                            'duplicate' => true,
                            'execution_context' => 'ADMIN_INTERNAL',
                        ];
                    }
                }

                $existingRef = $db->fetchOne(
                    'SELECT * FROM admin_ops_transactions WHERE reference = :ref LIMIT 1 FOR UPDATE',
                    ['ref' => $reference]
                );
                if ($existingRef) {
                    $opsWalletRow = $this->getOrCreateWallet($userId, false);
                    $opsBal = round((float)($opsWalletRow['balance'] ?? 0), 2);
                    AdminOpsContext::setLastOpsTxId((string)$existingRef['id']);
                    return [
                        'transaction_id' => (string)$existingRef['id'],
                        'reference' => (string)$existingRef['reference'],
                        'status' => 'successful',
                        'balance_before' => $opsBal,
                        'balance_after' => $opsBal,
                        'amount' => 0.00,
                        'direct_provider_charge' => $directCost,
                        'funding_source' => 'thegreendome_wallet',
                        'ops_wallet_debited' => false,
                        'provider_wallet_balance_before' => $tgdBefore,
                        'provider_wallet_balance_after' => $tgdAfter,
                        'duplicate' => true,
                        'execution_context' => 'ADMIN_INTERNAL',
                    ];
                }

                // Read-only lookup for admin wallet attribution (NO balance update, NO ledger entry!)
                $opsWallet = $this->getOrCreateWallet($userId, false);
                $opsBalance = round((float)($opsWallet['balance'] ?? 0), 2);
                $opsTxId = Security::generateUuid();

                $metaPayload = array_merge($metadata ?? [], $directSlipAddonMeta, [
                    'execution_context' => 'ADMIN_INTERNAL',
                    'funding_source' => 'thegreendome_wallet',
                    'ops_wallet_debited' => false,
                    'direct_provider_charge' => $directCost,
                    'provider_wallet_balance_before' => $tgdBefore,
                    'provider_wallet_balance_after' => $tgdAfter,
                    'provider_wallet_checked_at' => (string)($tgdSnap['checked_at'] ?? gmdate('c')),
                ]);
                $metaJson = json_encode($metaPayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

                $db->execute(
                    'INSERT INTO admin_ops_transactions
                     (id, reference, idempotency_key, wallet_id, user_id, execution_context, domain, service_key, service_name, provider_id, provider_service_id, provider_cost, markup_type, markup_rate, markup_amount, total_charged, currency, wallet_debited, refund_amount, provider_cost_refunded, markup_refunded, company_profit_realized, cost_source, debit_ledger_id, status, masked_identifier, metadata, created_at, updated_at)
                     VALUES
                     (:id, :ref, :ikey, :wid, :uid, "ADMIN_INTERNAL", :dom, :sk, :sn, :pid, :psid, :pcost, "none", 0.0000, 0.00, :tchg, "NGN", 0.00, 0.00, 0.00, 0.00, 0.00, "thegreendome_direct_wallet", NULL, "pending", :mid, :meta, NOW(), NOW())',
                    [
                        'id' => $opsTxId,
                        'ref' => $reference,
                        'ikey' => $normKey,
                        'wid' => $opsWallet['id'],
                        'uid' => $userId,
                        'dom' => $domain,
                        'sk' => $serviceKey,
                        'sn' => $serviceName,
                        'pid' => $providerId,
                        'psid' => $providerServiceId,
                        'pcost' => $directCost,
                        'tchg' => $directCost,
                        'mid' => $maskedId,
                        'meta' => $metaJson,
                    ]
                );

                $actor = $db->fetchOne('SELECT email, role FROM users WHERE id = :id LIMIT 1', ['id' => $userId]);
                $this->writeAudit(
                    $userId,
                    (string)($actor['email'] ?? ''),
                    (string)($actor['role'] ?? 'admin'),
                    'ADMIN_OPS_THEGREENDOME_DIRECT_DEBIT',
                    'admin_ops_transactions',
                    $opsTxId,
                    'success',
                    $reference,
                    [
                        'service_key' => $serviceKey,
                        'provider_id' => 'thegreendome',
                        'direct_provider_charge' => $directCost,
                        'ops_wallet_debited' => false,
                        'ops_wallet_balance_unchanged' => $opsBalance,
                        'thegreendome_balance_before' => $tgdBefore,
                        'thegreendome_balance_after_est' => $tgdAfter,
                        'execution_context' => 'ADMIN_INTERNAL',
                    ]
                );

                AdminOpsContext::setLastOpsTxId($opsTxId);

                return [
                    'transaction_id' => $opsTxId,
                    'reference' => $reference,
                    'balance_before' => $opsBalance,
                    'balance_after' => $opsBalance,
                    'amount' => 0.00,
                    'direct_provider_charge' => $directCost,
                    'funding_source' => 'thegreendome_wallet',
                    'ops_wallet_debited' => false,
                    'provider_wallet_balance_before' => $tgdBefore,
                    'provider_wallet_balance_after' => $tgdAfter,
                    'status' => 'successful',
                    'execution_context' => 'ADMIN_INTERNAL',
                ];
            });
        }

        return $this->db->withTransaction(function (Database $db) use (
            $userId, $amount, $category, $reference, $description, $metadata, $normKey,
            $serviceKey, $serviceName, $providerId, $providerServiceId, $costSource, $domain, $maskedId, $costSpec
        ) {
            // 1. Idempotency check
            if ($normKey !== null) {
                $existing = $db->fetchOne(
                    'SELECT * FROM admin_ops_wallet_ledger WHERE idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                    ['ikey' => $normKey]
                );
                if ($existing) {
                    if ((string)$existing['user_id'] !== $userId || abs((float)$existing['amount'] - $amount) > 0.01) {
                        throw new RuntimeException('Idempotency key conflict on Admin Operations Wallet debit.', 409);
                    }
                    AdminOpsContext::setLastOpsTxId($existing['ops_tx_id'] ?? null);
                    return [
                        'transaction_id' => $existing['ops_tx_id'] ?? $existing['id'],
                        'reference' => $existing['reference'],
                        'status' => 'successful',
                        'balance_before' => (float)$existing['balance_before'],
                        'balance_after' => (float)$existing['balance_after'],
                        'amount' => (float)$existing['amount'],
                        'duplicate' => true,
                        'execution_context' => 'ADMIN_INTERNAL',
                    ];
                }
            }

            $existingRef = $db->fetchOne(
                'SELECT * FROM admin_ops_wallet_ledger WHERE reference = :ref LIMIT 1 FOR UPDATE',
                ['ref' => $reference]
            );
            if ($existingRef) {
                AdminOpsContext::setLastOpsTxId($existingRef['ops_tx_id'] ?? null);
                return [
                    'transaction_id' => $existingRef['ops_tx_id'] ?? $existingRef['id'],
                    'reference' => $existingRef['reference'],
                    'status' => 'successful',
                    'balance_before' => (float)$existingRef['balance_before'],
                    'balance_after' => (float)$existingRef['balance_after'],
                    'amount' => (float)$existingRef['amount'],
                    'duplicate' => true,
                    'execution_context' => 'ADMIN_INTERNAL',
                ];
            }

            // 2. Lock wallet row
            $wallet = $this->getOrCreateWallet($userId, true);
            if (($wallet['status'] ?? '') !== 'active') {
                throw new RuntimeException("Admin Operations Wallet is {$wallet['status']} and cannot be debited.", 403);
            }

            $balanceBefore = round((float)$wallet['balance'], 2);
            if ($balanceBefore < $amount) {
                throw new RuntimeException(sprintf(
                    'Insufficient Admin Operations Wallet balance. Available: ₦%s, Provider Cost: ₦%s. Please request funding from a Super Admin.',
                    number_format($balanceBefore, 2),
                    number_format($amount, 2)
                ), 400);
            }

            $balanceAfter = round($balanceBefore - $amount, 2);
            $newExp = round((float)$wallet['total_expenditure'] + $amount, 2);
            $newVer = ((int)$wallet['ledger_version']) + 1;

            $opsTxId = Security::generateUuid();
            $ledgerId = Security::generateUuid();

            $db->execute(
                'UPDATE admin_ops_wallets
                 SET balance = :bal, total_expenditure = :exp, ledger_version = :ver, updated_at = NOW()
                 WHERE id = :id',
                ['bal' => $balanceAfter, 'exp' => $newExp, 'ver' => $newVer, 'id' => $wallet['id']]
            );

            $metaPayload = array_merge($metadata ?? [], ['execution_context' => 'ADMIN_INTERNAL']);
            $metaJson = json_encode($metaPayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

            // Split total debit into base provider cost + separately recorded Super Admin markup (preserved historically)
            $unitBase = round((float)($costSpec['base_provider_cost'] ?? $costSpec['unit_cost'] ?? $amount), 2);
            $unitMarkup = round((float)($costSpec['markup_amount'] ?? 0.0), 2);
            $unitTotal = round($unitBase + $unitMarkup, 2);
            $markupType = (string)($costSpec['markup_type'] ?? 'none');
            $markupRate = round((float)($costSpec['markup_rate'] ?? 0.0), 4);

            if ($unitTotal > 0 && abs($amount - $unitTotal) > 0.01) {
                // Support multi-unit batch validation proportionally without losing a single kobo
                $qty = $amount / $unitTotal;
                $recordedProviderCost = round($unitBase * $qty, 2);
                $recordedMarkupAmount = round($amount - $recordedProviderCost, 2);
            } else {
                $recordedProviderCost = $unitBase > 0 ? $unitBase : $amount;
                $recordedMarkupAmount = round(max(0.0, $amount - $recordedProviderCost), 2);
            }
            if ($recordedMarkupAmount <= 0) {
                $markupType = 'none';
                $markupRate = 0.0;
                $recordedMarkupAmount = 0.0;
                $recordedProviderCost = $amount;
            }

            $db->execute(
                'INSERT INTO admin_ops_transactions
                 (id, reference, idempotency_key, wallet_id, user_id, execution_context, domain, service_key, service_name, provider_id, provider_service_id, provider_cost, markup_type, markup_rate, markup_amount, total_charged, currency, wallet_debited, refund_amount, provider_cost_refunded, markup_refunded, company_profit_realized, cost_source, debit_ledger_id, status, masked_identifier, metadata, created_at, updated_at)
                 VALUES
                 (:id, :ref, :ikey, :wid, :uid, "ADMIN_INTERNAL", :dom, :sk, :sn, :pid, :psid, :pcost, :mtype, :mrate, :mamt, :tchg, "NGN", :deb, 0.00, 0.00, 0.00, :profit, :csrc, :lid, "pending", :mid, :meta, NOW(), NOW())',
                [
                    'id' => $opsTxId,
                    'ref' => $reference,
                    'ikey' => $normKey,
                    'wid' => $wallet['id'],
                    'uid' => $userId,
                    'dom' => $domain,
                    'sk' => $serviceKey,
                    'sn' => $serviceName,
                    'pid' => $providerId,
                    'psid' => $providerServiceId,
                    'pcost' => $recordedProviderCost,
                    'mtype' => $markupType,
                    'mrate' => $markupRate,
                    'mamt' => $recordedMarkupAmount,
                    'tchg' => $amount,
                    'deb' => $amount,
                    'profit' => $recordedMarkupAmount,
                    'csrc' => $costSource,
                    'lid' => $ledgerId,
                    'mid' => $maskedId,
                    'meta' => $metaJson,
                ]
            );

            $db->execute(
                'INSERT INTO admin_ops_wallet_ledger
                 (id, wallet_id, user_id, entry_type, amount, balance_before, balance_after, reference, idempotency_key, category, execution_context, provider_id, service_key, actor_user_id, ops_tx_id, description, metadata, created_at)
                 VALUES
                 (:id, :wid, :uid, "DEBIT", :amt, :bef, :aft, :ref, :ikey, :cat, "ADMIN_INTERNAL", :pid, :sk, :actor, :otx, :descr, :meta, NOW())',
                [
                    'id' => $ledgerId,
                    'wid' => $wallet['id'],
                    'uid' => $userId,
                    'amt' => $amount,
                    'bef' => $balanceBefore,
                    'aft' => $balanceAfter,
                    'ref' => $reference,
                    'ikey' => $normKey,
                    'cat' => $category,
                    'pid' => $providerId,
                    'sk' => $serviceKey,
                    'actor' => $userId,
                    'otx' => $opsTxId,
                    'descr' => '[ADMIN_INTERNAL] ' . $description,
                    'meta' => $metaJson,
                ]
            );

            $actor = $db->fetchOne('SELECT email, role FROM users WHERE id = :id LIMIT 1', ['id' => $userId]);
            $this->writeAudit(
                $userId,
                (string)($actor['email'] ?? ''),
                (string)($actor['role'] ?? 'admin'),
                'ADMIN_OPS_SERVICE_DEBIT',
                'admin_ops_transactions',
                $opsTxId,
                'success',
                $reference,
                [
                    'service_key' => $serviceKey,
                    'provider_id' => $providerId,
                    'provider_cost' => $amount,
                    'wallet_balance_after' => $balanceAfter,
                    'execution_context' => 'ADMIN_INTERNAL',
                ]
            );

            AdminOpsContext::setLastOpsTxId($opsTxId);

            return [
                'transaction_id' => $opsTxId,
                'reference' => $reference,
                'balance_before' => $balanceBefore,
                'balance_after' => $balanceAfter,
                'amount' => $amount,
                'status' => 'successful',
                'execution_context' => 'ADMIN_INTERNAL',
            ];
        });
    }

    /**
     * Checks if an order/refund reference belongs to an ADMIN_INTERNAL transaction.
     * Used by WalletService::attemptConfirmedRefund so even delayed webhook/poll refunds
     * ALWAYS return to the Admin Operations Wallet, NEVER a customer wallet.
     */
    public function findOpsTransactionForRefund(string $refundReference, ?array $metadata = null): ?array
    {
        $candidates = [];
        $pushWithBase = static function (string $raw) use (&$candidates): void {
            $trimmed = trim($raw);
            if ($trimmed === '') {
                return;
            }
            $candidates[] = $trimmed;
            // Strip common RFD_ / REF_ / REFUND_ prefix
            $clean = preg_replace('/^(RFD_|REF_|REFUND_)/i', '', $trimmed) ?? $trimmed;
            if ($clean !== '') {
                $candidates[] = $clean;
                // Also match parent batch transaction reference when item ref carries _001, _002, ... suffix
                if (preg_match('/^(ADDBATCH_[A-Za-z0-9_]+?)_\d{2,4}$/i', $clean, $m)) {
                    $candidates[] = $m[1];
                } elseif (preg_match('/^([A-Za-z]+_[A-Za-z0-9_]+?)_\d{2,4}$/', $clean, $m)) {
                    $candidates[] = $m[1];
                }
            }
        };

        if (is_array($metadata)) {
            foreach (['original_reference', 'payment_reference', 'reference', 'request_reference', 'order_reference'] as $k) {
                if (!empty($metadata[$k])) {
                    $pushWithBase((string)$metadata[$k]);
                }
            }
        }
        $pushWithBase($refundReference);

        $candidates = array_values(array_unique(array_filter($candidates)));
        if (empty($candidates)) {
            return null;
        }

        $placeholders = implode(', ', array_fill(0, count($candidates), '?'));
        return $this->db->fetchOne(
            "SELECT * FROM admin_ops_transactions WHERE reference IN ({$placeholders}) LIMIT 1",
            $candidates
        );
    }

    /**
     * Atomically refunds a failed ADMIN_INTERNAL transaction (single or batch item)
     * back to the Admin Operations Wallet.
     * Strictly idempotent per item refund reference, enforces total batch debit cap,
     * only marks parent status="refunded" once full debit is refunded, and never touches customer wallets.
     */
    public function refundForFailedService(
        string $opsTxId,
        float $amount,
        string $refundReference,
        string $reason,
        ?string $actorId = null
    ): array {
        $amount = round($amount, 2);
        $refundReference = trim($refundReference);
        if ($amount <= 0 || $refundReference === '') {
            return [
                'confirmed' => false,
                'already_refunded' => false,
                'blocked' => false,
                'refund_reference' => $refundReference,
                'balance_after' => null,
            ];
        }

        return $this->db->withTransaction(function (Database $db) use ($opsTxId, $amount, $refundReference, $reason, $actorId) {
            $tx = $db->fetchOne('SELECT * FROM admin_ops_transactions WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $opsTxId]);
            if (!$tx) {
                return [
                    'confirmed' => false,
                    'already_refunded' => false,
                    'blocked' => false,
                    'refund_reference' => $refundReference,
                    'balance_after' => null,
                ];
            }

            // STRICT ISOLATION: Never credit HAMBAK Operations Wallet for transactions charged directly
            // to the live TheGreenDome merchant account wallet.
            $txMetaArr = json_decode((string)($tx['metadata'] ?? '{}'), true);
            $isTgdDirectTx = (($tx['cost_source'] ?? '') === 'thegreendome_direct_wallet')
                || ((float)($tx['wallet_debited'] ?? 0) <= 0.009 && is_array($txMetaArr) && ($txMetaArr['funding_source'] ?? '') === 'thegreendome_wallet');
            if ($isTgdDirectTx) {
                if (!is_array($txMetaArr)) {
                    $txMetaArr = [];
                }
                $txMetaArr['direct_wallet_refund_note'] = $reason;
                $txMetaArr['direct_wallet_refund_ref'] = $refundReference;
                $txMetaArr['direct_wallet_refund_checked_at'] = gmdate('c');
                $db->execute(
                    'UPDATE admin_ops_transactions SET metadata = :meta, updated_at = NOW() WHERE id = :id',
                    ['meta' => json_encode($txMetaArr, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'id' => $opsTxId]
                );
                $w = $db->fetchOne('SELECT balance FROM admin_ops_wallets WHERE id = :id LIMIT 1', ['id' => $tx['wallet_id']]);
                return [
                    'confirmed' => false,
                    'already_refunded' => false,
                    'blocked' => true,
                    'direct_provider_wallet' => true,
                    'reason' => 'This transaction was charged directly to TheGreenDome account wallet (not the HAMBAK Operations Wallet). Check TheGreenDome for any provider refund.',
                    'refund_reference' => $refundReference,
                    'balance_after' => $w ? (float)$w['balance'] : null,
                    'execution_context' => 'ADMIN_INTERNAL',
                ];
            }

            // Key idempotency strictly by the specific refund item reference (NOT parent batch opsTxId)
            $idempKey = 'opsrfd:' . mb_substr($refundReference, 0, 90);

            // 1. Check whether THIS exact refund reference was already credited in the immutable ledger
            $existingItemLedger = $db->fetchOne(
                'SELECT id, amount, balance_after, reference FROM admin_ops_wallet_ledger
                 WHERE ops_tx_id = :otx AND entry_type = "REFUND"
                   AND (reference = :ref OR idempotency_key = :ikey)
                 LIMIT 1 FOR UPDATE',
                ['otx' => $opsTxId, 'ref' => $refundReference, 'ikey' => $idempKey]
            );
            if ($existingItemLedger) {
                $w = $db->fetchOne('SELECT balance FROM admin_ops_wallets WHERE id = :id LIMIT 1', ['id' => $tx['wallet_id']]);
                return [
                    'confirmed' => true,
                    'already_refunded' => true,
                    'blocked' => false,
                    'ledger_id' => $existingItemLedger['id'],
                    'refund_reference' => (string)$existingItemLedger['reference'],
                    'amount' => (float)$existingItemLedger['amount'],
                    'balance_after' => $w ? (float)$w['balance'] : (float)$existingItemLedger['balance_after'],
                    'execution_context' => 'ADMIN_INTERNAL',
                ];
            }

            // 2. Enforce parent debit cap — NEVER exceed wallet_debited, and NEVER claim confirmed if capped with no credit!
            $totalDebited = round((float)$tx['wallet_debited'], 2);
            $alreadyRefundedTotal = round((float)$tx['refund_amount'], 2);
            $refundableMax = round($totalDebited - $alreadyRefundedTotal, 2);
            if ($refundableMax <= 0.009) {
                $w = $db->fetchOne('SELECT balance FROM admin_ops_wallets WHERE id = :id LIMIT 1', ['id' => $tx['wallet_id']]);
                return [
                    'confirmed' => false,
                    'already_refunded' => false,
                    'blocked' => true,
                    'reason' => 'Parent transaction refund cap already reached with no ledger credit for this item reference.',
                    'refund_reference' => $refundReference,
                    'balance_after' => $w ? (float)$w['balance'] : null,
                    'execution_context' => 'ADMIN_INTERNAL',
                ];
            }

            $actualRefund = round(min($amount, $refundableMax), 2);
            if ($actualRefund <= 0) {
                return [
                    'confirmed' => false,
                    'already_refunded' => false,
                    'blocked' => true,
                    'reason' => 'Calculated refund amount is zero.',
                    'refund_reference' => $refundReference,
                    'balance_after' => null,
                    'execution_context' => 'ADMIN_INTERNAL',
                ];
            }

            $wallet = $db->fetchOne('SELECT * FROM admin_ops_wallets WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $tx['wallet_id']]);
            if (!$wallet) {
                throw new RuntimeException('Admin Operations Wallet not found for refund.');
            }

            $before = round((float)$wallet['balance'], 2);
            $after = round($before + $actualRefund, 2);
            $newRefundedTotal = round((float)$wallet['total_refunded'] + $actualRefund, 2);
            $newVer = ((int)$wallet['ledger_version']) + 1;

            $db->execute(
                'UPDATE admin_ops_wallets
                 SET balance = :bal, total_refunded = :rfd, ledger_version = :ver, updated_at = NOW()
                 WHERE id = :id',
                ['bal' => $after, 'rfd' => $newRefundedTotal, 'ver' => $newVer, 'id' => $wallet['id']]
            );

            $ledgerId = Security::generateUuid();
            $db->execute(
                'INSERT INTO admin_ops_wallet_ledger
                 (id, wallet_id, user_id, entry_type, amount, balance_before, balance_after, reference, idempotency_key, category, execution_context, provider_id, service_key, actor_user_id, ops_tx_id, description, metadata, created_at)
                 VALUES
                 (:id, :wid, :uid, "REFUND", :amt, :bef, :aft, :ref, :ikey, "service_refund", "ADMIN_INTERNAL", :pid, :sk, :actor, :otx, :descr, :meta, NOW())',
                [
                    'id' => $ledgerId,
                    'wid' => $wallet['id'],
                    'uid' => $tx['user_id'],
                    'amt' => $actualRefund,
                    'bef' => $before,
                    'aft' => $after,
                    'ref' => $refundReference,
                    'ikey' => $idempKey,
                    'pid' => $tx['provider_id'],
                    'sk' => $tx['service_key'],
                    'actor' => $actorId ?? $tx['user_id'],
                    'otx' => $opsTxId,
                    'descr' => '[ADMIN_INTERNAL REFUND] ' . $reason,
                    'meta' => json_encode(['original_reference' => $tx['reference'], 'item_refund_reference' => $refundReference, 'reason' => $reason]),
                ]
            );

            // Confirm ledger row persisted before marking transaction or returning confirmed=true
            $verifyLedger = $db->fetchOne(
                'SELECT id FROM admin_ops_wallet_ledger WHERE id = :id AND ops_tx_id = :otx LIMIT 1',
                ['id' => $ledgerId, 'otx' => $opsTxId]
            );
            if (!$verifyLedger) {
                throw new RuntimeException('Failed to confirm immutable Admin Operations Wallet refund ledger entry.');
            }

            $totalDebitedSafe = max(0.01, $totalDebited);
            $newTotalRefunded = round($alreadyRefundedTotal + $actualRefund, 2);
            $origMarkup = round((float)($tx['markup_amount'] ?? 0.0), 2);
            $origProviderCost = round((float)($tx['provider_cost'] ?? $totalDebitedSafe), 2);
            $refundRatio = min(1.0, $newTotalRefunded / $totalDebitedSafe);
            $markupRefundedTotal = round($origMarkup * $refundRatio, 2);
            $providerRefundedTotal = round(min($origProviderCost, max(0.0, $newTotalRefunded - $markupRefundedTotal)), 2);
            $remainingProfit = round(max(0.0, $origMarkup - $markupRefundedTotal), 2);
            $isFullyRefunded = ($newTotalRefunded >= $totalDebited - 0.009);
            $nextStatus = $isFullyRefunded ? 'refunded' : ((string)($tx['status'] ?? 'pending') === 'refunded' ? 'pending' : (string)($tx['status'] ?? 'pending'));

            $db->execute(
                'UPDATE admin_ops_transactions
                 SET refund_amount = :rfd,
                     provider_cost_refunded = :pcr,
                     markup_refunded = :mr,
                     company_profit_realized = :prof,
                     refund_ledger_id = :lid,
                     status = :st,
                     updated_at = NOW()
                 WHERE id = :id',
                [
                    'rfd' => $newTotalRefunded,
                    'pcr' => $providerRefundedTotal,
                    'mr' => $markupRefundedTotal,
                    'prof' => $remainingProfit,
                    'lid' => $ledgerId,
                    'st' => $nextStatus,
                    'id' => $opsTxId,
                ]
            );

            $this->writeAudit(
                $actorId ?? (string)$tx['user_id'],
                '',
                'system',
                'ADMIN_OPS_SERVICE_REFUND',
                'admin_ops_transactions',
                $opsTxId,
                'success',
                $refundReference,
                ['amount' => $actualRefund, 'balance_after' => $after, 'fully_refunded' => $isFullyRefunded, 'total_refunded_on_tx' => $newTotalRefunded, 'reason' => $reason]
            );

            return [
                'confirmed' => true,
                'already_refunded' => false,
                'blocked' => false,
                'ledger_id' => $ledgerId,
                'refund_reference' => $refundReference,
                'balance_after' => $after,
                'amount' => $actualRefund,
                'fully_refunded' => $isFullyRefunded,
                'execution_context' => 'ADMIN_INTERNAL',
            ];
        });
    }

    /**
     * Marks an admin_ops_transactions row completed/failed/processing and records provider actual cost when returned.
     */
    public function updateTransactionOutcome(string $opsTxId, string $status, ?float $actualProviderCost = null, ?string $orderTable = null, ?string $orderId = null): void
    {
        $allowed = ['pending', 'processing', 'completed', 'failed', 'refunded'];
        if (!in_array($status, $allowed, true)) {
            $status = 'pending';
        }
        $sets = ['status = :st', 'updated_at = NOW()'];
        $params = ['st' => $status, 'id' => $opsTxId];
        if ($actualProviderCost !== null && $actualProviderCost > 0) {
            $sets[] = 'actual_provider_cost = :ac';
            $params['ac'] = round($actualProviderCost, 2);
        }
        if ($orderTable !== null) {
            $sets[] = 'customer_order_table = :ot';
            $params['ot'] = $orderTable;
        }
        if ($orderId !== null) {
            $sets[] = 'customer_order_id = :oi';
            $params['oi'] = $orderId;
        }
        $this->db->execute('UPDATE admin_ops_transactions SET ' . implode(', ', $sets) . ' WHERE id = :id', $params);
        try {
            GlobalServiceActivityService::recordOrderSnapshot('admin_ops_transactions', $opsTxId);
        } catch (Throwable) {
        }
    }

    /**
     * Rolls up child modification_requests statuses onto their parent admin_ops_transactions row.
     * Strictly status + metadata only — never credits, debits, or mutates wallet balances/amounts.
     */
    public function syncParentStatusForReference(string $orderPaymentReference): ?string
    {
        $ref = trim($orderPaymentReference);
        if ($ref === '') {
            return null;
        }
        $tx = $this->findOpsTransactionForRefund($ref);
        if (!$tx) {
            return null;
        }
        $baseRef = trim((string)($tx['reference'] ?? ''));
        if ($baseRef === '') {
            return null;
        }

        $stats = $this->db->fetchOne(
            'SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS completed_cnt,
                SUM(CASE WHEN status = "refunded" THEN 1 ELSE 0 END) AS refunded_cnt,
                SUM(CASE WHEN status IN ("failed", "rejected", "cancelled") THEN 1 ELSE 0 END) AS failed_cnt,
                SUM(CASE WHEN status IN ("pending", "processing", "under_review", "assigned", "query_required") THEN 1 ELSE 0 END) AS active_cnt
             FROM modification_requests
             WHERE payment_reference = :exact_ref
                OR (payment_reference LIKE :like_prefix AND payment_reference REGEXP :batch_regex)',
            [
                'exact_ref' => $baseRef,
                'like_prefix' => $baseRef . '_%',
                'batch_regex' => '^' . preg_quote($baseRef, '/') . '_[0-9]{2,4}$',
            ]
        );

        $total = (int)($stats['total'] ?? 0);
        if ($total <= 0) {
            return null;
        }

        $completedCnt = (int)($stats['completed_cnt'] ?? 0);
        $refundedCnt = (int)($stats['refunded_cnt'] ?? 0);
        $failedCnt = (int)($stats['failed_cnt'] ?? 0);
        $activeCnt = (int)($stats['active_cnt'] ?? 0);
        $totalDebited = round((float)($tx['wallet_debited'] ?? 0), 2);
        $refundAmt = round((float)($tx['refund_amount'] ?? 0), 2);

        if ($activeCnt === 0) {
            if ($completedCnt === $total) {
                $derivedStatus = 'completed';
            } elseif ($refundedCnt === $total || ($totalDebited > 0.009 && $refundAmt >= $totalDebited - 0.009)) {
                $derivedStatus = 'refunded';
            } elseif ($failedCnt === $total) {
                $derivedStatus = 'failed';
            } elseif ($completedCnt > 0) {
                $derivedStatus = 'completed';
            } elseif ($refundedCnt > 0) {
                $derivedStatus = 'refunded';
            } else {
                $derivedStatus = 'failed';
            }
        } elseif (($completedCnt + $refundedCnt + $failedCnt) > 0) {
            $derivedStatus = 'processing';
        } else {
            $derivedStatus = 'pending';
        }

        $meta = json_decode((string)($tx['metadata'] ?? '{}'), true);
        if (!is_array($meta)) {
            $meta = [];
        }
        $batchSummary = [
            'total' => $total,
            'completed' => $completedCnt,
            'refunded' => $refundedCnt,
            'failed' => $failedCnt,
            'pending' => $activeCnt,
        ];
        $prevSummary = is_array($meta['batch_summary'] ?? null) ? $meta['batch_summary'] : null;
        $prevStatus = (string)($tx['status'] ?? 'pending');

        if ($derivedStatus !== $prevStatus || $prevSummary !== $batchSummary) {
            $meta['batch_summary'] = $batchSummary;
            $meta['status_synced_at'] = gmdate('c');
            $this->db->execute(
                'UPDATE admin_ops_transactions
                 SET status = :st, metadata = :meta, updated_at = NOW()
                 WHERE id = :id',
                [
                    'st' => $derivedStatus,
                    'meta' => json_encode($meta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                    'id' => $tx['id'],
                ]
            );
        }

        return $derivedStatus;
    }

    /**
     * Synchronizes an admin_ops_transactions row linked to a verification_records row
     * by payment reference. Strictly status + cost/link metadata only — never mutates wallet balances.
     */
    public function syncVerificationOpsStatus(
        string $reference,
        string $status,
        ?float $actualProviderCost = null,
        ?string $recordId = null
    ): ?string {
        $ref = trim($reference);
        if ($ref === '') {
            return null;
        }
        $tx = $this->findOpsTransactionForRefund($ref);
        if (!$tx) {
            return null;
        }
        $allowed = ['pending', 'processing', 'completed', 'failed', 'refunded'];
        $target = in_array(strtolower($status), $allowed, true) ? strtolower($status) : 'pending';
        $prev = strtolower((string)($tx['status'] ?? 'pending'));
        // Never regress a terminal completed/refunded transaction back to pending/processing
        if (in_array($prev, ['completed', 'refunded'], true) && in_array($target, ['pending', 'processing'], true)) {
            return $prev;
        }
        $this->updateTransactionOutcome(
            (string)$tx['id'],
            $target,
            $actualProviderCost,
            $recordId !== null ? 'verification_records' : null,
            $recordId
        );
        return $target;
    }

    /**
     * Creates a manual funding request (always starts PENDING — never credits balance directly).
     */
    public function createFundingRequest(array $adminUser, float $amount, string $reason, ?string $idempotencyKey = null): array
    {
        if (!self::isAuthorizedOpsRole($adminUser)) {
            throw new RuntimeException('Only authorized administrators may request operations wallet funding.', 403);
        }
        $amount = round($amount, 2);
        if ($amount <= 0 || $amount > 100000000) {
            throw new RuntimeException('Funding amount must be greater than ₦0 and within valid bounds.', 422);
        }
        $cleanReason = trim($reason);
        if (mb_strlen($cleanReason) < 5) {
            throw new RuntimeException('Please provide a clear reason (at least 5 characters) for requesting operations funding.', 422);
        }

        $wallet = $this->getOrCreateWallet((string)$adminUser['id'], false);
        $normKey = ($idempotencyKey !== null && trim($idempotencyKey) !== '') ? mb_substr('reqfund:' . trim($idempotencyKey), 0, 100) : null;

        if ($normKey !== null) {
            $existing = $this->db->fetchOne('SELECT * FROM admin_ops_funding_requests WHERE idempotency_key = :ik LIMIT 1', ['ik' => $normKey]);
            if ($existing) {
                return $existing;
            }
        }

        $id = Security::generateUuid();
        $reqRef = 'OPSFUND-' . date('YmdHis') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $this->db->execute(
            'INSERT INTO admin_ops_funding_requests
             (id, request_reference, wallet_id, requested_by, amount, currency, reason, status, idempotency_key, created_at, updated_at)
             VALUES
             (:id, :ref, :wid, :uid, :amt, "NGN", :reason, "PENDING", :ikey, NOW(), NOW())',
            [
                'id' => $id,
                'ref' => $reqRef,
                'wid' => $wallet['id'],
                'uid' => $adminUser['id'],
                'amt' => $amount,
                'reason' => $cleanReason,
                'ikey' => $normKey,
            ]
        );

        $this->writeAudit(
            (string)$adminUser['id'],
            (string)($adminUser['email'] ?? ''),
            (string)($adminUser['role'] ?? 'admin'),
            'ADMIN_OPS_FUNDING_REQUESTED',
            'admin_ops_funding_requests',
            $id,
            'success',
            $reqRef,
            ['amount' => $amount, 'reason' => $cleanReason, 'wallet_id' => $wallet['id']]
        );

        return $this->db->fetchOne('SELECT * FROM admin_ops_funding_requests WHERE id = :id LIMIT 1', ['id' => $id]) ?? [];
    }

    /**
     * Super Admin approval: enforces non-self-approval, PENDING-only, confirmed funding source & reference,
     * and credits the Admin Operations Wallet exactly once inside an ACID transaction.
     */
    public function approveFundingRequest(string $requestId, array $superAdmin, string $fundingSource, string $fundingReference): array
    {
        if (!self::isSuperAdmin($superAdmin)) {
            throw new RuntimeException('Only a Super Admin can approve Operations Wallet funding requests.', 403);
        }
        $cleanSource = trim($fundingSource);
        $cleanRef = trim($fundingReference);
        if (mb_strlen($cleanSource) < 3) {
            throw new RuntimeException('Confirmed funding source (e.g., GTBank Treasury Transfer, Cash Vault) is required.', 422);
        }
        if (mb_strlen($cleanRef) < 4) {
            throw new RuntimeException('Confirmed external funding reference / receipt number is required.', 422);
        }

        return $this->db->withTransaction(function (Database $db) use ($requestId, $superAdmin, $cleanSource, $cleanRef) {
            $req = $db->fetchOne('SELECT * FROM admin_ops_funding_requests WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $requestId]);
            if (!$req) {
                throw new RuntimeException('Funding request not found.', 404);
            }
            if ((string)$req['requested_by'] === (string)$superAdmin['id']) {
                throw new RuntimeException('Security violation: An administrator cannot approve their own funding request.', 403);
            }
            if ((string)$req['status'] !== 'PENDING') {
                throw new RuntimeException("Funding request has already been {$req['status']} and cannot be approved again.", 409);
            }

            $amount = round((float)$req['amount'], 2);
            if ($amount <= 0) {
                throw new RuntimeException('Invalid funding request amount.', 422);
            }

            $wallet = $db->fetchOne('SELECT * FROM admin_ops_wallets WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $req['wallet_id']]);
            if (!$wallet) {
                throw new RuntimeException('Target Admin Operations Wallet not found.', 404);
            }

            $before = round((float)$wallet['balance'], 2);
            $after = round($before + $amount, 2);
            $newFunded = round((float)$wallet['total_approved_funding'] + $amount, 2);
            $newVer = ((int)$wallet['ledger_version']) + 1;

            $ledgerId = Security::generateUuid();
            $ledgerRef = 'OPSCR-' . $req['request_reference'];
            $idempKey = 'opsfund:' . $requestId;

            $db->execute(
                'UPDATE admin_ops_wallets
                 SET balance = :bal, total_approved_funding = :funded, ledger_version = :ver, updated_at = NOW()
                 WHERE id = :id',
                ['bal' => $after, 'funded' => $newFunded, 'ver' => $newVer, 'id' => $wallet['id']]
            );

            $db->execute(
                'INSERT INTO admin_ops_wallet_ledger
                 (id, wallet_id, user_id, entry_type, amount, balance_before, balance_after, reference, idempotency_key, category, execution_context, actor_user_id, funding_request_id, description, metadata, created_at)
                 VALUES
                 (:id, :wid, :uid, "CREDIT", :amt, :bef, :aft, :ref, :ikey, "approved_funding", "ADMIN_INTERNAL", :actor, :frid, :descr, :meta, NOW())',
                [
                    'id' => $ledgerId,
                    'wid' => $wallet['id'],
                    'uid' => $req['requested_by'],
                    'amt' => $amount,
                    'bef' => $before,
                    'aft' => $after,
                    'ref' => $ledgerRef,
                    'ikey' => $idempKey,
                    'actor' => $superAdmin['id'],
                    'frid' => $requestId,
                    'descr' => "Approved Ops Funding ({$cleanSource} / Ref: {$cleanRef})",
                    'meta' => json_encode([
                        'funding_source' => $cleanSource,
                        'funding_reference' => $cleanRef,
                        'request_reference' => $req['request_reference'],
                        'requested_by' => $req['requested_by'],
                        'approved_by' => $superAdmin['id'],
                        'reason' => $req['reason'],
                    ]),
                ]
            );

            $db->execute(
                'UPDATE admin_ops_funding_requests
                 SET status = "APPROVED", approved_by = :aby, funding_source = :src, funding_reference = :fref,
                     credited_ledger_id = :lid, reviewed_at = NOW(), updated_at = NOW()
                 WHERE id = :id',
                [
                    'aby' => $superAdmin['id'],
                    'src' => $cleanSource,
                    'fref' => $cleanRef,
                    'lid' => $ledgerId,
                    'id' => $requestId,
                ]
            );

            $this->writeAudit(
                (string)$superAdmin['id'],
                (string)($superAdmin['email'] ?? ''),
                'superadmin',
                'ADMIN_OPS_FUNDING_APPROVED',
                'admin_ops_funding_requests',
                $requestId,
                'success',
                (string)$req['request_reference'],
                [
                    'requested_by' => $req['requested_by'],
                    'amount' => $amount,
                    'funding_source' => $cleanSource,
                    'funding_reference' => $cleanRef,
                    'wallet_balance_before' => $before,
                    'wallet_balance_after' => $after,
                ]
            );

            return [
                'request' => $db->fetchOne('SELECT * FROM admin_ops_funding_requests WHERE id = :id LIMIT 1', ['id' => $requestId]),
                'wallet_balance_after' => $after,
                'ledger_id' => $ledgerId,
                'ledger_reference' => $ledgerRef,
            ];
        });
    }

    /**
     * Super Admin rejection: requires clear reason, PENDING-only, non-self-review, never credits wallet.
     */
    public function rejectFundingRequest(string $requestId, array $superAdmin, string $rejectionReason): array
    {
        if (!self::isSuperAdmin($superAdmin)) {
            throw new RuntimeException('Only a Super Admin can reject Operations Wallet funding requests.', 403);
        }
        $cleanReason = trim($rejectionReason);
        if (mb_strlen($cleanReason) < 4) {
            throw new RuntimeException('A rejection reason (at least 4 characters) is required.', 422);
        }

        return $this->db->withTransaction(function (Database $db) use ($requestId, $superAdmin, $cleanReason) {
            $req = $db->fetchOne('SELECT * FROM admin_ops_funding_requests WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $requestId]);
            if (!$req) {
                throw new RuntimeException('Funding request not found.', 404);
            }
            if ((string)$req['requested_by'] === (string)$superAdmin['id']) {
                throw new RuntimeException('Security violation: An administrator cannot review their own funding request.', 403);
            }
            if ((string)$req['status'] !== 'PENDING') {
                throw new RuntimeException("Funding request has already been {$req['status']}.", 409);
            }

            $db->execute(
                'UPDATE admin_ops_funding_requests
                 SET status = "REJECTED", rejected_by = :rby, rejection_reason = :rr, reviewed_at = NOW(), updated_at = NOW()
                 WHERE id = :id',
                ['rby' => $superAdmin['id'], 'rr' => $cleanReason, 'id' => $requestId]
            );

            $this->writeAudit(
                (string)$superAdmin['id'],
                (string)($superAdmin['email'] ?? ''),
                'superadmin',
                'ADMIN_OPS_FUNDING_REJECTED',
                'admin_ops_funding_requests',
                $requestId,
                'success',
                (string)$req['request_reference'],
                ['requested_by' => $req['requested_by'], 'amount' => (float)$req['amount'], 'reason' => $cleanReason]
            );

            return ['request' => $db->fetchOne('SELECT * FROM admin_ops_funding_requests WHERE id = :id LIMIT 1', ['id' => $requestId])];
        });
    }

    public function listFundingRequests(array $viewer, array $filters = []): array
    {
        $isSuper = self::isSuperAdmin($viewer);
        $where = [];
        $params = [];

        if (!$isSuper) {
            $where[] = 'fr.requested_by = :uid';
            $params['uid'] = $viewer['id'];
        } elseif (!empty($filters['admin_id'])) {
            $where[] = 'fr.requested_by = :aid';
            $params['aid'] = (string)$filters['admin_id'];
        }
        if (!empty($filters['status']) && in_array(strtoupper((string)$filters['status']), ['PENDING', 'APPROVED', 'REJECTED'], true)) {
            $where[] = 'fr.status = :st';
            $params['st'] = strtoupper((string)$filters['status']);
        }
        if (!empty($filters['start_date'])) {
            $where[] = 'fr.created_at >= :sd';
            $params['sd'] = $filters['start_date'] . ' 00:00:00';
        }
        if (!empty($filters['end_date'])) {
            $where[] = 'fr.created_at <= :ed';
            $params['ed'] = $filters['end_date'] . ' 23:59:59';
        }

        $sql = 'SELECT fr.*,
                       req_u.full_name AS requester_name, req_u.email AS requester_email, req_u.role AS requester_role,
                       app_u.full_name AS approver_name, app_u.email AS approver_email,
                       rej_u.full_name AS rejector_name, rej_u.email AS rejector_email,
                       w.wallet_code
                FROM admin_ops_funding_requests fr
                LEFT JOIN users req_u ON req_u.id = fr.requested_by
                LEFT JOIN users app_u ON app_u.id = fr.approved_by
                LEFT JOIN users rej_u ON rej_u.id = fr.rejected_by
                LEFT JOIN admin_ops_wallets w ON w.id = fr.wallet_id';
        if (!empty($where)) {
            $sql .= ' WHERE ' . implode(' AND ', $where);
        }
        $sql .= ' ORDER BY fr.created_at DESC LIMIT 300';

        $rows = $this->db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['amount'] = (float)$r['amount'];
        }
        return $rows;
    }

    public function listWalletLedger(array $viewer, array $filters = []): array
    {
        $isSuper = self::isSuperAdmin($viewer);
        $where = [];
        $params = [];

        if (!$isSuper) {
            $where[] = 'l.user_id = :uid';
            $params['uid'] = $viewer['id'];
        } elseif (!empty($filters['admin_id'])) {
            $where[] = 'l.user_id = :aid';
            $params['aid'] = (string)$filters['admin_id'];
        }
        if (!empty($filters['entry_type']) && in_array(strtoupper((string)$filters['entry_type']), ['CREDIT', 'DEBIT', 'REFUND', 'ADJUSTMENT'], true)) {
            $where[] = 'l.entry_type = :et';
            $params['et'] = strtoupper((string)$filters['entry_type']);
        }
        if (!empty($filters['service_key'])) {
            $where[] = 'l.service_key = :sk';
            $params['sk'] = (string)$filters['service_key'];
        }
        if (!empty($filters['start_date'])) {
            $where[] = 'l.created_at >= :sd';
            $params['sd'] = $filters['start_date'] . ' 00:00:00';
        }
        if (!empty($filters['end_date'])) {
            $where[] = 'l.created_at <= :ed';
            $params['ed'] = $filters['end_date'] . ' 23:59:59';
        }

        $sql = 'SELECT l.*, u.full_name AS admin_name, u.email AS admin_email, w.wallet_code
                FROM admin_ops_wallet_ledger l
                LEFT JOIN users u ON u.id = l.user_id
                LEFT JOIN admin_ops_wallets w ON w.id = l.wallet_id';
        if (!empty($where)) {
            $sql .= ' WHERE ' . implode(' AND ', $where);
        }
        $sql .= ' ORDER BY l.created_at DESC LIMIT 500';

        $rows = $this->db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['amount'] = (float)$r['amount'];
            $r['balance_before'] = (float)$r['balance_before'];
            $r['balance_after'] = (float)$r['balance_after'];
        }
        return $rows;
    }

    public function listTransactions(array $viewer, array $filters = []): array
    {
        $isSuper = self::isSuperAdmin($viewer);
        $where = [];
        $params = [];

        if (!$isSuper) {
            $where[] = 't.user_id = :uid';
            $params['uid'] = $viewer['id'];
        } elseif (!empty($filters['admin_id'])) {
            $where[] = 't.user_id = :aid';
            $params['aid'] = (string)$filters['admin_id'];
        }
        if (!empty($filters['service_key'])) {
            $where[] = 't.service_key = :sk';
            $params['sk'] = (string)$filters['service_key'];
        }
        if (!empty($filters['status'])) {
            $where[] = 't.status = :st';
            $params['st'] = strtolower((string)$filters['status']);
        }
        if (!empty($filters['start_date'])) {
            $where[] = 't.created_at >= :sd';
            $params['sd'] = $filters['start_date'] . ' 00:00:00';
        }
        if (!empty($filters['end_date'])) {
            $where[] = 't.created_at <= :ed';
            $params['ed'] = $filters['end_date'] . ' 23:59:59';
        }

        $sql = 'SELECT t.*, u.full_name AS admin_name, u.email AS admin_email, w.wallet_code
                FROM admin_ops_transactions t
                LEFT JOIN users u ON u.id = t.user_id
                LEFT JOIN admin_ops_wallets w ON w.id = t.wallet_id';
        if (!empty($where)) {
            $sql .= ' WHERE ' . implode(' AND ', $where);
        }
        $sql .= ' ORDER BY t.created_at DESC LIMIT 500';

        $rows = $this->db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $r['provider_cost'] = $isSuper ? (float)$r['provider_cost'] : (float)$r['wallet_debited'];
            $r['actual_provider_cost'] = $isSuper ? ($r['actual_provider_cost'] !== null ? (float)$r['actual_provider_cost'] : null) : null;
            $r['wallet_debited'] = (float)$r['wallet_debited'];
            $r['refund_amount'] = (float)$r['refund_amount'];
            if ($isSuper) {
                $r['markup_amount'] = (float)($r['markup_amount'] ?? 0);
                $r['markup_rate'] = (float)($r['markup_rate'] ?? 0);
                $r['total_charged'] = (float)($r['total_charged'] ?? $r['wallet_debited']);
                $r['provider_cost_refunded'] = (float)($r['provider_cost_refunded'] ?? 0);
                $r['markup_refunded'] = (float)($r['markup_refunded'] ?? 0);
                $r['company_profit_realized'] = (float)($r['company_profit_realized'] ?? 0);
            } else {
                // Strictly hide company markup & profit metadata from standard admins
                unset(
                    $r['markup_type'],
                    $r['markup_rate'],
                    $r['markup_amount'],
                    $r['total_charged'],
                    $r['provider_cost_refunded'],
                    $r['markup_refunded'],
                    $r['company_profit_realized']
                );
            }
        }
        return $rows;
    }

    /**
     * Super Admin 13-metric Operations Accounting report with mathematical ledger reconciliation.
     */
    public function getAccountingReport(array $filters = []): array
    {
        $fWhere = [];
        $fParams = [];
        $lWhere = [];
        $lParams = [];
        $tWhere = [];
        $tParams = [];

        if (!empty($filters['start_date'])) {
            $sd = $filters['start_date'] . ' 00:00:00';
            $fWhere[] = 'created_at >= :sd'; $fParams['sd'] = $sd;
            $lWhere[] = 'created_at >= :sd'; $lParams['sd'] = $sd;
            $tWhere[] = 'created_at >= :sd'; $tParams['sd'] = $sd;
        }
        if (!empty($filters['end_date'])) {
            $ed = $filters['end_date'] . ' 23:59:59';
            $fWhere[] = 'created_at <= :ed'; $fParams['ed'] = $ed;
            $lWhere[] = 'created_at <= :ed'; $lParams['ed'] = $ed;
            $tWhere[] = 'created_at <= :ed'; $tParams['ed'] = $ed;
        }
        if (!empty($filters['admin_id'])) {
            $aid = (string)$filters['admin_id'];
            $fWhere[] = 'requested_by = :aid'; $fParams['aid'] = $aid;
            $lWhere[] = 'user_id = :aid'; $lParams['aid'] = $aid;
            $tWhere[] = 'user_id = :aid'; $tParams['aid'] = $aid;
        }
        if (!empty($filters['service_key'])) {
            $sk = (string)$filters['service_key'];
            $lWhere[] = 'service_key = :sk'; $lParams['sk'] = $sk;
            $tWhere[] = 'service_key = :sk'; $tParams['sk'] = $sk;
        }

        $fClause = $fWhere ? (' WHERE ' . implode(' AND ', $fWhere)) : '';
        $lClause = $lWhere ? (' WHERE ' . implode(' AND ', $lWhere)) : '';
        $tClause = $tWhere ? (' WHERE ' . implode(' AND ', $tWhere)) : '';

        $fundStats = $this->db->fetchOne(
            "SELECT
                COUNT(*) AS total_requests,
                SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) AS approved_count,
                COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN amount ELSE 0 END), 0) AS approved_amount,
                SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count,
                COALESCE(SUM(CASE WHEN status = 'REJECTED' THEN amount ELSE 0 END), 0) AS rejected_amount,
                SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending_count,
                COALESCE(SUM(CASE WHEN status = 'PENDING' THEN amount ELSE 0 END), 0) AS pending_amount
             FROM admin_ops_funding_requests{$fClause}",
            $fParams
        );

        $ledgerStats = $this->db->fetchOne(
            "SELECT
                COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0) AS total_credits,
                COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0) AS total_debits,
                COALESCE(SUM(CASE WHEN entry_type = 'REFUND' THEN amount ELSE 0 END), 0) AS total_refunds,
                COALESCE(SUM(CASE WHEN entry_type = 'ADJUSTMENT' THEN amount ELSE 0 END), 0) AS total_adjustments
             FROM admin_ops_wallet_ledger{$lClause}",
            $lParams
        );

        $txStats = $this->db->fetchOne(
            "SELECT
                COUNT(*) AS total_tx,
                SUM(CASE WHEN status = 'completed' AND (service_key LIKE 'nin_%' OR service_key LIKE 'phone_%' OR service_key LIKE 'demo_%' OR service_key LIKE 'vnin_%' OR service_key IN ('ipe_clearance','npc_attestation','modification_clearance')) THEN 1 ELSE 0 END) AS successful_nin_count,
                SUM(CASE WHEN status = 'completed' AND service_key LIKE 'bvn_%' THEN 1 ELSE 0 END) AS successful_bvn_count,
                SUM(CASE WHEN status IN ('failed','refunded') THEN 1 ELSE 0 END) AS failed_tx_count,
                SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) AS refunded_tx_count,
                COALESCE(SUM(refund_amount), 0) AS total_refund_amount,
                COALESCE(SUM(provider_cost), 0) AS gross_provider_costs,
                COALESCE(SUM(markup_amount), 0) AS total_company_markup,
                COALESCE(SUM(provider_cost_refunded), 0) AS total_provider_cost_refunded,
                COALESCE(SUM(markup_refunded), 0) AS total_markup_refunded,
                COALESCE(SUM(company_profit_realized), 0) AS realized_company_profit,
                COALESCE(SUM(CASE WHEN status NOT IN ('failed','refunded') THEN COALESCE(actual_provider_cost, provider_cost) ELSE 0 END), 0) AS actual_provider_expenditure,
                SUM(CASE WHEN cost_source = 'thegreendome_direct_wallet' THEN 1 ELSE 0 END) AS thegreendome_direct_transactions,
                COALESCE(SUM(CASE WHEN cost_source = 'thegreendome_direct_wallet' AND status NOT IN ('failed','refunded') THEN COALESCE(actual_provider_cost, provider_cost) ELSE 0 END), 0) AS thegreendome_direct_spend
             FROM admin_ops_transactions{$tClause}",
            $tParams
        );

        $serviceBreakdown = $this->db->fetchAll(
            "SELECT
                service_key,
                COALESCE(MAX(service_name), service_key) AS service_name,
                provider_id,
                COUNT(*) AS tx_count,
                SUM(CASE WHEN status IN ('failed','refunded') THEN 1 ELSE 0 END) AS failed_or_refunded,
                COALESCE(SUM(provider_cost), 0) AS provider_costs,
                COALESCE(SUM(markup_amount), 0) AS company_markup,
                COALESCE(SUM(wallet_debited), 0) AS wallet_debited,
                COALESCE(SUM(refund_amount), 0) AS refund_total,
                COALESCE(SUM(company_profit_realized), 0) AS realized_profit
             FROM admin_ops_transactions{$tClause}
             GROUP BY service_key, provider_id
             ORDER BY wallet_debited DESC, tx_count DESC",
            $tParams
        );

        $wallets = $this->db->fetchAll(
            'SELECT w.*, u.full_name, u.email, u.role
             FROM admin_ops_wallets w
             LEFT JOIN users u ON u.id = w.user_id
             ORDER BY w.balance DESC, u.full_name ASC'
        );
        $totalBalances = 0.0;
        foreach ($wallets as &$w) {
            $w['balance'] = (float)$w['balance'];
            $w['total_approved_funding'] = (float)$w['total_approved_funding'];
            $w['total_expenditure'] = (float)$w['total_expenditure'];
            $w['total_refunded'] = (float)$w['total_refunded'];
            $totalBalances += $w['balance'];
        }

        // All-time global reconciliation check (independent of date filters)
        $globalLedger = $this->db->fetchOne(
            "SELECT
                COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0) AS credits,
                COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0) AS debits,
                COALESCE(SUM(CASE WHEN entry_type = 'REFUND' THEN amount ELSE 0 END), 0) AS refunds
             FROM admin_ops_wallet_ledger"
        );
        $globalWalletSum = (float)($this->db->fetchOne('SELECT COALESCE(SUM(balance), 0) AS s FROM admin_ops_wallets')['s'] ?? 0);
        $expectedGlobalBalance = round((float)($globalLedger['credits'] ?? 0) - (float)($globalLedger['debits'] ?? 0) + (float)($globalLedger['refunds'] ?? 0), 2);
        $variance = round($globalWalletSum - $expectedGlobalBalance, 2);

        $perAdmin = $this->db->fetchAll(
            'SELECT
                u.id AS user_id, u.full_name, u.email, u.role,
                w.wallet_code, COALESCE(w.balance, 0) AS balance,
                COALESCE(w.total_approved_funding, 0) AS total_approved_funding,
                COALESCE(w.total_expenditure, 0) AS total_expenditure,
                COALESCE(w.total_refunded, 0) AS total_refunded,
                (SELECT COUNT(*) FROM admin_ops_transactions t WHERE t.user_id = u.id) AS tx_count,
                (SELECT COUNT(*) FROM admin_ops_transactions t WHERE t.user_id = u.id AND t.status = "completed") AS completed_count,
                (SELECT COALESCE(SUM(t.company_profit_realized), 0) FROM admin_ops_transactions t WHERE t.user_id = u.id) AS realized_profit
             FROM admin_ops_wallets w
             JOIN users u ON u.id = w.user_id
             ORDER BY w.total_expenditure DESC, u.full_name ASC'
        );

        return [
            'summary' => [
                'funding_requests_total' => (int)($fundStats['total_requests'] ?? 0),
                'approved_funding_count' => (int)($fundStats['approved_count'] ?? 0),
                'approved_funding_amount' => round((float)($fundStats['approved_amount'] ?? 0), 2),
                'rejected_funding_count' => (int)($fundStats['rejected_count'] ?? 0),
                'rejected_funding_amount' => round((float)($fundStats['rejected_amount'] ?? 0), 2),
                'pending_funding_count' => (int)($fundStats['pending_count'] ?? 0),
                'pending_funding_amount' => round((float)($fundStats['pending_amount'] ?? 0), 2),
                'total_wallet_credits' => round((float)($ledgerStats['total_credits'] ?? 0), 2),
                'total_wallet_debits' => round((float)($ledgerStats['total_debits'] ?? 0), 2),
                'total_wallet_refunds' => round((float)($ledgerStats['total_refunds'] ?? 0), 2),
                'successful_nin_transactions' => (int)($txStats['successful_nin_count'] ?? 0),
                'successful_bvn_transactions' => (int)($txStats['successful_bvn_count'] ?? 0),
                'failed_transactions' => (int)($txStats['failed_tx_count'] ?? 0),
                'refunded_transactions' => (int)($txStats['refunded_tx_count'] ?? 0),
                'total_refund_amount' => round((float)($txStats['total_refund_amount'] ?? 0), 2),
                'gross_provider_costs' => round((float)($txStats['gross_provider_costs'] ?? 0), 2),
                'total_company_markup' => round((float)($txStats['total_company_markup'] ?? 0), 2),
                'total_provider_cost_refunded' => round((float)($txStats['total_provider_cost_refunded'] ?? 0), 2),
                'total_markup_refunded' => round((float)($txStats['total_markup_refunded'] ?? 0), 2),
                'realized_company_profit' => round((float)($txStats['realized_company_profit'] ?? 0), 2),
                'actual_provider_expenditure' => round((float)($txStats['actual_provider_expenditure'] ?? 0), 2),
                'thegreendome_direct_transactions' => (int)($txStats['thegreendome_direct_transactions'] ?? 0),
                'thegreendome_direct_spend' => round((float)($txStats['thegreendome_direct_spend'] ?? 0), 2),
                'current_total_wallet_balance' => round($totalBalances, 2),
            ],
            'reconciliation' => [
                'expected_balance' => $expectedGlobalBalance,
                'actual_balance' => round($globalWalletSum, 2),
                'variance' => $variance,
                'balanced' => abs($variance) < 0.01,
                'global_credits' => round((float)($globalLedger['credits'] ?? 0), 2),
                'global_debits' => round((float)($globalLedger['debits'] ?? 0), 2),
                'global_refunds' => round((float)($globalLedger['refunds'] ?? 0), 2),
            ],
            'wallets' => $wallets,
            'per_admin' => $perAdmin,
            'service_breakdown' => $serviceBreakdown,
        ];
    }
}
