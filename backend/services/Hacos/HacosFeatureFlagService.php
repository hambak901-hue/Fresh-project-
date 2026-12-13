<?php
/**
 * @file HacosFeatureFlagService.php
 * HACOS Phase C — Master Kill Switch, Subsection Flags & Immutable Future-Phase Guard
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosFeatureFlagService
{
    public const SETTING_KEY = 'hacos_feature_flags';

    public const SUBSECTION_KEYS = [
        'overview',
        'organization',
        'identity',
        'ai_employees',
        'ai_providers',
        'ai_tools',
        'approvals',
        'budgets_usage',
        'commercial_admin',
        'developer_workforce',
        'knowledge',
        'command_centre',
        'tasks_projects',
        'department_workflows',
        'business_integrations',
        'customer_service',
        'finance_recon',
        'reports_automation',
        'security_compliance',
        'performance_resilience',
        'operations_ops',
        'scale_multitenancy',
        'settings',
        'audit_preview',
    ];

    public const PHASE_E_FUTURE_KEYS = [
        'ai_employee_runtime',
        'ai_provider_gateway',
        'model_registry',
        'approval_workflows',
        'knowledge_rag',
        'ceo_command_centre',
    ];

    public const PHASE_F_LOCKED_KEYS = [
        'task_orchestration',
        'cron_worker',
    ];

    public const FUTURE_PHASE_KEYS = [
        'ai_employee_runtime',
        'ai_provider_gateway',
        'model_registry',
        'approval_workflows',
        'knowledge_rag',
        'ceo_command_centre',
        'task_orchestration',
        'cron_worker',
    ];

    public const IMMUTABLE_LOCK_KEYS = [
        'ceo_override_protection',
        'chief_of_staff_ceo_bypass_blocked',
        'ai_actor_login_forbidden',
        'ai_shell_execution_forbidden',
        'ai_direct_wallet_write_forbidden',
        'strict_server_rbac_enforcement',
    ];

    /**
     * @return array<string, mixed>
     */
    public static function getDefaults(): array
    {
        return [
            'hacos_master_enabled' => true,
            'phase' => 'Phases C–N — Complete HACOS Executive Operating System & Operations Suite',
            'subsections' => [
                'overview' => true,
                'organization' => true,
                'identity' => true,
                'ai_employees' => true,
                'ai_providers' => true,
                'ai_tools' => true,
                'approvals' => true,
                'budgets_usage' => true,
                'commercial_admin' => true,
                'developer_workforce' => true,
                'knowledge' => true,
                'command_centre' => true,
                'tasks_projects' => true,
                'department_workflows' => true,
                'business_integrations' => true,
                'customer_service' => true,
                'finance_recon' => true,
                'reports_automation' => true,
                'security_compliance' => true,
                'performance_resilience' => true,
                'operations_ops' => true,
                'scale_multitenancy' => true,
                'settings' => true,
                'audit_preview' => true,
            ],
            'future_phases' => [
                'ai_employee_runtime' => true,
                'ai_provider_gateway' => true,
                'model_registry' => true,
                'approval_workflows' => true,
                'knowledge_rag' => true,
                'ceo_command_centre' => true,
                'task_orchestration' => false,
                'cron_worker' => false,
            ],
            'governance_locks' => [
                'ceo_override_protection' => true,
                'chief_of_staff_ceo_bypass_blocked' => true,
                'ai_actor_login_forbidden' => true,
                'ai_shell_execution_forbidden' => true,
                'ai_direct_wallet_write_forbidden' => true,
                'strict_server_rbac_enforcement' => true,
            ],
            'updated_at' => null,
            'updated_by' => null,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function getFlags(Database $db): array
    {
        $defaults = self::getDefaults();
        try {
            $row = $db->fetchOne(
                'SELECT setting_value, updated_at FROM system_settings WHERE setting_key = :k LIMIT 1',
                ['k' => self::SETTING_KEY]
            );
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    $flags = $defaults;
                    if (array_key_exists('hacos_master_enabled', $decoded)) {
                        $flags['hacos_master_enabled'] = (bool)$decoded['hacos_master_enabled'];
                    }
                    if (isset($decoded['subsections']) && is_array($decoded['subsections'])) {
                        foreach (self::SUBSECTION_KEYS as $subKey) {
                            if (array_key_exists($subKey, $decoded['subsections'])) {
                                $flags['subsections'][$subKey] = (bool)$decoded['subsections'][$subKey];
                            }
                        }
                    }
                    if (isset($decoded['future_phases']) && is_array($decoded['future_phases'])) {
                        foreach (self::PHASE_E_FUTURE_KEYS as $eKey) {
                            if (array_key_exists($eKey, $decoded['future_phases'])) {
                                $flags['future_phases'][$eKey] = (bool)$decoded['future_phases'][$eKey];
                            }
                        }
                    }
                    // Phase F keys (knowledge_rag, task_orchestration, cron_worker) & governance locks remain hard-locked in Phase E
                    foreach (self::PHASE_F_LOCKED_KEYS as $fKey) {
                        $flags['future_phases'][$fKey] = false;
                    }
                    $flags['updated_at'] = $decoded['updated_at'] ?? ($row['updated_at'] ?? null);
                    $flags['updated_by'] = $decoded['updated_by'] ?? null;
                    return $flags;
                }
            }
        } catch (Throwable) {
        }
        return $defaults;
    }

    public static function assertModuleEnabled(Database $db, array $ctx, Request $request, bool $allowCeoRecovery = false): array
    {
        $flags = self::getFlags($db);
        if (empty($flags['hacos_master_enabled'])) {
            if ($allowCeoRecovery && !empty($ctx['is_ceo'])) {
                return $flags;
            }
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? null,
                'HACOS_MODULE_DISABLED_BLOCK',
                'feature_flag',
                'hacos_master_enabled',
                ['path' => $request->getPath()],
                'blocked',
                $request
            );
            Response::error(
                'HACOS Executive Operating System is currently disabled by the CEO Master Kill Switch.',
                403,
                ['hacos_master_enabled' => false],
                'HACOS_MODULE_DISABLED'
            );
        }
        return $flags;
    }

    public static function assertSubsectionEnabled(Database $db, array $ctx, string $subsection, Request $request, bool $allowCeoRecovery = false): array
    {
        $flags = self::assertModuleEnabled($db, $ctx, $request, $allowCeoRecovery);
        if (empty($flags['subsections'][$subsection])) {
            if ($allowCeoRecovery && !empty($ctx['is_ceo'])) {
                return $flags;
            }
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? null,
                'HACOS_SUBSECTION_DISABLED_BLOCK',
                'feature_flag',
                "subsections.{$subsection}",
                ['subsection' => $subsection, 'path' => $request->getPath()],
                'blocked',
                $request
            );
            Response::error(
                "HACOS subsection '{$subsection}' is currently disabled by governance policy.",
                403,
                ['subsection' => $subsection, 'enabled' => false],
                'HACOS_SUBSECTION_DISABLED'
            );
        }
        return $flags;
    }

    /**
     * @return array<string, mixed>
     */
    public static function updateFlags(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requireCeo($ctx, $db, $request, 'update_feature_flags');

        // Reject attempts to enable Phase F+ features (Knowledge RAG, Task Orchestration, Cron Worker) during Phase E
        if (isset($payload['future_phases']) && is_array($payload['future_phases'])) {
            foreach ($payload['future_phases'] as $k => $v) {
                if (in_array((string)$k, self::PHASE_F_LOCKED_KEYS, true) && (bool)$v === true) {
                    HacosFoundationService::appendAuditEvent(
                        $db,
                        $ctx['user'],
                        'HACOS_FUTURE_PHASE_ENABLE_REJECTED',
                        'feature_flag',
                        "future_phases.{$k}",
                        ['key' => $k],
                        'blocked',
                        $request
                    );
                    Response::error(
                        "Cannot enable Phase F capability '{$k}' during Phase E.",
                        422,
                        ['field' => "future_phases.{$k}"],
                        'FUTURE_PHASE_UNAVAILABLE'
                    );
                }
            }
        }

        // Reject attempts to weaken immutable governance locks
        if (isset($payload['governance_locks']) && is_array($payload['governance_locks'])) {
            foreach ($payload['governance_locks'] as $k => $v) {
                if (in_array((string)$k, self::IMMUTABLE_LOCK_KEYS, true) && (bool)$v === false) {
                    HacosFoundationService::appendAuditEvent(
                        $db,
                        $ctx['user'],
                        'HACOS_SECURITY_LOCK_WEAKEN_BLOCKED',
                        'ceo_lock',
                        "governance_locks.{$k}",
                        ['lock' => $k],
                        'denied',
                        $request
                    );
                    Response::error(
                        "Immutable governance security lock '{$k}' cannot be disabled.",
                        403,
                        ['lock' => $k],
                        'CEO_LOCK_IMMUTABLE'
                    );
                }
            }
        }

        $previous = self::getFlags($db);
        $next = $previous;

        if (array_key_exists('hacos_master_enabled', $payload)) {
            $next['hacos_master_enabled'] = (bool)$payload['hacos_master_enabled'];
        }
        if (isset($payload['subsections']) && is_array($payload['subsections'])) {
            foreach (self::SUBSECTION_KEYS as $subKey) {
                if (array_key_exists($subKey, $payload['subsections'])) {
                    $next['subsections'][$subKey] = (bool)$payload['subsections'][$subKey];
                }
            }
        }
        if (isset($payload['future_phases']) && is_array($payload['future_phases'])) {
            foreach (self::PHASE_E_FUTURE_KEYS as $eKey) {
                if (array_key_exists($eKey, $payload['future_phases'])) {
                    $next['future_phases'][$eKey] = (bool)$payload['future_phases'][$eKey];
                }
            }
        }
        foreach (self::PHASE_F_LOCKED_KEYS as $fKey) {
            $next['future_phases'][$fKey] = false;
        }

        $next['phase'] = 'Phases C–N — Complete HACOS Executive Operating System & Operations Suite';
        $next['updated_at'] = gmdate('c');
        $next['updated_by'] = (string)($ctx['user']['email'] ?? $ctx['user_id']);

        $json = json_encode($next, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES (:id, :k, :v, "hacos", "HACOS Phase E governance feature flags and master kill switch", NOW())
             ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
            ['id' => Security::generateUuid(), 'k' => self::SETTING_KEY, 'v' => $json, 'v2' => $json]
        );

        $diff = AdminAuditService::buildDiff($previous, $next, ['hacos_master_enabled', 'subsections', 'future_phases']);
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_FEATURE_FLAGS_UPDATED',
            'feature_flag',
            self::SETTING_KEY,
            $diff,
            'success',
            $request
        );
        AdminAuditService::record(
            $db,
            $ctx['user'],
            'HACOS_FEATURE_FLAGS_UPDATED',
            'hacos_feature_flags',
            self::SETTING_KEY,
            $diff,
            'success',
            $request
        );

        return $next;
    }
}
