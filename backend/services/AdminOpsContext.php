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
    private static ?string $lastOpsTxId = null;

    public static function enter(array $actor, string $domain, ?string $serviceKey = null, ?array $costSpec = null): void
    {
        self::$active = true;
        self::$actor = $actor;
        self::$domain = $domain;
        self::$serviceKey = $serviceKey;
        self::$costSpec = $costSpec;
        self::$lastOpsTxId = null;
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

    public static function clear(): void
    {
        self::$active = false;
        self::$actor = null;
        self::$domain = null;
        self::$serviceKey = null;
        self::$costSpec = null;
        self::$lastOpsTxId = null;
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

    public static function getLastOpsTxId(): ?string
    {
        return self::$lastOpsTxId;
    }

    /**
     * Resolves the authoritative server-side unit charge (provider cost + Super Admin markup when enabled)
     * for the current ADMIN_INTERNAL call. Never falls back to customer selling price; throws 422 if cost cannot be determined.
     */
    public static function requireUnitCost(string $serviceKey): float
    {
        if (!self::$active) {
            throw new \RuntimeException('AdminOpsContext is not active.');
        }

        if (self::$costSpec !== null && strtolower((string)(self::$costSpec['service_key'] ?? '')) === strtolower($serviceKey)) {
            $charge = round((float)(self::$costSpec['total_charge'] ?? self::$costSpec['unit_cost'] ?? 0), 2);
            if ($charge > 0) {
                return $charge;
            }
        }

        $walletSvc = new AdminOpsWalletService();
        $resolved = $walletSvc->resolveStrictProviderCost($serviceKey);
        self::$serviceKey = $serviceKey;
        self::$costSpec = $resolved;
        return round((float)($resolved['total_charge'] ?? $resolved['unit_cost']), 2);
    }
}
