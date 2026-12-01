<?php
declare(strict_types=1);

namespace Hambak\Services;

use RuntimeException;

/**
 * @deprecated Legacy v1 Prisma PIN service — quarantined in Phase 7E.
 * Active transaction PIN workflows run through HambakTech\Controllers\AuthController and ReferralController.
 */
class PinService
{
    public function __construct()
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }

    public static function getInstance(): self
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }

    public function isWeakPin(string $pin): bool
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }

    public function createPin(string $userId, string $pin, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }

    public function verifyPin(string $userId, string $pin, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }

    public function changePin(string $userId, string $currentPin, string $newPin, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }

    public function requestPinReset(string $userId, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }

    public function confirmPinReset(string $userId, string $otpCode, string $newPin, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class PinService is disabled.');
    }
}
