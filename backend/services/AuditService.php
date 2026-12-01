<?php
declare(strict_types=1);

namespace Hambak\Services;

use RuntimeException;

/**
 * @deprecated Legacy v1 Prisma audit logger — quarantined in Phase 7E.
 * Active append-only audit logging uses HambakTech\Services\AdminAuditService.
 */
class AuditService
{
    private function __construct()
    {
    }

    public static function getInstance(): self
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuditService is disabled. Use HambakTech\\Services\\AdminAuditService.');
    }

    public static function sanitizeDetails(array $data): array
    {
        throw new RuntimeException('Deprecated v1 Prisma class AuditService is disabled. Use HambakTech\\Services\\AdminAuditService.');
    }

    public function log(
        string $action,
        string $module,
        ?string $userId = null,
        ?string $entity = null,
        ?string $entityId = null,
        array $details = [],
        string $status = 'SUCCESS',
        string $ipAddress = '127.0.0.1'
    ): void {
        throw new RuntimeException('Deprecated v1 Prisma class AuditService is disabled. Use HambakTech\\Services\\AdminAuditService.');
    }

    public function logSecurityEvent(
        string $eventType,
        string $severity = 'LOW',
        ?string $userId = null,
        array $details = [],
        string $ipAddress = '127.0.0.1',
        string $userAgent = 'System'
    ): void {
        throw new RuntimeException('Deprecated v1 Prisma class AuditService is disabled. Use HambakTech\\Services\\AdminAuditService.');
    }
}
