<?php
declare(strict_types=1);

namespace Hambak\Middleware;

use Hambak\Core\Request;
use RuntimeException;

/**
 * @deprecated Legacy v1 Prisma authentication middleware — quarantined in Phase 7E.
 * Active authentication and RBAC run through HambakTech\Core\Auth and HambakTech\Core\Security.
 */
class AuthMiddleware
{
    public static function getCurrentUser(): ?array
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthMiddleware is disabled. Use HambakTech\\Core\\Auth.');
    }

    public static function requireAuth(Request $request): void
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthMiddleware is disabled. Use HambakTech\\Core\\Auth.');
    }

    public static function requirePermission(string $action): callable
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthMiddleware is disabled. Use HambakTech\\Core\\Auth.');
    }

    public static function isSuperAdmin(?array $user = null): bool
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthMiddleware is disabled. Use HambakTech\\Core\\Auth.');
    }

    public static function isAdmin(?array $user = null): bool
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthMiddleware is disabled. Use HambakTech\\Core\\Auth.');
    }

    public static function requireSuperAdmin(?Request $request = null): void
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthMiddleware is disabled. Use HambakTech\\Core\\Auth.');
    }

    public static function requireRole(string|array $role, ?Request $request = null): void
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthMiddleware is disabled. Use HambakTech\\Core\\Auth.');
    }
}
