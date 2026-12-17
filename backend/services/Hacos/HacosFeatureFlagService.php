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

    public const CONTROLLED_SAFETY_KEYS = [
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
                        foreach (self::FUTURE_PHASE_KEYS as $fKey) {
                            if (array_key_exists($fKey, $decoded['future_phases'])) {
                                $flags['future_phases'][$fKey] = (bool)$decoded['future_phases'][$fKey];
                            }
                        }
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

    /**
     * Evaluate live DB & governance prerequisites for safety-controlled HACOS capabilities.
     *
     * @param array<string, mixed>|null $candidateFlags
     * @return array<string, mixed>
     */
    public static function evaluatePrerequisites(Database $db, ?array $candidateFlags = null): array
    {
        $flags = $candidateFlags ?? self::getFlags($db);
        $masterOn = !empty($flags['hacos_master_enabled']);
        $sub = is_array($flags['subsections'] ?? null) ? $flags['subsections'] : [];
        $fp = is_array($flags['future_phases'] ?? null) ? $flags['future_phases'] : [];

        $activeDeptsCount = 0;
        $activeAiCount = 0;
        $activeSchedulesCount = 0;
        $cronTokenConfigured = false;
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_departments WHERE status = "active"');
            $activeDeptsCount = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_employees WHERE status = "active"');
            $activeAiCount = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_automation_schedules WHERE status = "active"');
            $activeSchedulesCount = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }
        try {
            $accCfg = (new \HambakTech\Services\AccountingService($db))->getConfig();
            $tok = trim((string)($accCfg['cron_secret_token'] ?? ''));
            $envTok = trim((string)(getenv('CRON_SECRET') ?: getenv('HACOS_CRON_SECRET') ?: ''));
            $cronTokenConfigured = (strlen($tok) >= 16) || (strlen($envTok) >= 16);
        } catch (Throwable) {
            $envTok = trim((string)(getenv('CRON_SECRET') ?: getenv('HACOS_CRON_SECRET') ?: ''));
            $cronTokenConfigured = strlen($envTok) >= 16;
        }

        $orchChecks = [
            [
                'key' => 'master_enabled',
                'label' => 'HACOS Master Kill Switch is ON',
                'met' => $masterOn,
            ],
            [
                'key' => 'tasks_projects_subsection',
                'label' => 'Tasks & Projects subsection is active',
                'met' => !empty($sub['tasks_projects']),
            ],
            [
                'key' => 'ai_employee_runtime',
                'label' => 'AI Employee Runtime flag is active',
                'met' => !empty($fp['ai_employee_runtime']),
            ],
            [
                'key' => 'approval_workflows',
                'label' => 'Human Approval Workflows flag is active',
                'met' => !empty($fp['approval_workflows']),
            ],
            [
                'key' => 'active_departments',
                'label' => "At least 1 active HACOS department ({$activeDeptsCount} active)",
                'met' => $activeDeptsCount >= 1,
            ],
            [
                'key' => 'active_ai_employees',
                'label' => "At least 1 active AI employee profile ({$activeAiCount} active)",
                'met' => $activeAiCount >= 1,
            ],
        ];
        $orchMissing = array_values(array_map(fn($c) => $c['label'], array_filter($orchChecks, fn($c) => !$c['met'])));

        $cronChecks = [
            [
                'key' => 'master_enabled',
                'label' => 'HACOS Master Kill Switch is ON',
                'met' => $masterOn,
            ],
            [
                'key' => 'reports_automation_subsection',
                'label' => 'Reports & Automation subsection is active',
                'met' => !empty($sub['reports_automation']),
            ],
            [
                'key' => 'cron_secret_configured',
                'label' => 'Cryptographic cron secret token configured (min 16 chars)',
                'met' => $cronTokenConfigured,
            ],
            [
                'key' => 'active_schedules_configured',
                'label' => "At least 1 active automation schedule configured ({$activeSchedulesCount} active)",
                'met' => $activeSchedulesCount >= 1,
            ],
            [
                'key' => 'cron_job_scheduled_verified',
                'label' => self::describeCronScheduleCheck($db),
                'met' => self::isCronJobScheduledAndVerified($db),
            ],
        ];
        $cronMissing = array_values(array_map(fn($c) => $c['label'], array_filter($cronChecks, fn($c) => !$c['met'])));

        $commercial = HacosCommercialService::evaluateCommercialPrerequisites($db, null, $flags);

        return [
            'task_orchestration' => [
                'ready' => count($orchMissing) === 0,
                'checks' => $orchChecks,
                'missing' => $orchMissing,
            ],
            'cron_worker' => [
                'ready' => count($cronMissing) === 0,
                'active_schedules_count' => $activeSchedulesCount,
                'cron_job_verified' => self::isCronJobScheduledAndVerified($db),
                'checks' => $cronChecks,
                'missing' => $cronMissing,
            ],
            'customer_api_access_enabled' => $commercial['customer_api_access_enabled'] ?? ['ready' => false, 'checks' => [], 'missing' => []],
            'live_wallet_billing_enabled' => $commercial['live_wallet_billing_enabled'] ?? ['ready' => false, 'checks' => [], 'missing' => []],
            'runware_standalone_api_blocked' => $commercial['runware_standalone_api_blocked'] ?? ['ready' => false, 'checks' => [], 'missing' => []],
        ];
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
            foreach (self::FUTURE_PHASE_KEYS as $fKey) {
                if (array_key_exists($fKey, $payload['future_phases'])) {
                    $next['future_phases'][$fKey] = (bool)$payload['future_phases'][$fKey];
                }
            }
        }

        // Safety-controlled capabilities (task_orchestration, cron_worker):
        // Enabling from false -> true requires BOTH explicit Super Admin confirmation AND satisfied live prerequisites.
        // Disabling (true -> false) is always immediate and unconditional.
        $confirmActivation = !empty($payload['confirm_activation']) || !empty($payload['confirm_production_safety']);
        $prereqs = self::evaluatePrerequisites($db, $next);
        foreach (self::CONTROLLED_SAFETY_KEYS as $sKey) {
            $wantsEnabled = isset($payload['future_phases'])
                && is_array($payload['future_phases'])
                && array_key_exists($sKey, $payload['future_phases'])
                && (bool)$payload['future_phases'][$sKey] === true;
            if ($wantsEnabled && empty($previous['future_phases'][$sKey])) {
                if (!$confirmActivation) {
                    HacosFoundationService::appendAuditEvent(
                        $db,
                        $ctx['user'],
                        'HACOS_FUTURE_PHASE_ENABLE_REJECTED',
                        'feature_flag',
                        "future_phases.{$sKey}",
                        ['key' => $sKey, 'reason' => 'CONFIRMATION_REQUIRED'],
                        'blocked',
                        $request
                    );
                    Response::error(
                        "Enabling safety-controlled capability '{$sKey}' requires explicit Super Admin confirmation (confirm_activation: true) after reviewing prerequisites.",
                        422,
                        ['field' => "future_phases.{$sKey}", 'prerequisites' => $prereqs[$sKey] ?? null],
                        'FUTURE_PHASE_UNAVAILABLE'
                    );
                }
                if (empty($prereqs[$sKey]['ready'])) {
                    HacosFoundationService::appendAuditEvent(
                        $db,
                        $ctx['user'],
                        'HACOS_PREREQUISITE_NOT_SATISFIED',
                        'feature_flag',
                        "future_phases.{$sKey}",
                        ['key' => $sKey, 'missing' => $prereqs[$sKey]['missing'] ?? []],
                        'blocked',
                        $request
                    );
                    Response::error(
                        "Cannot enable '{$sKey}' because required prerequisites are not satisfied: " . implode('; ', $prereqs[$sKey]['missing'] ?? ['Unknown']),
                        422,
                        ['field' => "future_phases.{$sKey}", 'missing_prerequisites' => $prereqs[$sKey]['missing'] ?? []],
                        'PREREQUISITE_NOT_SATISFIED'
                    );
                }
            }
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

    /**
     * Confirm an actual scheduled cPanel cron job exists either via active crontab entry
     * referencing hacos_worker.php OR via a verified CLI worker heartbeat within the last 24 hours.
     */
    public static function isCronJobScheduledAndVerified(Database $db): bool
    {
        // 1. Check crontab if exec() is available and permitted
        try {
            $disabled = array_map('trim', explode(',', strtolower((string)ini_get('disable_functions'))));
            if (function_exists('exec') && !in_array('exec', $disabled, true)) {
                $out = [];
                $exitCode = 1;
                @exec('crontab -l 2>/dev/null', $out, $exitCode);
                if ($exitCode === 0 && !empty($out)) {
                    foreach ($out as $line) {
                        $trimmed = trim((string)$line);
                        if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                            continue;
                        }
                        if (str_contains($trimmed, 'hacos_worker.php')) {
                            return true;
                        }
                    }
                }
            }
        } catch (Throwable) {
        }

        // 2. Check readable spool files if permitted
        try {
            $user = function_exists('get_current_user') ? (string)get_current_user() : '';
            foreach (['/var/spool/cron/' . $user, '/var/spool/cron/crontabs/' . $user] as $spoolPath) {
                if ($user !== '' && @is_readable($spoolPath)) {
                    $content = @file_get_contents($spoolPath);
                    if (is_string($content) && preg_match('/^[^#\r\n]*hacos_worker\.php/m', $content)) {
                        return true;
                    }
                }
            }
        } catch (Throwable) {
        }

        // 3. Check verified CLI heartbeat recorded by hacos_worker.php (within last 24 hours)
        try {
            $row = $db->fetchOne(
                'SELECT setting_value FROM system_settings WHERE setting_key = "hacos_cron_worker_heartbeat" LIMIT 1'
            );
            if ($row && !empty($row['setting_value'])) {
                $hb = json_decode((string)$row['setting_value'], true);
                if (is_array($hb) && ($hb['sapi'] ?? '') === 'cli') {
                    $epoch = (int)($hb['last_tick_epoch'] ?? 0);
                    if ($epoch <= 0 && !empty($hb['last_tick_at_utc'])) {
                        $epoch = (int)strtotime((string)$hb['last_tick_at_utc']);
                    }
                    if ($epoch > 0 && (time() - $epoch) <= 86400) {
                        return true;
                    }
                }
            }
        } catch (Throwable) {
        }

        return false;
    }

    private static function describeCronScheduleCheck(Database $db): string
    {
        if (self::isCronJobScheduledAndVerified($db)) {
            return 'Verified cPanel cron job / CLI worker execution detected for hacos_worker.php';
        }
        return 'Scheduled cPanel cron job executing hacos_worker.php verified (crontab entry or CLI heartbeat missing)';
    }
}
