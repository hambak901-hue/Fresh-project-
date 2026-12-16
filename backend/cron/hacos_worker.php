<?php
/**
 * @file hacos_worker.php
 * HACOS Phase AA — Governed Background Worker & Automation Scheduler
 *
 * Capabilities:
 * - CLI or strictly token-guarded HTTP execution (`X-Cron-Token` compared with `hash_equals`).
 * - Non-blocking `flock()` process lock preventing overlapping cron runs on cPanel/PHP 8.3.
 * - Enforces HACOS governance safety locks (`hacos_master_enabled`, `cron_worker`, `task_orchestration`).
 * - When `cron_worker = false` (default safety lock), exits cleanly with `lock_active: true` without mutating state.
 * - When `cron_worker = true`:
 *     1) Executes due active schedules (`HacosReportingAutomationService::triggerSchedule`) with backoff & DLQ routing.
 *     2) Unlocks DAG `blocked` project tasks whose upstream dependencies are all `verified` (when `task_orchestration = true`).
 *     3) Dispatches `HacosNotificationService` alerts if permanent failures reach dead-letter queue.
 *
 * CLI usage:
 *   php backend/cron/hacos_worker.php [--limit=20] [--force-dry-run]
 */

declare(strict_types=1);

define('HAMBAKTECH_ROOT', dirname(__DIR__));
require_once HAMBAKTECH_ROOT . '/core/autoload.php';

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use HambakTech\Services\AccountingService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosNotificationService;
use HambakTech\Services\Hacos\HacosReportingAutomationService;

$isCli = (php_sapi_name() === 'cli');

if (!$isCli) {
    $providedToken = (string)($_SERVER['HTTP_X_CRON_TOKEN'] ?? '');
    try {
        $serviceCheck = new AccountingService(Database::getInstance());
        $cfg = $serviceCheck->getConfig();
        $expectedToken = (string)($cfg['cron_secret_token'] ?? '');
        if ($expectedToken === '' || $providedToken === '' || !hash_equals($expectedToken, $providedToken)) {
            http_response_code(403);
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            echo json_encode(['success' => false, 'message' => 'Forbidden. Valid cron token or CLI execution required.']);
            exit(1);
        }
    } catch (Throwable $e) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['success' => false, 'message' => 'Cron bootstrap error.']);
        exit(1);
    }
}

$limit = 20;
$forceDryRun = false;
if ($isCli) {
    foreach (array_slice($argv ?? [], 1) as $arg) {
        if (str_starts_with($arg, '--limit=')) {
            $limit = max(1, min(100, (int)substr($arg, 8)));
        } elseif ($arg === '--force-dry-run') {
            $forceDryRun = true;
        }
    }
} else {
    if (isset($_GET['limit'])) {
        $limit = max(1, min(100, (int)$_GET['limit']));
    }
}

$emit = static function (array $payload, int $httpCode = 200) use ($isCli): void {
    if (!$isCli) {
        http_response_code($httpCode);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
    }
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . PHP_EOL;
};

$lockPath = rtrim(sys_get_temp_dir(), '/\\') . '/hambaktech_hacos_worker.lock';
$lockHandle = @fopen($lockPath, 'c+');
if ($lockHandle === false || !@flock($lockHandle, LOCK_EX | LOCK_NB)) {
    if ($lockHandle !== false) {
        @fclose($lockHandle);
    }
    $emit([
        'success' => true,
        'status' => 'skipped_lock_busy',
        'lock_busy' => true,
        'processed' => 0,
    ]);
    exit(0);
}

