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
use HambakTech\Services\Hacos\HacosKnowledgeAutoSyncService;
use HambakTech\Services\Hacos\HacosNotificationService;
use HambakTech\Services\Hacos\HacosReportingAutomationService;

$isCli = (php_sapi_name() === 'cli');

if (!$isCli) {
    $providedToken = trim((string)($_SERVER['HTTP_X_CRON_TOKEN'] ?? ''));
    $providedSig = strtolower(trim((string)($_SERVER['HTTP_X_CRON_SIGNATURE'] ?? '')));
    $providedTs = trim((string)($_SERVER['HTTP_X_CRON_TIMESTAMP'] ?? ''));
    $providedNonce = trim((string)($_SERVER['HTTP_X_CRON_NONCE'] ?? ''));

    $rejectCronHttp = static function (int $code, string $errCode, string $message): never {
        http_response_code($code);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode([
            'success' => false,
            'code' => $errCode,
            'message' => $message,
        ], JSON_UNESCAPED_SLASHES);
        exit(1);
    };

    try {
        $serviceCheck = new AccountingService(Database::getInstance());
        $cfg = $serviceCheck->getConfig();
        $expectedToken = trim((string)($cfg['cron_secret_token'] ?? ''));
        if ($expectedToken === '') {
            $expectedToken = trim((string)(getenv('CRON_SECRET') ?: getenv('HACOS_CRON_SECRET') ?: ''));
        }
        if ($expectedToken === '' || strlen($expectedToken) < 16) {
            $rejectCronHttp(403, 'CRON_SECRET_NOT_CONFIGURED', 'Cron secret token is not configured.');
        }

        // Enforce fresh timestamp (±300s) and single-use nonce (>=16 chars) to prevent replay attacks
        if ($providedTs === '' || !ctype_digit($providedTs)) {
            $rejectCronHttp(403, 'CRON_TIMESTAMP_INVALID', 'Valid X-Cron-Timestamp header is required.');
        }
        $tsInt = (int)$providedTs;
        $nowTs = time();
        if (abs($nowTs - $tsInt) > 300) {
            $rejectCronHttp(403, 'CRON_TIMESTAMP_EXPIRED', 'X-Cron-Timestamp is outside the 300-second replay window.');
        }
        if ($providedNonce === '' || strlen($providedNonce) < 16 || strlen($providedNonce) > 128 || !preg_match('/^[A-Za-z0-9_.-]+$/', $providedNonce)) {
            $rejectCronHttp(403, 'CRON_NONCE_INVALID', 'Valid unique X-Cron-Nonce header (min 16 alphanumeric characters) is required.');
        }

        // Verify cryptographic auth: either HMAC signature over "$ts.$nonce.hacos_worker" or exact X-Cron-Token
        $expectedSig = hash_hmac('sha256', "{$tsInt}.{$providedNonce}.hacos_worker", $expectedToken);
        $sigValid = $providedSig !== '' && hash_equals($expectedSig, $providedSig);
        $tokenValid = $providedToken !== '' && hash_equals($expectedToken, $providedToken);
        if (!$sigValid && !$tokenValid) {
            $rejectCronHttp(403, 'CRON_AUTH_FAILED', 'Forbidden. Valid X-Cron-Signature / X-Cron-Token and replay headers required.');
        }

        // Atomic file-locked replay protection store (600s TTL, isolated per installation root)
        $envSlug = substr(md5(HAMBAKTECH_ROOT), 0, 10);
        $noncePath = rtrim(sys_get_temp_dir(), '/\\') . "/hambaktech_hacos_worker_nonces_{$envSlug}.json";
        $nonceHandle = @fopen($noncePath, 'c+');
        if ($nonceHandle === false || !@flock($nonceHandle, LOCK_EX)) {
            if ($nonceHandle !== false) {
                @fclose($nonceHandle);
            }
            $rejectCronHttp(500, 'CRON_NONCE_STORE_ERROR', 'Unable to acquire nonce replay lock.');
        }
        $rawNonces = stream_get_contents($nonceHandle);
        $nonceMap = is_string($rawNonces) && trim($rawNonces) !== '' ? (json_decode($rawNonces, true) ?: []) : [];
        foreach ($nonceMap as $nk => $expTs) {
            if ((int)$expTs < $nowTs) {
                unset($nonceMap[$nk]);
            }
        }
        if (isset($nonceMap[$providedNonce])) {
            @flock($nonceHandle, LOCK_UN);
            @fclose($nonceHandle);
            $rejectCronHttp(403, 'CRON_REPLAY_DETECTED', 'Replay attack rejected: X-Cron-Nonce was already used.');
        }
        $nonceMap[$providedNonce] = $nowTs + 600;
        ftruncate($nonceHandle, 0);
        rewind($nonceHandle);
        fwrite($nonceHandle, json_encode($nonceMap, JSON_UNESCAPED_SLASHES) ?: '{}');
        @flock($nonceHandle, LOCK_UN);
        @fclose($nonceHandle);
    } catch (Throwable $e) {
        $rejectCronHttp(500, 'CRON_BOOTSTRAP_ERROR', 'Cron bootstrap error.');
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
    if (isset($_GET['dry_run']) && in_array(strtolower((string)$_GET['dry_run']), ['1', 'true', 'yes'], true)) {
        $forceDryRun = true;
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

$envSlug = substr(md5(HAMBAKTECH_ROOT), 0, 10);
$lockPath = rtrim(sys_get_temp_dir(), '/\\') . "/hambaktech_hacos_worker_{$envSlug}.lock";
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

$workerStartedAt = microtime(true);
try {
    $db = Database::getInstance();
    HacosFoundationService::ensureInitialized($db);
    $flags = HacosFeatureFlagService::getFlags($db);

    $masterEnabled = !empty($flags['hacos_master_enabled']);
    $cronEnabled = !empty($flags['future_phases']['cron_worker']);
    $orchestrationEnabled = !empty($flags['future_phases']['task_orchestration']);

    if ($isCli) {
        try {
            $hbJson = json_encode([
                'last_tick_at_utc' => gmdate('c'),
                'last_tick_epoch' => time(),
                'sapi' => php_sapi_name(),
                'cron_worker_enabled' => $cronEnabled,
                'worker_script' => basename(__FILE__),
            ], JSON_UNESCAPED_SLASHES);
            $db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, "hacos_cron_worker_heartbeat", :v, "hacos", "Verified CLI cron heartbeat for HACOS worker", NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                ['id' => Security::generateUuid(), 'v' => $hbJson, 'v2' => $hbJson]
            );
        } catch (Throwable) {
        }
    }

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
            'lock_active' => !$masterEnabled || !$cronEnabled,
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

    // Synthetic non-login least-privilege service identity (never borrows any Super Admin human identity)
    // Includes hacos.reports.export, hacos.cs.triage, hacos.knowledge.read, hacos.finance.reconcile;
    // strictly denies wallet, approvals.decide, ceo.governance, pricing_write, credentials_write, tasks.verify.
    $ctx = \HambakTech\Services\Hacos\HacosProactiveMonitorService::buildWorkerContext();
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
        // Re-check live kill switches between iterations for immediate stop when disabled mid-run
        $liveFlags = HacosFeatureFlagService::getFlags($db);
        if (empty($liveFlags['hacos_master_enabled']) || empty($liveFlags['future_phases']['cron_worker'])) {
            break;
        }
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

    $liveFlagsAfter = HacosFeatureFlagService::getFlags($db);
    if (!empty($liveFlagsAfter['hacos_master_enabled']) && !empty($liveFlagsAfter['future_phases']['cron_worker']) && !empty($liveFlagsAfter['future_phases']['task_orchestration'])) {
        $blockedTasks = $db->fetchAll(
            'SELECT t.id, t.task_code, t.department_code, t.assignee_user_id, t.created_by_user_id
             FROM hacos_project_tasks t
             WHERE t.status = "blocked"
               AND EXISTS (SELECT 1 FROM hacos_task_dependencies d0 WHERE d0.task_id = t.id)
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
                \HambakTech\Services\Hacos\HacosAgentOrchestratorService::executeWithDeadlockRetry(static fn(): int => $db->execute(
                    'UPDATE hacos_project_tasks SET status = "queued" WHERE id = :id AND status = "blocked"',
                    ['id' => $bt['id']]
                ));
                $tasksUnlocked++;
                HacosFoundationService::appendAuditEvent(
                    $db,
                    null,
                    'HACOS_WORKER_TASK_UNBLOCKED',
                    'project_task',
                    (string)$bt['id'],
                    ['task_code' => $bt['task_code'], 'service_actor' => 'svc_hacos_automation_worker'],
                    'success',
                    $req,
                    (string)$bt['department_code']
                );
            }
        }
    }

    // Automatic checksum-gated knowledge sync across all active departments (lightweight when unchanged)
    $kbSyncSummary = null;
    try {
        $kbSyncSummary = HacosKnowledgeAutoSyncService::runSync($db, false, null, $req);
    } catch (Throwable $e) {
        $kbSyncSummary = ['status' => 'error', 'error' => mb_substr($e->getMessage(), 0, 140)];
    }

    // Autonomous Phases 3, 4 & 5: ensure all 13 department schedules, refresh stale reconciliation, run CS autopilot & proactive monitor
    $monitorCtx = \HambakTech\Services\Hacos\HacosProactiveMonitorService::buildWorkerContext();
    $monthlyScheduleCreated = \HambakTech\Services\Hacos\HacosProactiveMonitorService::ensureMonthlyOpsSchedule($db);
    $deptSchedulesCreated = \HambakTech\Services\Hacos\HacosProactiveMonitorService::ensureAllDepartmentSchedules($db);
    $reconRefresh = \HambakTech\Services\Hacos\HacosProactiveMonitorService::runScheduledReconciliationIfStale($db, $monitorCtx, $req, 20);
    $csAutopilot = \HambakTech\Services\Hacos\HacosProactiveMonitorService::runCustomerServiceAutopilot($db, $monitorCtx, $req, 5);
    $proactiveMonitor = \HambakTech\Services\Hacos\HacosProactiveMonitorService::runProactiveMonitoring($db, HAMBAKTECH_ROOT);
    $slaEscalations = \HambakTech\Services\Hacos\HacosProactiveMonitorService::escalateOverdueAlertTasks($db);

    // Background continuation for queued long-running agent tasks (capped safely per cron tick)
    $queuedAgentSummary = null;
    try {
        $queuedAgentSummary = \HambakTech\Services\Hacos\HacosAgentOrchestratorService::processQueuedAgentTasks($db, $monitorCtx, $req, 5, 45, 30);
    } catch (Throwable $e) {
        $queuedAgentSummary = ['status' => 'error', 'error' => mb_substr($e->getMessage(), 0, 140)];
    }



    // Autonomous deterministic non-LLM sweep across ALL 13 departments & appointed AI leads (runs even when OpenAI/Runware are unfunded!)
    $deterministicSweep = null;
    try {
        $deterministicSweep = \HambakTech\Services\Hacos\HacosProactiveMonitorService::runDeterministicDepartmentSweep($db, $monitorCtx, $req, false);
    } catch (Throwable $e) {
        $deterministicSweep = ['status' => 'error', 'error' => mb_substr($e->getMessage(), 0, 140)];
    }

    // Always-on 24/7 website/API/error-log watchdog, internal DEV auto-triage, truthful workforce pulse,
    // independently verified safe self-healing, and Chief of Staff dual-channel reporting (chat + CEO email + in-app)
    $watchdogSummary = null;
    try {
        $watchdogSummary = \HambakTech\Services\Hacos\HacosAutonomousWatchdogService::runWatchdogCycle($db, $monitorCtx, $req, HAMBAKTECH_ROOT, false);
    } catch (Throwable $e) {
        $watchdogSummary = ['status' => 'error', 'error' => mb_substr($e->getMessage(), 0, 140)];
    }

    $durationMs = (int)round((microtime(true) - $workerStartedAt) * 1000);
    $runSummary = [
        'success' => true,
        'status' => 'completed',
        'lock_active' => false,
        'worker_identity' => 'svc_hacos_automation_worker',
        'duration_ms' => $durationMs,
        'schedules_checked' => count($dueSchedules),
        'schedules_executed' => $schedulesExecuted,
        'schedules_dead_lettered' => $schedulesDeadLettered,
        'tasks_unlocked' => $tasksUnlocked,
        'monthly_schedule_created' => $monthlyScheduleCreated,
        'dept_schedules_created' => $deptSchedulesCreated,
        'reconciliation_refresh' => $reconRefresh,
        'cs_autopilot' => $csAutopilot,
        'proactive_monitor' => $proactiveMonitor,
        'sla_escalations' => $slaEscalations,
        'deterministic_sweep' => $deterministicSweep,
        'autonomous_watchdog' => $watchdogSummary,
        'knowledge_autosync' => $kbSyncSummary,
        'queued_agent_tasks' => $queuedAgentSummary,
        'processed' => $schedulesExecuted + $tasksUnlocked + (int)($csAutopilot['triaged'] ?? 0) + (int)($proactiveMonitor['alerts_opened'] ?? 0) + (int)($slaEscalations['escalated'] ?? 0) + (int)($deterministicSweep['ai_runs_logged'] ?? 0) + (int)(is_array($watchdogSummary['auto_fixes'] ?? null) ? (($watchdogSummary['auto_fixes']['stale_runs_reconciled'] ?? 0) + ($watchdogSummary['auto_fixes']['stale_tasks_reclaimed'] ?? 0)) : 0),
        'completed_at_utc' => gmdate('c'),
    ];
    try {
        $histRow = $db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "hacos_cron_worker_history" LIMIT 1');
        $hist = is_array($histRow) ? (json_decode((string)($histRow['setting_value'] ?? '[]'), true) ?: []) : [];
        if (!is_array($hist)) {
            $hist = [];
        }
        $hist[] = [
            'at_utc' => $runSummary['completed_at_utc'],
            'sapi' => php_sapi_name(),
            'status' => 'completed',
            'duration_ms' => $durationMs,
            'schedules_executed' => $schedulesExecuted,
            'schedules_dead_lettered' => $schedulesDeadLettered,
            'tasks_unlocked' => $tasksUnlocked,
            'stale_recovered' => is_array($queuedAgentSummary) ? (int)($queuedAgentSummary['stale_recovered'] ?? 0) : 0,
            'provider_gate' => is_array($queuedAgentSummary) ? (string)($queuedAgentSummary['provider_gate'] ?? 'unknown') : 'unknown',
            'processed' => $runSummary['processed'],
        ];
        $hist = array_slice($hist, -20);
        $histJson = json_encode($hist, JSON_UNESCAPED_SLASHES) ?: '[]';
        $db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
             VALUES (:id, "hacos_cron_worker_history", :v, "hacos", "Recent HACOS worker execution history (last 20 runs)", NOW())
             ON DUPLICATE KEY UPDATE setting_value = :v2, category = "hacos", updated_at = NOW()',
            ['id' => Security::generateUuid(), 'v' => $histJson, 'v2' => $histJson]
        );
    } catch (Throwable) {
    }
    $emit($runSummary);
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
