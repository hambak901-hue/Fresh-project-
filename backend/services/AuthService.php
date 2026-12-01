<?php
declare(strict_types=1);

namespace Hambak\Services;

use RuntimeException;

/**
 * @deprecated Legacy v1 Prisma authentication service — quarantined in Phase 7E.
 * Active authentication runs through HambakTech\Controllers\AuthController.
 */
class AuthService
{
    public function __construct()
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthService is disabled. Use HambakTech\\Controllers\\AuthController.');
    }

    public function register(array $data, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthService is disabled. Use HambakTech\\Controllers\\AuthController.');
    }

    public function login(string $email, string $password, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuthService is disabled. Use HambakTech\\Controllers\\AuthController.');
    }
}
