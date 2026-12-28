<?php
/**
 * @file AdminOpsContext.php
 * Request-scoped execution context separating CUSTOMER transactions from ADMIN_INTERNAL transactions.
 *
 * Defaults to CUSTOMER on every request. Only AdminOpsController enters ADMIN_INTERNAL
 * after verifying console RBAC and resolving authoritative provider API cost on the server.
 */

declare(strict_types=1);

namespace HambakTech\Services;

final class AdminOpsContext
{
    public const CONTEXT_CUSTOMER = 'CUSTOMER';
    public const CONTEXT_ADMIN_INTERNAL = 'ADMIN_INTERNAL';

    private static bool $active = false;
    private static ?array $actor = null;
    private static ?string $domain = null;
    private static ?string $serviceKey = null;
    private static ?array $costSpec = null;
    private static ?string $requestedProviderId = null;
    private static ?string $lastOpsTxId = null;
    private static array $providerWalletSnapshots = [];

    public static function enter(array $actor, string $domain, ?string $serviceKey = null, ?array $costSpec = null, ?string $requestedProviderId = null): void
    {
        self::$active = true;
        self::$actor = $actor;
        self::$domain = $domain;
        self::$serviceKey = $serviceKey;
        self::$costSpec = $costSpec;
        $pid = $requestedProviderId !== null ? strtolower(trim($requestedProviderId)) : '';
        self::$requestedProviderId = $pid !== '' ? $pid : null;
        self::$lastOpsTxId = null;
        self::$providerWalletSnapshots = [];
    }

    public static function setCostSpec(string $serviceKey, array $costSpec): void
    {
        if (!self::$active) {
            return;
        }
        self::$serviceKey = $serviceKey;
        self::$costSpec = $costSpec;
    }

    public static function setLastOpsTxId(?string $opsTxId): void
    {
        self::$lastOpsTxId = $opsTxId;
    }

    public static function setProviderWalletSnapshot(string $providerId, array $snapshot): void
    {
        if (!self::$active) {
            return;
        }
        $pid = strtolower(trim($providerId));
        if ($pid !== '') {
            self::$providerWalletSnapshots[$pid] = $snapshot;
        }
    }

    public static function getProviderWalletSnapshot(string $providerId): ?array
    {
        if (!self::$active) {
            return null;
        }
        $pid = strtolower(trim($providerId));
        return self::$providerWalletSnapshots[$pid] ?? null;
    }

    public static function clear(): void
    {
        self::$active = false;
        self::$actor = null;
        self::$domain = null;
        self::$serviceKey = null;
        self::$costSpec = null;
        self::$requestedProviderId = null;
        self::$lastOpsTxId = null;
        self::$providerWalletSnapshots = [];
    }

    public static function isActive(): bool
    {
        return self::$active;
    }

    public static function currentContext(): string
    {
        return self::$active ? self::CONTEXT_ADMIN_INTERNAL : self::CONTEXT_CUSTOMER;
    }

    public static function getActor(): ?array
    {
        return self::$actor;
    }

    public static function getDomain(): string
    {
        return self::$domain ?? 'verification';
    }

    public static function getServiceKey(): ?string
    {
        return self::$serviceKey;
    }

    public static function getCostSpec(): ?array
    {
        return self::$costSpec;
    }

    public static function getRequestedProviderId(): ?string
    {
        return self::$requestedProviderId;
    }

    public static function getLastOpsTxId(): ?string
    {
        return self::$lastOpsTxId;
    }

    /**
     * Resolves the authoritative server-side unit charge (provider cost + Super Admin markup when enabled)
     * for the current ADMIN_INTERNAL call. Never falls back to customer selling price; throws 422 if cost cannot be determined.
     */
    public static function requireUnitCost(string $serviceKey, ?string $providerIdOverride = null): float
    {
        if (!self::$active) {
            throw new \RuntimeException('AdminOpsContext is not active.');
        }

        $effectivePid = ($providerIdOverride !== null && trim($providerIdOverride) !== '')
            ? strtolower(trim($providerIdOverride))
            : self::$requestedProviderId;

        if (self::$costSpec !== null && strtolower((string)(self::$costSpec['service_key'] ?? '')) === strtolower($serviceKey)) {
            $specPid = strtolower(trim((string)(self::$costSpec['provider_id'] ?? '')));
            if ($effectivePid === null || $specPid === $effectivePid) {
                $charge = round((float)(self::$costSpec['total_charge'] ?? self::$costSpec['unit_cost'] ?? 0), 2);
                if ($charge > 0) {
                    return $charge;
                }
            }
        }

        $walletSvc = new AdminOpsWalletService();
        $resolved = $walletSvc->resolveStrictProviderCost($serviceKey, $effectivePid);
        self::$serviceKey = $serviceKey;
        self::$costSpec = $resolved;
        return round((float)($resolved['total_charge'] ?? $resolved['unit_cost']), 2);
    }

    public static function getCurrentWalletBalance(\HambakTech\Core\Database $db, string $userId): ?float
    {
        if (!self::$active) {
            $wallet = $db->fetchOne('SELECT balance FROM wallets WHERE user_id = :uid LIMIT 1', ['uid' => $userId]);
            return $wallet ? (float)$wallet['balance'] : null;
        }
        $opsWallet = $db->fetchOne('SELECT balance FROM admin_ops_wallets WHERE user_id = :uid LIMIT 1', ['uid' => $userId]);
        return $opsWallet ? (float)$opsWallet['balance'] : 0.0;
    }
}
