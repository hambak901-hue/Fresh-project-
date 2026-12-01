<?php
declare(strict_types=1);

namespace Hambak\Services;

use RuntimeException;

/**
 * @deprecated Legacy v1 Prisma KYC service — quarantined in Phase 7E.
 * Active KYC workflows run through HambakTech\Controllers\CustomerController and AdminController.
 */
class KycService
{
    public function __construct()
    {
        throw new RuntimeException('Deprecated v1 Prisma class KycService is disabled.');
    }

    public static function getInstance(): self
    {
        throw new RuntimeException('Deprecated v1 Prisma class KycService is disabled.');
    }

    public function maskIdentifier(string $id): string
    {
        throw new RuntimeException('Deprecated v1 Prisma class KycService is disabled.');
    }

    public function getOnboardingStatus(string $userId): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class KycService is disabled.');
    }

    public function submitKyc(string $userId, array $data, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class KycService is disabled.');
    }

    public function getPendingKycList(): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class KycService is disabled.');
    }

    public function reviewKyc(string $profileId, string $action, ?string $reason, string $adminId, string $ip, string $ua): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class KycService is disabled.');
    }
}