try {
    $db = Database::getInstance();
    HacosFoundationService::ensureInitialized($db);
    $flags = HacosFeatureFlagService::getFlags($db);

    $masterEnabled = !empty($flags['hacos_master_enabled']);
    $cronEnabled = !empty($flags['future_phases']['cron_worker']);
    $orchestrationEnabled = !empty($flags['future_phases']['task_orchestration']);

    $dueSchedulesCount = 0;
    $blockedTasksCount = 0;
    try {
        $row = $db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM hacos_automation_schedules
             WHERE status = "active" AND (next_run_at_utc IS NULL OR next_run_at_utc <= UTC_TIMESTAMP())'
        );
        $dueSchedulesCount = (int)($row['cnt'] ?? 0);
        $rowBlocked = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_project_tasks WHERE status = "blocked"');
        $blockedTasksCount = (int)($rowBlocked['cnt'] ?? 0);
    } catch (Throwable) {
    }

    if (!$masterEnabled || !$cronEnabled || $forceDryRun) {
        $emit([
            'success' => true,
            'status' => $forceDryRun ? 'dry_run' : 'locked',
            'lock_active' => !$cronEnabled,
            'hacos_master_enabled' => $masterEnabled,
            'cron_worker' => $cronEnabled,
            'task_orchestration' => $orchestrationEnabled,
            'due_schedules_pending' => $dueSchedulesCount,
            'blocked_tasks_pending' => $blockedTasksCount,
            'processed' => 0,
            'checked_at_utc' => gmdate('c'),
        ]);
        @flock($lockHandle, LOCK_UN);
        @fclose($lockHandle);
        exit(0);
    }

    // Resolve system operator context for authorized schedule execution
    $sysUser = $db->fetchOne(
        'SELECT id, full_name, email, role, status FROM users WHERE role = "superadmin" AND status = "active" ORDER BY created_at ASC LIMIT 1'
    );
    if (!$sysUser) {
        $emit([
            'success' => false,
            'status' => 'no_active_superadmin',
            'processed' => 0,
        ], 500);
        @flock($lockHandle, LOCK_UN);
        @fclose($lockHandle);
        exit(1);
    }

    $workerUser = [
        'id' => (string)$sysUser['id'],
        'full_name' => 'HACOS Background Worker',
        'email' => (string)$sysUser['email'],
        'role' => 'staff',
        'status' => 'active',
    ];
    $ctx = [
        'user_id' => (string)$sysUser['id'],
        'user' => $workerUser,
        'platform_role' => 'staff',
        'hacos_role' => 'automation_worker',
        'is_ceo' => false,
        'is_primary_superadmin' => false,
        'is_chief_of_staff' => false,
        'is_auditor' => false,
        'is_read_only' => false,
        'is_department_scoped' => false,
        'scoped_departments' => [],
        'country_scope' => 'NG',
        'permissions' => ['hacos.automation.execute', 'hacos.reports.build'],
        'denied_permissions' => ['hacos.ceo.governance', 'hacos.role.ceo', 'hacos.tasks.verify', 'hacos.approvals.decide'],
        'actor_class' => 'human',
        'is_ai_actor' => false,
    ];
    $req = new Request('POST', '/api/cron/hacos_worker', [], [], []);

    $dueSchedules = $db->fetchAll(
        'SELECT * FROM hacos_automation_schedules
         WHERE status = "active" AND (next_run_at_utc IS NULL OR next_run_at_utc <= UTC_TIMESTAMP())
         ORDER BY next_run_at_utc ASC
         LIMIT ' . $limit
    );

    $schedulesExecuted = 0;
    $schedulesDeadLettered = 0;
    $tasksUnlocked = 0;

    foreach ($dueSchedules as $sched) {
        $maxAttempts = 3;
        $attempt = 0;
        $lastErr = null;
        $succeeded = false;

        while ($attempt < $maxAttempts) {
            $attempt++;
            try {
                $res = HacosReportingAutomationService::triggerSchedule($db, $ctx, (string)$sched['id'], [], $req);
                if (empty($res['duplicate_blocked'])) {
                    $schedulesExecuted++;
                }
                $succeeded = true;
                break;
            } catch (Throwable $e) {
                $lastErr = $e->getMessage();
                if ($attempt < $maxAttempts) {
                    usleep((int)min(500000, 100000 * (2 ** ($attempt - 1))));
                }
            }
        }

        if (!$succeeded) {
            $schedulesDeadLettered++;
            try {
                $dlqId = Security::generateUuid();
                $dlqCode = 'DLQ-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
                $db->execute(
                    'INSERT INTO hacos_job_dead_letters
                     (id, dlq_code, source_type, schedule_id, department_code, country_code,
                      error_code, error_message, payload_snapshot_json, attempt_count, status)
                     VALUES
                     (:id, :code, "schedule_worker", :sid, :dc, :cc, "WORKER_RETRY_EXHAUSTED", :err, :ps, :att, "open")',
                    [
                        'id' => $dlqId,
                        'code' => $dlqCode,
                        'sid' => $sched['id'],
                        'dc' => $sched['department_code'] ?? 'EXEC',
                        'cc' => $sched['country_code'] ?? 'NG',
                        'err' => mb_substr((string)$lastErr, 0, 480),
                        'ps' => json_encode(['schedule_code' => $sched['schedule_code'] ?? null], JSON_UNESCAPED_SLASHES) ?: '{}',
                        'att' => $attempt,
                    ]
                );
                HacosNotificationService::notifyGovernanceAlert(
                    $db,
                    'worker_schedule_dead_lettered',
                    'Scheduled Worker Job Routed to DLQ',
                    sprintf('Schedule %s failed after %d attempts and entered DLQ %s.', (string)($sched['schedule_code'] ?? $sched['id']), $attempt, $dlqCode),
                    (string)($sched['department_code'] ?? 'TECH'),
                    'critical',
                    'job_dead_letter',
                    $dlqId
                );
            } catch (Throwable) {
            }
        }
    }

    if ($orchestrationEnabled) {
        $blockedTasks = $db->fetchAll(
            'SELECT t.id, t.task_code, t.department_code, t.assignee_user_id, t.created_by_user_id
             FROM hacos_project_tasks t
             WHERE t.status = "blocked"
             ORDER BY t.created_at ASC
             LIMIT ' . $limit
        );
        foreach ($blockedTasks as $bt) {
            $unverifiedRow = $db->fetchOne(
                'SELECT COUNT(*) AS cnt
                 FROM hacos_task_dependencies d
                 JOIN hacos_project_tasks up ON up.id = d.depends_on_task_id
                 WHERE d.task_id = :tid AND up.status <> "verified"',
                ['tid' => $bt['id']]
            );
            if ((int)($unverifiedRow['cnt'] ?? 0) === 0) {
                $db->execute(
                    'UPDATE hacos_project_tasks SET status = "queued" WHERE id = :id AND status = "blocked"',
                    ['id' => $bt['id']]
                );
                $tasksUnlocked++;
                HacosFoundationService::appendAuditEvent(
                    $db,
                    $sysUser,
                    'HACOS_WORKER_TASK_UNBLOCKED',
                    'project_task',
                    (string)$bt['id'],
                    ['task_code' => $bt['task_code']],
                    'success',
                    $req,
                    (string)$bt['department_code']
                );
            }
        }
    }

    $emit([
        'success' => true,
        'status' => 'completed',
        'lock_active' => false,
        'schedules_checked' => count($dueSchedules),
        'schedules_executed' => $schedulesExecuted,
        'schedules_dead_lettered' => $schedulesDeadLettered,
        'tasks_unlocked' => $tasksUnlocked,
        'processed' => $schedulesExecuted + $tasksUnlocked,
        'completed_at_utc' => gmdate('c'),
    ]);
} catch (Throwable $e) {
    Security::logPrivateError('HacosWorkerError', $e);
    $emit([
        'success' => false,
        'status' => 'error',
        'message' => 'HACOS worker execution failed.',
    ], 500);
    @flock($lockHandle, LOCK_UN);
    @fclose($lockHandle);
    exit(1);
}

@flock($lockHandle, LOCK_UN);
@fclose($lockHandle);
