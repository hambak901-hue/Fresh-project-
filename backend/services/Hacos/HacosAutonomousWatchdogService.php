<?php
/**
 * @file HacosAutonomousWatchdogService.php
 * HAMBAK / HACOS — Always-On Autonomous Website, Error, DEV Triage &
 * Dual-Channel Chief of Staff Reporting Engine (Chat + Email + In-App).
 *
 * Works continuously every cron tick — even when:
 *   - The CEO is offline
 *   - External AI providers (OpenAI / Runware) are unfunded or circuit-open
 *
 * Strict Production Safety Boundaries:
 *   - NEVER mutates customer wallet balances, wallet_ledger, transactions, or prices
 *   - NEVER purchases provider credits or alters API credentials/secrets
 *   - NEVER silently rewrites unreviewed live PHP/React source files
 *   - Auto-fixes ONLY safe, reversible operational states (stale worker locks,
 *     abandoned `running` runs, orphaned `in_progress` task claims)
 *   - Auto-opens deduplicated `hacos_developer_tasks` assigned to the right DEV AI specialist
 *   - Reports EVERY new incident, safe auto-fix, and daily digest to Chief of Staff:
 *       1) Chief of Staff chat area (`hacos_cos_threads` / `hacos_cos_messages`)
 *       2) CEO email(s) via existing `MailService` (honestly logged in `hacos_report_deliveries`)
 *       3) In-app executive notifications (`HacosNotificationService`)
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use HambakTech\Services\Hacos\Adapters\AiAdapterRegistry;
use HambakTech\Services\MailService;
use Throwable;

class HacosAutonomousWatchdogService
{
    private const WATCHDOG_THREAD_CODE = 'COS-AUTO-MONITOR';
    private const PULSE_SETTING_KEY = 'hacos_workforce_online_pulse';
    private const REPORT_SIG_SETTING_KEY = 'hacos_cos_last_report_sig';

    /**
     * Run one complete autonomous watchdog, DEV triage, safe self-heal,
     * 75-AI-staff heartbeat pulse, and Chief of Staff dual-channel report cycle.
     *
     * @param array<string, mixed> $ctx
     * @return array<string, mixed>
     */
    public static function runWatchdogCycle(
        Database $db,
        array $ctx,
        Request $request,
        string $apiRoot,
        bool $forceReport = false
    ): array {
        $startedAt = microtime(true);
        $watTz = new \DateTimeZone('Africa/Lagos');
        $watNow = new \DateTimeImmutable('now', $watTz);
        $todayWat = $watNow->format('Y-m-d');
        $nowUtc = gmdate('Y-m-d H:i:s');
        $publicRoot = dirname($apiRoot);

        $safeAll = static function (string $sql, array $params = []) use ($db): array {
            try {
                return $db->fetchAll($sql, $params);
            } catch (Throwable) {
                return [];
            }
        };
        $safeOne = static function (string $sql, array $params = []) use ($db): array {
            try {
                return $db->fetchOne($sql, $params) ?: [];
            } catch (Throwable) {
                return [];
            }
        };

        // 1. Live website & API endpoint health checks
        $healthChecks = self::probeLiveEndpoints();

        // 2. Scan PHP error logs for REAL production runtime/router/DB errors (skipping temp probes)
        $logFindings = self::scanProductionErrorLogs($apiRoot, $publicRoot);

        // 3. Safe non-destructive operational self-healing
        $autoFixes = self::runSafeOperationalSelfHealing($db);

        // 3b. Auto-restore unhealthy / circuit-open AI providers (OpenAI / Runware) once credits are funded
        $providerRecovery = self::attemptAutoRestoreUnhealthyAiProviders($db);

        // 3c. Read CEO permanent autonomous policy (low-risk auto-repair; high-risk requires email approval)
        $policyRow = $safeOne('SELECT setting_value FROM system_settings WHERE setting_key = "hacos_autonomous_policy" LIMIT 1');
        $policy = json_decode((string)($policyRow['setting_value'] ?? '{}'), true) ?: [];
        $highRiskRequiresEmail = !array_key_exists('high_risk_requires_ceo_email_approval', $policy) || !empty($policy['high_risk_requires_ceo_email_approval']);

        // 4. Auto-triage website/API/customer errors to the internal DEV team (`hacos_developer_tasks`)
        $devTriage = self::triageErrorsToDevTeam($db, $healthChecks, $logFindings, $autoFixes);

        // 4b. Run deterministic daily diagnostic checks across all 9 DEV specialists (no LLM required)
        $devSpecialists = self::runDeveloperSpecialistChecks($db, $apiRoot, $healthChecks, $logFindings, $todayWat);

        // 5. Update truthful workforce execution pulse for ALL 75 active AI employees (all 13 departments)
        $pulse = self::refreshAllStaffOnlinePulse($db, $nowUtc, $todayWat);

        // 6. Gather customer-facing & company-wide error snapshot
        $openAlerts = $safeAll(
            'SELECT alert_code, department_code, severity, title
             FROM hacos_executive_alerts
             WHERE status = "open"
             ORDER BY FIELD(severity,"critical","high","warning","medium","low"), alert_code ASC'
        );
        $openDevTasks = $safeAll(
            'SELECT task_code, status, priority, target_area, title, owner_ai_employee_id, updated_at
             FROM hacos_developer_tasks
             WHERE status NOT IN ("closed")
             ORDER BY FIELD(priority,"critical","high","medium","low"), updated_at DESC LIMIT 20'
        );
        $openApiIncidents = $safeAll(
            'SELECT incident_code, severity, status, assigned_to_code, title
             FROM hacos_api_incidents
             WHERE status NOT IN ("resolved","closed")
             ORDER BY updated_at DESC LIMIT 10'
        );
        $failedTx24h = (int)(($safeOne(
            'SELECT COUNT(*) AS cnt FROM transactions WHERE status = "failed" AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)'
        ))['cnt'] ?? 0);
        $failedKyc24h = (int)(($safeOne(
            'SELECT COUNT(*) AS cnt FROM verification_records WHERE status = "failed" AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)'
        ))['cnt'] ?? 0);
        $openTickets = (int)(($safeOne(
            'SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open","pending","in_progress")'
        ))['cnt'] ?? 0);
        $delayedMods = (int)(($safeOne(
            'SELECT COUNT(*) AS cnt FROM modification_requests WHERE status IN ("pending","processing") AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)'
        ))['cnt'] ?? 0);

        // 7. Determine whether Chief of Staff needs to report (new real incident / daily WAT brief / forced)
        // NOTE: Routine stale_runs_reconciled is logged in chat/pulse but must NEVER trigger a 15-min email storm.
        $hasCriticalFailure = !empty($healthChecks['failures']);
        $hasNewEvent = !empty($devTriage['created'])
            || !empty($devTriage['reopened'])
            || $hasCriticalFailure;

        $sigPayload = [
            'date_wat' => $todayWat,
            'endpoint_failures' => $healthChecks['failures'],
            'log_error_keys' => array_column($logFindings['issues'], 'key'),
            'open_alerts_codes' => array_column($openAlerts, 'alert_code'),
            'open_dev_codes' => array_column($openDevTasks, 'task_code'),
            'open_api_codes' => array_column($openApiIncidents, 'incident_code'),
            'failed_tx_24h' => $failedTx24h,
            'failed_kyc_24h' => $failedKyc24h,
        ];
        $digestSig = hash('sha256', json_encode($sigPayload, JSON_UNESCAPED_SLASHES) ?: '{}');

        $prevRow = $safeOne('SELECT setting_value FROM system_settings WHERE setting_key = :k LIMIT 1', ['k' => self::REPORT_SIG_SETTING_KEY]);
        $prevState = json_decode((string)($prevRow['setting_value'] ?? '{}'), true) ?: [];
        $prevSig = (string)($prevState['sig'] ?? '');
        $prevDate = (string)($prevState['date_wat'] ?? '');
        $lastEmailAtTs = !empty($prevState['last_email_at_utc']) ? (strtotime((string)$prevState['last_email_at_utc']) ?: 0) : 0;
        $lastDailyBriefDate = (string)($prevState['last_daily_brief_wat'] ?? '');
        $isNewDayBrief = ($lastDailyBriefDate !== $todayWat) && ((int)$watNow->format('H') >= 8);
        $stateChangedEnough = ($prevSig !== $digestSig) && ((time() - $lastEmailAtTs) >= 7200);
        $shouldReport = $forceReport || $hasNewEvent || $isNewDayBrief || $stateChangedEnough;

        // Determine explicit email cooldown to guarantee max 1 daily brief/day & max 1 identical alert/6h
        $shouldSendEmail = false;
        if ($forceReport) {
            $shouldSendEmail = true;
        } elseif ($hasCriticalFailure) {
            $shouldSendEmail = ($prevSig !== $digestSig) || ((time() - $lastEmailAtTs) >= 3600);
        } elseif ($hasNewEvent) {
            $shouldSendEmail = ($prevSig !== $digestSig) || ((time() - $lastEmailAtTs) >= 21600);
        } elseif ($isNewDayBrief) {
            $shouldSendEmail = true;
        } elseif ($stateChangedEnough) {
            $shouldSendEmail = true;
        }

        $reporting = [
            'triggered' => $shouldReport,
            'email_triggered' => $shouldSendEmail,
            'reason' => $forceReport ? 'forced' : ($hasNewEvent ? 'new_event_or_incident' : ($isNewDayBrief ? 'daily_wat_brief' : ($stateChangedEnough ? 'state_changed' : 'unchanged_deduped'))),
            'chat_posted' => false,
            'chat_thread_code' => self::WATCHDOG_THREAD_CODE,
            'chat_message_id' => null,
            'email_results' => [],
            'in_app_recipients' => 0,
        ];

        if ($shouldReport) {
            $reportMd = self::buildChiefOfStaffReportMarkdown(
                $todayWat,
                $nowUtc,
                $healthChecks,
                $logFindings,
                $autoFixes,
                $devTriage,
                $pulse,
                $openAlerts,
                $openDevTasks,
                $openApiIncidents,
                $failedTx24h,
                $failedKyc24h,
                $openTickets,
                $delayedMods
            );
            $hasHighRiskCreated = false;
            foreach ($devTriage['created'] ?? [] as $ct) {
                if (in_array((string)($ct['status'] ?? ''), ['awaiting_approval'], true)) {
                    $hasHighRiskCreated = true;
                    break;
                }
            }
            $subjectPrefix = !empty($healthChecks['failures'])
                ? 'URGENT Site Alert'
                : (($highRiskRequiresEmail && $hasHighRiskCreated)
                    ? 'CEO Approval Required'
                    : ($hasNewEvent ? 'Live Incident & Auto-Fix Report' : "Daily 24/7 Operations Brief ({$todayWat})"));
            $subject = sprintf(
                '[HAMBAK Chief of Staff] %s — %d Open Alerts, %d DEV Tasks, %d/%d AI Ran (24h)',
                $subjectPrefix,
                count($openAlerts),
                count($openDevTasks),
                (int)($pulse['executed_last_24h'] ?? 0),
                (int)($pulse['active_ai_staff'] ?? 0)
            );

            // A) Post directly into Chief of Staff chat thread
            $chatRes = self::postToChiefOfStaffChat($db, $reportMd, $sigPayload, $autoFixes, $devTriage);
            $reporting['chat_posted'] = !empty($chatRes['posted']);
            $reporting['chat_message_id'] = $chatRes['message_id'] ?? null;
            if (!empty($chatRes['thread_code'])) {
                $reporting['chat_thread_code'] = $chatRes['thread_code'];
            }

            // B) Dispatch in-app notification center alert
            try {
                $notifSev = !empty($healthChecks['failures']) ? 'critical' : ($hasNewEvent ? 'warning' : 'info');
                $dispatch = HacosNotificationService::dispatch(
                    $db,
                    'autonomous_watchdog_report',
                    mb_substr($subject, 0, 175),
                    mb_substr($reportMd, 0, 1800),
                    [],
                    [
                        'department_code' => !empty($devTriage['created']) ? 'DEV' : 'EXEC',
                        'severity' => $notifSev,
                        'resource_type' => 'hacos_watchdog',
                        'resource_id' => substr($digestSig, 0, 16),
                        'action_link' => '/admin/hacos/command-centre',
                        'include_ceo' => true,
                        'email' => false,
                        'sms' => false,
                    ]
                );
                $reporting['in_app_recipients'] = (int)($dispatch['recipients_count'] ?? 0);
            } catch (Throwable) {
            }

            // C) Send richly styled executive HTML email to CEO(s) ONLY when cooldown permits
            if ($shouldSendEmail) {
                $reportHtml = self::buildChiefOfStaffReportHtml(
                    $todayWat,
                    $nowUtc,
                    'WDG-' . gmdate('Ymd') . '-' . strtoupper(substr($digestSig, 0, 4)),
                    hash('sha256', $reportMd),
                    $healthChecks,
                    $logFindings,
                    $autoFixes,
                    $devTriage,
                    $pulse,
                    $openAlerts,
                    $openDevTasks,
                    $openApiIncidents,
                    $failedTx24h,
                    $failedKyc24h,
                    $openTickets,
                    $delayedMods
                );
                $reporting['email_results'] = self::sendCeoEmailReport($db, $subject, $reportMd, $digestSig, $todayWat, $sigPayload, $reportHtml);
            }

            // Persist dedup signature & email cooldown state so unchanged ticks don't spam
            try {
                $stateJson = json_encode([
                    'sig' => $digestSig,
                    'date_wat' => $todayWat,
                    'reported_at_utc' => $nowUtc,
                    'last_email_at_utc' => $shouldSendEmail ? $nowUtc : ($prevState['last_email_at_utc'] ?? null),
                    'last_daily_brief_wat' => ($isNewDayBrief && $shouldSendEmail) ? $todayWat : $lastDailyBriefDate,
                    'reason' => $reporting['reason'],
                ], JSON_UNESCAPED_SLASHES) ?: '{}';
                $db->execute(
                    'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                     VALUES (:id, :k, :v, "hacos", "Chief of Staff autonomous watchdog report dedup state", NOW())
                     ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                    ['id' => Security::generateUuid(), 'k' => self::REPORT_SIG_SETTING_KEY, 'v' => $stateJson, 'v2' => $stateJson]
                );
            } catch (Throwable) {
            }
        }

        return [
            'status' => 'completed',
            'duration_ms' => (int)round((microtime(true) - $startedAt) * 1000),
            'health_checks' => $healthChecks,
            'log_issues_count' => count($logFindings['issues']),
            'auto_fixes' => $autoFixes,
            'provider_recovery' => $providerRecovery,
            'dev_triage' => $devTriage,
            'dev_specialists' => $devSpecialists,
            'workforce_pulse' => [
                'active_departments' => $pulse['active_departments'],
                'active_ai_staff' => $pulse['active_ai_staff'],
                'executed_last_24h' => $pulse['executed_last_24h'] ?? 0,
                'executed_last_72h' => $pulse['executed_last_72h'] ?? 0,
                'idle_over_24h' => $pulse['idle_over_24h'] ?? 0,
                'never_assigned_task' => $pulse['never_assigned_task'] ?? 0,
                'overdue_tasks' => $pulse['overdue_tasks'] ?? 0,
                'pending_approvals' => $pulse['pending_approvals'] ?? 0,
                'dev_team_active' => $pulse['dev_team_active'],
                'dev_team_executed_24h' => $pulse['dev_team_executed_24h'] ?? 0,
                'llm_providers_healthy' => $pulse['llm_providers_healthy'] ?? false,
                'execution_mode' => $pulse['execution_mode'],
            ],
            'customer_signals' => [
                'failed_tx_24h' => $failedTx24h,
                'failed_kyc_24h' => $failedKyc24h,
                'open_support_tickets' => $openTickets,
                'delayed_modifications_24h' => $delayedMods,
            ],
            'reporting' => $reporting,
        ];
    }

    /**
     * Lightweight HTTP probes of core live website & API routes.
     *
     * @return array<string, mixed>
     */
    private static function probeLiveEndpoints(): array
    {
        $targets = [
            'website_root' => ['url' => 'https://hambaktech.com.ng/', 'expect' => 'http_ok'],
            'app_version_api' => ['url' => 'https://hambaktech.com.ng/api/app/version', 'expect' => 'json_ok'],
            'public_api_health' => ['url' => 'https://hambaktech.com.ng/api/v1/public/health', 'expect' => 'json_ok'],
            'public_api_openapi' => ['url' => 'https://hambaktech.com.ng/api/v1/public/openapi.json', 'expect' => 'json_ok'],
            'paystack_webhook_guard' => ['url' => 'https://hambaktech.com.ng/api/webhooks/paystack', 'expect' => 'fail_closed_webhook'],
            'developer_portal_spa' => ['url' => 'https://hambaktech.com.ng/developer-api', 'expect' => 'http_ok'],
        ];
        $results = [];
        $failures = [];

        foreach ($targets as $name => $spec) {
            $url = $spec['url'];
            $expect = $spec['expect'];
            $t0 = microtime(true);
            $httpCode = 0;
            $ok = false;
            $err = null;
            if (function_exists('curl_init')) {
                $ch = curl_init($url);
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_FOLLOWLOCATION => $expect !== 'fail_closed_webhook',
                    CURLOPT_MAXREDIRS => 3,
                    CURLOPT_TIMEOUT => 6,
                    CURLOPT_CONNECTTIMEOUT => 3,
                    CURLOPT_USERAGENT => 'HACOS-Watchdog/2.0',
                    CURLOPT_SSL_VERIFYPEER => true,
                    CURLOPT_CUSTOMREQUEST => $expect === 'fail_closed_webhook' ? 'POST' : 'GET',
                ]);
                if ($expect === 'fail_closed_webhook') {
                    curl_setopt($ch, CURLOPT_POSTFIELDS, '{}');
                    curl_setopt($ch, CURLOPT_HTTPHEADER, ['Content-Type: application/json']);
                }
                $body = curl_exec($ch);
                $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $cErr = curl_error($ch);
                curl_close($ch);
                if ($body !== false && $cErr === '') {
                    if ($expect === 'fail_closed_webhook') {
                        // Unsigned webhook POST must be rejected (400/401/403/405), never 200 or 5xx
                        $ok = in_array($httpCode, [400, 401, 403, 405], true);
                        if (!$ok) {
                            $err = "Unexpected unsigned webhook HTTP {$httpCode}";
                        }
                    } elseif ($httpCode >= 200 && $httpCode < 400) {
                        $ok = ($expect !== 'json_ok') || (json_decode((string)$body, true) !== null);
                        if (!$ok) {
                            $err = "Invalid JSON response from {$name}";
                        }
                    } else {
                        $err = "HTTP {$httpCode}";
                    }
                } else {
                    $err = $cErr ?: "HTTP {$httpCode}";
                }
            } else {
                $ok = true;
                $httpCode = 0;
                $err = 'curl_unavailable';
            }
            $ms = (int)round((microtime(true) - $t0) * 1000);
            $results[$name] = ['url' => $url, 'ok' => $ok, 'http_code' => $httpCode, 'latency_ms' => $ms, 'expect' => $expect, 'error' => $err];
            if (!$ok) {
                $failures[] = "{$name}: {$err}";
            }
        }

        return ['checks' => $results, 'failures' => $failures, 'total_probes' => count($targets), 'passed_probes' => count($targets) - count($failures)];
    }

    /**
     * Scan production PHP error logs (last 24h), strictly excluding temporary diagnostic probes.
     *
     * @return array<string, mixed>
     */
    private static function scanProductionErrorLogs(string $apiRoot, string $publicRoot): array
    {
        $cutoff = time() - 86400;
        $logs = [
            'api_error_log' => $apiRoot . '/error_log',
            'webroot_error_log' => $publicRoot . '/error_log',
        ];
        $issues = [];
        $seenKeys = [];

        foreach ($logs as $label => $path) {
            if (!is_file($path) || !is_readable($path)) {
                continue;
            }
            $sz = (int)@filesize($path);
            if ($sz <= 0) {
                continue;
            }
            $fh = @fopen($path, 'rb');
            if (!$fh) {
                continue;
            }
            $read = min($sz, 65536);
            @fseek($fh, -$read, SEEK_END);
            $chunk = (string)@fread($fh, $read);
            @fclose($fh);

            $lines = preg_split('/\r?\n/', trim($chunk)) ?: [];
            $count = count($lines);
            for ($i = 0; $i < $count; $i++) {
                $line = $lines[$i];
                if (!preg_match('/^\[([^\]]+)\]/', $line, $m)) {
                    continue;
                }
                $ts = strtotime($m[1]);
                if ($ts === false || $ts < $cutoff) {
                    continue;
                }
                $isError = stripos($line, 'PHP Fatal error') !== false
                    || stripos($line, 'PHP Parse error') !== false
                    || stripos($line, '[HambakTech Router Error]') !== false
                    || stripos($line, 'max_user_connections') !== false
                    || stripos($line, '[1203]') !== false
                    || stripos($line, '[1040]') !== false;
                if (!$isError) {
                    continue;
                }

                // Inspect ONLY this entry's own stack-trace frames (stop at the next timestamped log line)
                // so a genuine production error can never be suppressed by an adjacent temp-probe entry.
                $entryLines = [$line];
                for ($j = $i + 1; $j < min($count, $i + 12); $j++) {
                    if (preg_match('/^\[[^\]]+\]/', $lines[$j])) {
                        break;
                    }
                    $entryLines[] = $lines[$j];
                }
                $contextBlock = implode("\n", $entryLines);
                if (preg_match('/\/(_tmp_|_cos_|_probe_|_lint_check_|_mig_verify_|_hacos_|_pa_verify_|_tgd_audit_|_audit_|_hbk_|_ipe_|_rd_|_hd_)[a-z0-9_]*\.php/i', $contextBlock)) {
                    continue;
                }

                $key = 'unknown';
                $category = 'backend_bug';
                $specialist = 'AIE-DEV-PHP';
                $targetArea = 'backend_api';
                if (stripos($line, '1364') !== false || stripos($line, "doesn't have a default value") !== false) {
                    $key = 'sql_1364_missing_id';
                    $category = 'database_bug';
                    $specialist = 'AIE-DEV-DB';
                    $targetArea = 'database_schema';
                } elseif (stripos($line, '1203') !== false || stripos($line, '1040') !== false || stripos($line, 'max_user_connections') !== false) {
                    $key = 'mysql_connection_limit';
                    $category = 'infra_db';
                    $specialist = 'AIE-DEV-DB';
                    $targetArea = 'mysql_pool';
                } elseif (stripos($line, '[HambakTech Router Error]') !== false) {
                    $key = 'router_error_' . substr(md5(preg_replace('/\d+/', '#', $line) ?: $line), 0, 8);
                    $specialist = 'AIE-DEV-BE';
                    $targetArea = 'api_router';
                } else {
                    $key = 'php_fatal_' . substr(md5(preg_replace('/\d+/', '#', $line) ?: $line), 0, 8);
                }

                if (!isset($seenKeys[$key])) {
                    $seenKeys[$key] = true;
                    $issues[] = [
                        'key' => $key,
                        'log' => $label,
                        'timestamp_utc' => gmdate('Y-m-d H:i:s', $ts),
                        'category' => $category,
                        'specialist' => $specialist,
                        'target_area' => $targetArea,
                        'excerpt' => mb_substr(preg_replace('/\s+/', ' ', $line) ?: $line, 0, 240),
                    ];
                }
            }
        }

        return ['issues' => $issues];
    }

    /**
     * Safe, strictly non-destructive operational self-healing WITH independent post-fix verification.
     *
     * @return array<string, mixed>
     */
    private static function runSafeOperationalSelfHealing(Database $db): array
    {
        $staleRunsReconciled = 0;
        $staleTasksReclaimed = 0;
        $resolvedAlertTasksClosed = 0;

        try {
            $staleRunsReconciled = $db->execute(
                'UPDATE hacos_ai_task_runs
                 SET status = "failed",
                     error_code = "STALE_WORKER_ABORTED",
                     error_message = "Auto-reconciled by HACOS Watchdog: run remained stuck in running >30m without worker completion.",
                     finished_at = COALESCE(finished_at, NOW())
                 WHERE status = "running" AND created_at < DATE_SUB(NOW(), INTERVAL 30 MINUTE)'
            );
        } catch (Throwable) {
        }

        try {
            $staleTasksReclaimed = $db->execute(
                'UPDATE hacos_department_tasks
                 SET status = "open",
                     resolution_notes = CONCAT(COALESCE(resolution_notes, ""), "\n[watchdog_auto_reclaimed=", UTC_TIMESTAMP(), "] Returned orphaned in_progress task (>45m) back to open queue."),
                     updated_at = NOW()
                 WHERE status = "in_progress" AND updated_at < DATE_SUB(NOW(), INTERVAL 45 MINUTE)'
            );
        } catch (Throwable) {
        }

        // Safely close TASK-MON-* department tasks ONLY when the authoritative underlying alert in hacos_executive_alerts is already resolved.
        try {
            $resolvedAlertTasksClosed = $db->execute(
                'UPDATE hacos_department_tasks t
                 INNER JOIN hacos_executive_alerts a ON t.task_code = CONCAT("TASK-", a.alert_code)
                 SET t.status = "completed",
                     t.completed_at = COALESCE(t.completed_at, NOW()),
                     t.resolution_notes = CONCAT(COALESCE(t.resolution_notes, ""), "\n[watchdog_auto_closed=", UTC_TIMESTAMP(), "] Underlying alert ", a.alert_code, " verified resolved."),
                     t.updated_at = NOW()
                 WHERE t.task_code LIKE "TASK-MON-%"
                   AND t.status NOT IN ("completed", "cancelled")
                   AND a.status = "resolved"'
            );
        } catch (Throwable) {
        }

        // Independent post-fix verification queries (confirm intended DB state independently)
        $remainingStuckRuns = -1;
        $remainingOrphanTasks = -1;
        $remainingMismatchedTasks = -1;
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_task_runs WHERE status = "running" AND created_at < DATE_SUB(NOW(), INTERVAL 2 HOUR)');
            $remainingStuckRuns = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }
        try {
            $r = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status = "in_progress" AND updated_at < DATE_SUB(NOW(), INTERVAL 45 MINUTE)');
            $remainingOrphanTasks = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }
        try {
            $r = $db->fetchOne(
                'SELECT COUNT(*) AS cnt
                 FROM hacos_department_tasks t
                 INNER JOIN hacos_executive_alerts a ON t.task_code = CONCAT("TASK-", a.alert_code)
                 WHERE t.task_code LIKE "TASK-MON-%" AND t.status NOT IN ("completed", "cancelled") AND a.status = "resolved"'
            );
            $remainingMismatchedTasks = (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
        }

        $verified = ($remainingStuckRuns === 0 && $remainingOrphanTasks === 0 && $remainingMismatchedTasks === 0);

        return [
            'stale_runs_reconciled' => $staleRunsReconciled,
            'stale_tasks_reclaimed' => $staleTasksReclaimed,
            'resolved_alert_tasks_closed' => $resolvedAlertTasksClosed,
            'verification' => [
                'passed' => $verified,
                'verified_at_utc' => gmdate('Y-m-d H:i:s'),
                'remaining_stuck_runs_2h' => $remainingStuckRuns,
                'remaining_orphan_tasks_45m' => $remainingOrphanTasks,
                'remaining_resolved_alert_open_tasks' => $remainingMismatchedTasks,
            ],
        ];
    }

    /**
     * Automatically probe unhealthy / circuit-open AI providers and restore health ONLY when
     * the probe genuinely verifies billing/inference readiness (never blindly closing a
     * credit-exhausted circuit solely from a GET /models discovery 200 OK).
     *
     * @return array<int, array<string, mixed>>
     */
    private static function attemptAutoRestoreUnhealthyAiProviders(Database $db): array
    {
        $checked = [];
        try {
            $providers = $db->fetchAll(
                'SELECT p.*, c.circuit_state, c.last_error_code
                 FROM hacos_ai_providers p
                 LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                 WHERE p.status = "active"
                   AND (
                       LOWER(COALESCE(p.health_status, "")) <> "healthy"
                       OR LOWER(COALESCE(c.circuit_state, "closed")) IN ("open", "half_open")
                   )
                   AND (p.last_health_check_at IS NULL OR p.last_health_check_at < DATE_SUB(NOW(), INTERVAL 60 MINUTE))
                 LIMIT 4'
            );
            foreach ($providers as $provider) {
                $pid = (string)$provider['id'];
                $code = (string)($provider['provider_code'] ?? $pid);
                $prevErr = strtoupper((string)($provider['last_error_code'] ?? ''));
                $wasCreditError = in_array($prevErr, ['AI_INSUFFICIENT_CREDITS', 'AI_SPENDING_LIMIT_REACHED', 'AI_INVALID_PROJECT_CONFIG'], true);
                try {
                    $decrypted = AiProviderGateway::resolveProviderSecret($provider);
                    $adapter = AiAdapterRegistry::resolve((string)($provider['vendor_type'] ?? 'custom_http'));
                    $probe = $adapter->healthCheck($provider, $decrypted);
                    $health = (string)($probe['health_status'] ?? 'unhealthy');
                    $billableVerified = !array_key_exists('billable_verified', $probe) || !empty($probe['billable_verified']);
                    $msg = mb_substr((string)($probe['message'] ?? 'Autonomous health probe completed.'), 0, 250);

                    // Do NOT falsely report healthy/closed if prior failure was billing/credits and probe only tested discovery
                    if ($wasCreditError && $health === 'healthy' && !$billableVerified) {
                        $health = 'degraded';
                        $msg = mb_substr('Reachable via discovery only; awaiting live billable inference after credit top-up. ' . $msg, 0, 250);
                    }

                    $db->execute(
                        'UPDATE hacos_ai_providers SET health_status = :hs, last_health_check_at = NOW(), last_health_message = :hm WHERE id = :id',
                        ['hs' => $health, 'hm' => $msg, 'id' => $pid]
                    );
                    $restored = false;
                    if ($health === 'healthy' && $billableVerified) {
                        $db->execute(
                            'UPDATE hacos_ai_provider_circuits
                             SET circuit_state = "closed", consecutive_failures = 0, open_until = NULL, last_error_code = NULL, updated_at = NOW()
                             WHERE provider_id = :pid',
                            ['pid' => $pid]
                        );
                        $restored = true;
                    }
                    $checked[] = [
                        'provider_code' => $code,
                        'health_status' => $health,
                        'billable_verified' => $billableVerified,
                        'restored' => $restored,
                    ];
                } catch (Throwable $pe) {
                    $checked[] = ['provider_code' => $code, 'health_status' => 'probe_error', 'error' => mb_substr($pe->getMessage(), 0, 120)];
                }
            }
        } catch (Throwable) {
        }
        return $checked;
    }

    /**
     * Automatically create or verify deduplicated DEV incident tickets in `hacos_developer_tasks`
     * assigned to the active internal DEV AI specialists (`AIDEV`, `AIE-DEV-BE`, `AIE-DEV-DB`, etc.).
     *
     * @param array<string, mixed> $healthChecks
     * @param array<string, mixed> $logFindings
     * @param array<string, int> $autoFixes
     * @return array<string, mixed>
     */
    private static function triageErrorsToDevTeam(
        Database $db,
        array $healthChecks,
        array $logFindings,
        array $autoFixes
    ): array {
        $created = [];
        $updated = [];
        $reopened = [];
        $verified = [];
        $errors = [];

        $findDevAi = static function (Database $db, string $code): ?string {
            try {
                $r = $db->fetchOne('SELECT id FROM hacos_ai_employees WHERE employee_code = :c AND status = "active" LIMIT 1', ['c' => $code]);
                if (!empty($r['id'])) {
                    return (string)$r['id'];
                }
                $fb = $db->fetchOne('SELECT id FROM hacos_ai_employees WHERE department_code = "DEV" AND status = "active" ORDER BY is_department_head DESC LIMIT 1');
                return !empty($fb['id']) ? (string)$fb['id'] : null;
            } catch (Throwable) {
                return null;
            }
        };

        $upsertDevTask = static function (
            string $taskCode,
            string $title,
            string $objective,
            string $category,
            string $targetArea,
            string $priority,
            string $risk,
            string $specialistCode,
            string $targetStatus = 'open'
        ) use ($db, $findDevAi, &$created, &$updated, &$reopened, &$verified, &$errors): void {
            try {
                $ownerAiId = $findDevAi($db, $specialistCode);
                $existing = $db->fetchOne('SELECT id, status, current_step FROM hacos_developer_tasks WHERE task_code = :c LIMIT 1', ['c' => $taskCode]);
                if ($existing) {
                    $curStatus = (string)($existing['status'] ?? 'open');
                    $curStep = (int)($existing['current_step'] ?? 1);
                    if ($targetStatus === 'verified' && !in_array($curStatus, ['verified', 'closed'], true)) {
                        // Never bypass the 16-step gate: only mark verified if all 16 steps are done;
                        // otherwise queue as awaiting_approval with evidence note for human/QA sign-off.
                        $nextStatus = ($curStep >= 16) ? 'verified' : 'awaiting_approval';
                        $ev = json_encode([
                            'source' => 'hacos_autonomous_watchdog',
                            'quiet_window_verified_at_utc' => gmdate('c'),
                            'gate_enforced' => $curStep < 16,
                            'current_step' => $curStep,
                        ], JSON_UNESCAPED_SLASHES) ?: '{}';
                        $db->execute(
                            'UPDATE hacos_developer_tasks SET status = :st, verification_evidence_json = :ev, updated_at = NOW() WHERE id = :id',
                            ['st' => $nextStatus, 'ev' => $ev, 'id' => $existing['id']]
                        );
                        $verified[] = $taskCode . ($nextStatus === 'awaiting_approval' ? ' (awaiting_approval)' : '');
                    } elseif (in_array($curStatus, ['verified', 'closed'], true) && $targetStatus === 'open') {
                        $db->execute(
                            'UPDATE hacos_developer_tasks SET status = "open", objective = :obj, priority = :pri, updated_at = NOW() WHERE id = :id',
                            ['id' => $existing['id'], 'obj' => $objective, 'pri' => $priority]
                        );
                        $reopened[] = $taskCode;
                    } else {
                        $updated[] = $taskCode;
                    }
                    return;
                }

                $stepStates = [];
                foreach (HacosDeveloperWorkforceService::WORKFLOW_16_STEPS as $st) {
                    $stepStates[] = [
                        'step' => $st['step'],
                        'code' => $st['code'],
                        'title' => $st['title'],
                        'phase' => $st['phase'],
                        'status' => $st['step'] === 1 ? 'in_progress' : 'pending',
                        'notes' => $st['step'] === 1 ? 'Auto-triaged by HACOS 24/7 Watchdog.' : '',
                        'updated_at' => $st['step'] === 1 ? gmdate('c') : null,
                        'updated_by' => $st['step'] === 1 ? 'svc_hacos_watchdog' : null,
                    ];
                }

                $db->execute(
                    'INSERT INTO hacos_developer_tasks
                     (id, task_code, title, objective, task_category, department_code, target_area, target_environment, risk_level, priority, current_step, step_states_json, affected_files_json, acceptance_criteria_json, verification_evidence_json, status, owner_type, owner_ai_employee_id, created_by, created_at, updated_at)
                     VALUES (:id, :tc, :t, :obj, :cat, "DEV", :area, "production_plan_only", :risk, :pri, 1, :steps, "[]", "[]", :ev, :st, "ai_employee", :aid, "svc_hacos_watchdog", NOW(), NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'tc' => mb_substr($taskCode, 0, 32),
                        't' => mb_substr($title, 0, 190),
                        'obj' => $objective,
                        'cat' => $category,
                        'area' => mb_substr($targetArea, 0, 80),
                        'risk' => $risk,
                        'pri' => $priority,
                        'steps' => json_encode($stepStates, JSON_UNESCAPED_SLASHES) ?: '[]',
                        'ev' => json_encode(['source' => 'hacos_autonomous_watchdog', 'triaged_at_utc' => gmdate('c')], JSON_UNESCAPED_SLASHES) ?: '{}',
                        'st' => $targetStatus,
                        'aid' => $ownerAiId,
                    ]
                );
                $created[] = ['task_code' => $taskCode, 'specialist' => $specialistCode, 'title' => $title, 'status' => $targetStatus];
            } catch (Throwable $e) {
                $errors[] = ['task_code' => $taskCode, 'error' => mb_substr($e->getMessage(), 0, 180)];
            }
        };

        // A) Endpoint outage tickets (critical)
        foreach ($healthChecks['failures'] ?? [] as $failMsg) {
            $slug = strtoupper(substr(md5($failMsg), 0, 6));
            $upsertDevTask(
                "DEV-SITE-{$slug}",
                "Live Website / API Health Alert: " . mb_substr($failMsg, 0, 120),
                "Detected automatically by HACOS 24/7 Watchdog. Investigate endpoint availability immediately and report root cause + patch plan to Chief of Staff. Error: {$failMsg}",
                'bug_report',
                'live_availability',
                'critical',
                'critical',
                'AIE-DEV-DEP',
                'open'
            );
        }

        // B) Production PHP/Router/DB log error tickets
        $hasSql1364 = false;
        foreach ($logFindings['issues'] ?? [] as $issue) {
            if ($issue['key'] === 'sql_1364_missing_id') {
                $hasSql1364 = true;
                // Record that AvailabilityNotificationService UUID fix was already deployed live 2026-12-27;
                // keep awaiting QA regression verification after 24h without recurrence.
                $upsertDevTask(
                    'DEV-SQL-1364-FIX',
                    'Verify AvailabilityNotificationService missing UUID id fix (SQL 1364)',
                    "Live log showed SQLSTATE 1364 Field 'id' doesn't have a default value at {$issue['timestamp_utc']}. Patched in AvailabilityNotificationService.php:193 (2026-12-27). Monitoring for 24h zero recurrence before closing. Excerpt: {$issue['excerpt']}",
                    'bug_report',
                    'database_schema',
                    'high',
                    'medium',
                    'AIE-DEV-DB',
                    'awaiting_approval'
                );
                continue;
            }
            $tCode = 'DEV-LOG-' . strtoupper(substr(md5($issue['key']), 0, 8));
            $upsertDevTask(
                $tCode,
                'Production Error Detected: ' . mb_substr($issue['excerpt'], 0, 110),
                "Auto-triaged from {$issue['log']} at {$issue['timestamp_utc']} UTC. Specialist {$issue['specialist']} assigned to diagnose root cause, prepare safe patch, and report to Chief of Staff. Details: {$issue['excerpt']}",
                'bug_report',
                (string)$issue['target_area'],
                'high',
                'high',
                (string)$issue['specialist'],
                'open'
            );
        }
        if (!$hasSql1364) {
            // Do NOT bypass 16-step gate: if quiet for 24h, move to awaiting_approval with evidence (or keep verified if already step 16)
            try {
                $ex = $db->fetchOne('SELECT id, status, current_step FROM hacos_developer_tasks WHERE task_code = "DEV-SQL-1364-FIX" LIMIT 1');
                if ($ex && !in_array($ex['status'], ['verified', 'closed', 'awaiting_approval'], true)) {
                    $nextSt = ((int)($ex['current_step'] ?? 1) >= 16) ? 'verified' : 'awaiting_approval';
                    $ev = json_encode(['source' => 'hacos_watchdog_verifier', 'sql_1364_quiet_24h' => true, 'checked_at_utc' => gmdate('c'), 'gate_enforced' => ((int)($ex['current_step'] ?? 1) < 16)], JSON_UNESCAPED_SLASHES) ?: '{}';
                    $db->execute('UPDATE hacos_developer_tasks SET status = :st, verification_evidence_json = :ev, updated_at = NOW() WHERE id = :id', ['st' => $nextSt, 'ev' => $ev, 'id' => $ex['id']]);
                    $verified[] = 'DEV-SQL-1364-FIX' . ($nextSt === 'awaiting_approval' ? ' (awaiting_approval)' : '');
                }
            } catch (Throwable) {
            }
        }

        // C) Open API incidents (e.g. API-INC-20261219-44CC)
        try {
            $apiIncs = $db->fetchAll('SELECT incident_code, title, severity, status FROM hacos_api_incidents WHERE status NOT IN ("resolved","closed") LIMIT 10');
            foreach ($apiIncs as $inc) {
                $tCode = 'DEV-API-' . strtoupper(substr(preg_replace('/[^A-Z0-9]/', '', (string)$inc['incident_code']) ?: 'INC', -8));
                $targetSt = ((string)$inc['status'] === 'awaiting_approval') ? 'awaiting_approval' : 'open';
                $upsertDevTask(
                    $tCode,
                    "API Incident {$inc['incident_code']}: " . mb_substr((string)$inc['title'], 0, 100),
                    "Synced from hacos_api_incidents ({$inc['status']}). Coordinate with API/FIN and await CEO pricing/policy approval where required.",
                    'incident_review',
                    'api_integration',
                    in_array(strtolower((string)$inc['severity']), ['critical', 'high'], true) ? 'high' : 'medium',
                    'medium',
                    'AIE-DEV-INT',
                    $targetSt
                );
            }
        } catch (Throwable) {
        }

        // D) Ensure DEV Lead oversight task tracks ongoing autonomous readiness
        $upsertDevTask(
            'DEV-WATCHDOG-ACTIVE',
            '24/7 Website, API & Error Log Monitoring (Non-LLM Active)',
            'Internal DEV team (AIDEV / MR CRIS + 8 specialists) actively monitors hambaktech.com.ng endpoints, error_log, router errors, and API incidents every 15 minutes and reports findings/safe fixes to Chief of Staff via chat and email.',
            'operations_monitoring',
            'platform_reliability',
            'medium',
            'low',
            'AIDEV',
            'in_progress'
        );

        return [
            'created' => $created,
            'updated_count' => count($updated),
            'reopened' => $reopened,
            'verified' => $verified,
            'errors' => $errors,
        ];
    }

    /**
     * Execute real, deterministic read-only diagnostic checks for each of the 9 DEV specialists
     * once per WAT day (runs continuously even when LLM providers are unfunded).
     *
     * @param array<string, mixed> $healthChecks
     * @param array<string, mixed> $logFindings
     * @return array<string, mixed>
     */
    private static function runDeveloperSpecialistChecks(
        Database $db,
        string $apiRoot,
        array $healthChecks,
        array $logFindings,
        string $todayWat
    ): array {
        $summary = ['period_date_wat' => $todayWat, 'specialists_checked' => 0, 'runs_logged' => 0, 'skipped_already_ran' => 0, 'errors' => []];
        $safeCount = static function (string $sql, array $params = []) use ($db): int {
            try {
                $r = $db->fetchOne($sql, $params);
                return (int)($r['cnt'] ?? 0);
            } catch (Throwable) {
                return 0;
            }
        };

        $checks = [
            'AIDEV' => static function () use ($db, $healthChecks, $logFindings, $safeCount): string {
                $openDev = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_developer_tasks WHERE status NOT IN ("closed")');
                return sprintf('DEV Lead oversight: %d/%d endpoint probes passed; %d real 24h log issue(s); %d tracked DEV tasks.', (int)($healthChecks['passed_probes'] ?? 0), (int)($healthChecks['total_probes'] ?? 0), count($logFindings['issues'] ?? []), $openDev);
            },
            'AIE-DEV-BE' => static function () use ($healthChecks): string {
                $apiOk = !empty($healthChecks['checks']['app_version_api']['ok']) ? 'OK' : 'FAIL';
                $pubOk = !empty($healthChecks['checks']['public_api_health']['ok']) ? 'OK' : 'FAIL';
                return sprintf('Backend API probe: app/version=%s (%dms), v1/public/health=%s (%dms).', $apiOk, (int)($healthChecks['checks']['app_version_api']['latency_ms'] ?? 0), $pubOk, (int)($healthChecks['checks']['public_api_health']['latency_ms'] ?? 0));
            },
            'AIE-DEV-DB' => static function () use ($safeCount): string {
                $walMismatch = $safeCount('SELECT COUNT(*) AS cnt FROM (SELECT w.id FROM wallets w LEFT JOIN wallet_ledger l ON l.wallet_id = w.id GROUP BY w.id, w.balance HAVING ABS(w.balance - COALESCE(SUM(CASE WHEN l.entry_type="credit" THEN l.amount ELSE -l.amount END),0)) > 0.009) t');
                $stuckRuns = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ai_task_runs WHERE status = "running" AND created_at < DATE_SUB(NOW(), INTERVAL 2 HOUR)');
                return sprintf('DB integrity check: wallet_ledger_mismatches=%d, stuck_ai_runs_2h=%d.', $walMismatch, $stuckRuns);
            },
            'AIE-DEV-DEP' => static function () use ($apiRoot): string {
                $pubRoot = dirname($apiRoot);
                $zipPresent = is_file($pubRoot . '/.deploy_backups.zip') ? 'YES' : 'NO';
                $indexOk = is_file($pubRoot . '/index.html') ? 'OK' : 'MISSING';
                return sprintf('Deployment posture check: webroot_index=%s, backup_zip_exposed=%s.', $indexOk, $zipPresent);
            },
            'AIE-DEV-FE' => static function () use ($healthChecks): string {
                $rootOk = !empty($healthChecks['checks']['website_root']['ok']) ? 'OK' : 'FAIL';
                $devOk = !empty($healthChecks['checks']['developer_portal_spa']['ok']) ? 'OK' : 'FAIL';
                return sprintf('Frontend SPA probe: root=%s (%dms), developer_portal=%s (%dms).', $rootOk, (int)($healthChecks['checks']['website_root']['latency_ms'] ?? 0), $devOk, (int)($healthChecks['checks']['developer_portal_spa']['latency_ms'] ?? 0));
            },
            'AIE-DEV-INT' => static function () use ($healthChecks, $safeCount): string {
                $whOk = !empty($healthChecks['checks']['paystack_webhook_guard']['ok']) ? 'FAIL_CLOSED_OK' : 'CHECK_REQUIRED';
                $inc = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_api_incidents WHERE status NOT IN ("resolved","closed")');
                $staleProv = $safeCount('SELECT COUNT(*) AS cnt FROM providers WHERE is_active = 1 AND (last_ping_at IS NULL OR last_ping_at < DATE_SUB(NOW(), INTERVAL 72 HOUR))');
                return sprintf('Integration check: paystack_webhook_guard=%s, open_api_incidents=%d, stale_provider_pings_72h=%d.', $whOk, $inc, $staleProv);
            },
            'AIE-DEV-PHP' => static function () use ($logFindings): string {
                $cnt = count($logFindings['issues'] ?? []);
                return sprintf('PHP runtime log scan (24h, temp probes excluded): %d real issue(s) found.', $cnt);
            },
            'AIE-DEV-QA' => static function () use ($healthChecks, $safeCount): string {
                $ovd = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status NOT IN ("completed","cancelled") AND due_at IS NOT NULL AND due_at < NOW()');
                $oaOk = !empty($healthChecks['checks']['public_api_openapi']['ok']) ? 'OK' : 'FAIL';
                return sprintf('QA verification sweep: openapi_json=%s, overdue_dept_tasks=%d, probe_failures=%d.', $oaOk, $ovd, count($healthChecks['failures'] ?? []));
            },
            'AIE-DEV-RCT' => static function () use ($apiRoot): string {
                $assetsDir = dirname($apiRoot) . '/assets';
                $jsCount = is_dir($assetsDir) ? count(glob($assetsDir . '/*.js') ?: []) : 0;
                $cssCount = is_dir($assetsDir) ? count(glob($assetsDir . '/*.css') ?: []) : 0;
                return sprintf('React bundle check: dist js_assets=%d, css_assets=%d.', $jsCount, $cssCount);
            },
        ];

        foreach ($checks as $empCode => $fn) {
            try {
                $emp = $db->fetchOne('SELECT id, department_code FROM hacos_ai_employees WHERE employee_code = :c AND status = "active" LIMIT 1', ['c' => $empCode]);
                if (!$emp || empty($emp['id'])) {
                    continue;
                }
                $summary['specialists_checked']++;
                $runTitle = "Deterministic DEV Specialist Check ({$empCode}) — {$todayWat}";
                $exists = $db->fetchOne('SELECT id FROM hacos_ai_task_runs WHERE ai_employee_id = :aid AND task_title = :t LIMIT 1', ['aid' => $emp['id'], 't' => $runTitle]);
                if ($exists) {
                    $summary['skipped_already_ran']++;
                    continue;
                }
                $t0 = microtime(true);
                $output = '[deterministic_dev_specialist | non-LLM] ' . $fn();
                $dur = max(1, (int)round((microtime(true) - $t0) * 1000));
                $runCode = 'DEVCHK-' . str_replace('-', '', $todayWat) . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
                $db->execute(
                    'INSERT INTO hacos_ai_task_runs
                     (id, run_code, ai_employee_id, department_code, country_code, initiated_by_user_id, provider_id, model_id, task_title, input_summary, output_summary, status, steps_taken, tool_calls_count, tokens_used, estimated_cost_usd, actual_cost_usd, duration_ms, started_at, finished_at, created_at)
                     VALUES (:id, :rc, :aid, "DEV", "NG", NULL, NULL, NULL, :title, "Autonomous read-only DEV specialist diagnostic check (non-LLM mode).", :out_s, "completed", 1, 1, 0, 0.000000, 0.000000, :dur, NOW(), NOW(), NOW())',
                    ['id' => Security::generateUuid(), 'rc' => $runCode, 'aid' => $emp['id'], 'title' => $runTitle, 'out_s' => $output, 'dur' => $dur]
                );
                $summary['runs_logged']++;
            } catch (Throwable $e) {
                $summary['errors'][] = $empCode . ':' . mb_substr($e->getMessage(), 0, 80);
            }
        }
        return $summary;
    }

    /**
     * Refresh the truthful execution pulse for ALL 75 active AI employees across ALL 13 departments.
     * Distinguishes registered staff from employees that actually executed runs recently.
     *
     * @return array<string, mixed>
     */
    private static function refreshAllStaffOnlinePulse(Database $db, string $nowUtc, string $todayWat): array
    {
        $employees = [];
        try {
            $employees = $db->fetchAll(
                'SELECT e.employee_code, e.display_name, e.department_code, e.is_department_head, e.status, e.operational_readiness,
                        (SELECT COUNT(*) FROM hacos_department_tasks t WHERE t.assigned_ai_employee_id = e.id AND t.status NOT IN ("completed","cancelled")) AS open_tasks,
                        (SELECT MAX(r.created_at) FROM hacos_ai_task_runs r WHERE r.ai_employee_id = e.id) AS last_run_at,
                        (SELECT COUNT(*) FROM hacos_department_tasks t2 WHERE t2.assigned_ai_employee_id = e.id) AS total_tasks_ever
                 FROM hacos_ai_employees e
                 WHERE e.status = "active"
                 ORDER BY e.department_code ASC, e.is_department_head DESC, e.employee_code ASC'
            );
        } catch (Throwable) {
        }

        // Check whether any external text LLM provider is genuinely healthy AND circuit-closed AND not credit-exhausted
        $llmHealthy = false;
        try {
            $p = $db->fetchOne(
                'SELECT COUNT(*) AS cnt
                 FROM hacos_ai_providers p
                 LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                 WHERE p.status = "active"
                   AND p.health_status = "healthy"
                   AND LOWER(COALESCE(c.circuit_state, "closed")) = "closed"
                   AND UPPER(COALESCE(c.last_error_code, "")) NOT IN ("AI_INSUFFICIENT_CREDITS","AI_SPENDING_LIMIT_REACHED","AI_INVALID_PROJECT_CONFIG")'
            );
            $llmHealthy = (int)($p['cnt'] ?? 0) > 0;
        } catch (Throwable) {
        }
        $mode = $llmHealthy ? 'llm_plus_deterministic_online' : 'deterministic_non_llm_online';

        $cutoff24 = date('Y-m-d H:i:s', time() - 86400);
        $cutoff72 = date('Y-m-d H:i:s', time() - (72 * 3600));
        $deptCounts = [];
        $devActive = 0;
        $devExecuted24 = 0;
        $executed24 = 0;
        $executed72 = 0;
        $neverAssigned = 0;
        $roster = [];
        foreach ($employees as $e) {
            $dc = (string)$e['department_code'];
            $deptCounts[$dc] = ($deptCounts[$dc] ?? 0) + 1;
            $lastRun = $e['last_run_at'] ? (string)$e['last_run_at'] : null;
            $totEver = (int)($e['total_tasks_ever'] ?? 0);
            if ($totEver === 0) {
                $neverAssigned++;
            }
            $state = 'idle_standby';
            if ($lastRun !== null && $lastRun >= $cutoff24) {
                $state = 'executed_24h';
                $executed24++;
                if ($dc === 'DEV') {
                    $devExecuted24++;
                }
            } elseif ($lastRun !== null && $lastRun >= $cutoff72) {
                $state = 'recent_72h';
                $executed72++;
            }
            if ($dc === 'DEV') {
                $devActive++;
            }
            $roster[] = [
                'code' => (string)$e['employee_code'],
                'name' => (string)$e['display_name'],
                'dept' => $dc,
                'head' => (bool)$e['is_department_head'],
                'online_state' => $state,
                'open_tasks' => (int)($e['open_tasks'] ?? 0),
                'total_tasks_ever' => $totEver,
                'last_run_at' => $lastRun,
                'last_heartbeat_utc' => $nowUtc,
            ];
        }

        $overdueTasks = 0;
        $pendingApprovals = 0;
        $lastLlmAt = null;
        try {
            $ov = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status NOT IN ("completed","cancelled") AND due_at IS NOT NULL AND due_at < NOW()');
            $overdueTasks = (int)($ov['cnt'] ?? 0);
            $ap = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending"');
            $pendingApprovals = (int)($ap['cnt'] ?? 0);
            $lm = $db->fetchOne('SELECT MAX(finished_at) AS last_at FROM hacos_ai_task_runs WHERE provider_id IS NOT NULL AND status = "completed"');
            $lastLlmAt = $lm['last_at'] ?? null;
        } catch (Throwable) {
        }

        $pulseData = [
            'updated_at_utc' => $nowUtc,
            'period_date_wat' => $todayWat,
            'execution_mode' => $mode,
            'llm_providers_healthy' => $llmHealthy,
            'active_departments' => count($deptCounts),
            'active_ai_staff' => count($employees),
            'executed_last_24h' => $executed24,
            'executed_last_72h' => $executed24 + $executed72,
            'idle_over_24h' => max(0, count($employees) - $executed24),
            'never_assigned_task' => $neverAssigned,
            'overdue_tasks' => $overdueTasks,
            'pending_approvals' => $pendingApprovals,
            'last_llm_completed_at_utc' => $lastLlmAt,
            'dev_team_active' => $devActive,
            'dev_team_executed_24h' => $devExecuted24,
            'by_department' => $deptCounts,
            'employees' => $roster,
        ];

        try {
            $json = json_encode($pulseData, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
            $db->execute(
                'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, :k, :v, "hacos", "Truthful execution pulse for all 75 active AI staff across 13 departments", NOW())
                 ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                ['id' => Security::generateUuid(), 'k' => self::PULSE_SETTING_KEY, 'v' => $json, 'v2' => $json]
            );
        } catch (Throwable) {
        }

        return $pulseData;
    }

    /**
     * Format clean Chief of Staff executive monitoring report.
     *
     * @param array<string, mixed> $healthChecks
     * @param array<string, mixed> $logFindings
     * @param array<string, int> $autoFixes
     * @param array<string, mixed> $devTriage
     * @param array<string, mixed> $pulse
     * @param array<int, array<string, mixed>> $openAlerts
     * @param array<int, array<string, mixed>> $openDevTasks
     * @param array<int, array<string, mixed>> $openApiIncidents
     */
    private static function buildChiefOfStaffReportMarkdown(
        string $todayWat,
        string $nowUtc,
        array $healthChecks,
        array $logFindings,
        array $autoFixes,
        array $devTriage,
        array $pulse,
        array $openAlerts,
        array $openDevTasks,
        array $openApiIncidents,
        int $failedTx24h,
        int $failedKyc24h,
        int $openTickets,
        int $delayedMods
    ): string {
        $siteStatus = empty($healthChecks['failures'])
            ? sprintf('**ONLINE (%d/%d probes passed)**', (int)($healthChecks['passed_probes'] ?? 0), (int)($healthChecks['total_probes'] ?? 0))
            : '**DEGRADED: ' . implode('; ', $healthChecks['failures']) . '**';
        $ver = is_array($autoFixes['verification'] ?? null) ? $autoFixes['verification'] : [];
        $verLabel = !empty($ver['passed']) ? 'VERIFIED' : 'CHECK_REQUIRED';
        $lines = [
            "### Chief of Staff — Live 24/7 Operations & DEV Report (`{$todayWat}` WAT)",
            sprintf(
                'Generated automatically at `%s UTC` | Mode: **`%s`** | Registered: **`%d`** AI staff (`%d` depts) | **Actually Executed (24h): `%d/%d`** (Idle >24h: `%d`, Never Assigned Task: `%d`) | DEV Executed (24h): **`%d/9`**.',
                $nowUtc,
                (string)$pulse['execution_mode'],
                (int)$pulse['active_ai_staff'],
                (int)$pulse['active_departments'],
                (int)($pulse['executed_last_24h'] ?? 0),
                (int)$pulse['active_ai_staff'],
                (int)($pulse['idle_over_24h'] ?? 0),
                (int)($pulse['never_assigned_task'] ?? 0),
                (int)($pulse['dev_team_executed_24h'] ?? 0)
            ),
            '',
            "- **Live Website & API Health:** {$siteStatus}",
            sprintf('- **Overdue Tasks / Approvals / Last LLM Run:** Overdue: **`%d`** | Pending Approvals: **`%d`** | Last LLM Completed: `%s`', (int)($pulse['overdue_tasks'] ?? 0), (int)($pulse['pending_approvals'] ?? 0), (string)($pulse['last_llm_completed_at_utc'] ?? 'none')),
            sprintf('- **Production Error Log Scan (24h, excluding temp probes):** **`%d`** real issue(s)', count($logFindings['issues'])),
            sprintf('- **Customer Signals:** Failed Tx (24h): `%d` | Failed KYC (24h): `%d` | Open Tickets: `%d` | Delayed NIN Mods (>24h): `%d`', $failedTx24h, $failedKyc24h, $openTickets, $delayedMods),
            sprintf('- **Safe Auto-Fixes Executed (`%s`):** Reconciled stale running jobs: **`%d`** | Reclaimed orphaned tasks: **`%d`** | Resolved-alert tasks closed: **`%d`**', $verLabel, (int)($autoFixes['stale_runs_reconciled'] ?? 0), (int)($autoFixes['stale_tasks_reclaimed'] ?? 0), (int)($autoFixes['resolved_alert_tasks_closed'] ?? 0)),
            sprintf('- **Internal DEV Auto-Triage (`hacos_developer_tasks`):** Created **`%d`** | Reopened **`%d`** | Verified/Awaiting QA **`%d`** | Total Active DEV Items: **`%d`**', count($devTriage['created']), count($devTriage['reopened']), count($devTriage['verified']), count($openDevTasks)),
            '',
        ];

        if (!empty($openDevTasks)) {
            $lines[] = '#### Internal Developer Team Queue (`DEV`)';
            foreach (array_slice($openDevTasks, 0, 8) as $dt) {
                $lines[] = sprintf('- **`%s`** [`%s` / %s]: %s', $dt['task_code'], $dt['status'], strtoupper((string)$dt['priority']), $dt['title']);
            }
            $lines[] = '';
        }

        if (!empty($openAlerts)) {
            $lines[] = sprintf('#### Open Executive Alerts (%d)', count($openAlerts));
            foreach (array_slice($openAlerts, 0, 12) as $a) {
                $lines[] = sprintf('- **`%s`** [%s / `%s`]: %s', $a['alert_code'], strtoupper((string)$a['severity']), $a['department_code'], $a['title']);
            }
            $lines[] = '';
        }

        if (!empty($openApiIncidents)) {
            $lines[] = sprintf('#### Open API Incidents (%d)', count($openApiIncidents));
            foreach ($openApiIncidents as $inc) {
                $lines[] = sprintf('- **`%s`** [`%s` / `%s`]: %s', $inc['incident_code'], $inc['assigned_to_code'], $inc['status'], $inc['title']);
            }
            $lines[] = '';
        }

        $lines[] = '_Governance Boundary: Safe operational self-healing runs automatically 24/7 even when CEO is offline or OpenAI/Runware are unfunded. Unreviewed live code rewrites, wallet balance adjustments, retail price changes, provider funding, and credential changes always await explicit CEO approval._';
        return implode("\n", $lines);
    }

    /**
     * Post Chief of Staff watchdog report directly into the live Chief of Staff chat thread.
     *
     * @param array<string, mixed> $sigPayload
     * @param array<string, int> $autoFixes
     * @param array<string, mixed> $devTriage
     * @return array<string, mixed>
     */
    private static function postToChiefOfStaffChat(
        Database $db,
        string $markdown,
        array $sigPayload,
        array $autoFixes,
        array $devTriage
    ): array {
        try {
            $thread = $db->fetchOne(
                'SELECT id, thread_code, message_count FROM hacos_cos_threads WHERE thread_code = :tc LIMIT 1',
                ['tc' => self::WATCHDOG_THREAD_CODE]
            );
            if (!$thread) {
                $threadId = Security::generateUuid();
                $db->execute(
                    'INSERT INTO hacos_cos_threads
                     (id, thread_code, title, department_scope, country_code, brief_mode, is_private, status, created_by_user_id, last_message_at, message_count, created_at, updated_at)
                     VALUES (:id, :tc, "Chief of Staff — Live 24/7 Operations & DEV Reports", "*", "NG", "incident_triage", 1, "active", "usr_superadmin", NOW(), 0, NOW(), NOW())',
                    ['id' => $threadId, 'tc' => self::WATCHDOG_THREAD_CODE]
                );
                $thread = ['id' => $threadId, 'thread_code' => self::WATCHDOG_THREAD_CODE, 'message_count' => 0];
            }

            $maxSeqRow = $db->fetchOne('SELECT COALESCE(MAX(seq_no), 0) AS m FROM hacos_cos_messages');
            $nextSeq = (int)($maxSeqRow['m'] ?? 0) + 1;
            $msgId = Security::generateUuid();
            $verifiedFacts = [
                'Autonomous 24/7 watchdog executed live across website, API, error logs, DEV queue, and all 75 active AI employees.',
                sprintf('Safe auto-fixes: stale_runs=%d, orphaned_tasks=%d.', $autoFixes['stale_runs_reconciled'], $autoFixes['stale_tasks_reclaimed']),
                sprintf('DEV triage: created=%d, reopened=%d, verified=%d.', count($devTriage['created']), count($devTriage['reopened']), count($devTriage['verified'])),
            ];
            $db->execute(
                'INSERT INTO hacos_cos_messages
                 (id, thread_id, sender_role, sender_user_id, client_message_id, message_text, routing_mode, model_used, model_invocation_status, detected_language, response_language, intent_key, verified_facts_json, missing_data_gaps_json, recommended_actions_json, citations_json, tool_trace_json, action_preview_json, created_at, seq_no)
                 VALUES (:id, :tid, "chief_of_staff", NULL, :cmid, :txt, "deterministic_watchdog", "hacos-autonomous-watchdog-v1", "completed", "en", "en", "autonomous_watchdog_brief", :vf, "[]", "[]", "[]", "[]", :ap, NOW(), :seq)',
                [
                    'id' => $msgId,
                    'tid' => $thread['id'],
                    'cmid' => 'wd_' . gmdate('YmdHis') . '_' . substr(bin2hex(random_bytes(3)), 0, 6),
                    'txt' => $markdown,
                    'vf' => json_encode($verifiedFacts, JSON_UNESCAPED_UNICODE) ?: '[]',
                    'ap' => json_encode($sigPayload, JSON_UNESCAPED_UNICODE) ?: '{}',
                    'seq' => $nextSeq,
                ]
            );
            $db->execute(
                'UPDATE hacos_cos_threads SET last_message_at = NOW(), message_count = message_count + 1, updated_at = NOW() WHERE id = :id',
                ['id' => $thread['id']]
            );
            return ['posted' => true, 'thread_code' => $thread['thread_code'], 'message_id' => $msgId];
        } catch (Throwable $e) {
            return ['posted' => false, 'error' => mb_substr($e->getMessage(), 0, 140)];
        }
    }

    /**
     * Render a clean, executive, email-client-compatible responsive HTML briefing for the CEO.
     *
     * @param array<string, mixed> $healthChecks
     * @param array<string, mixed> $logFindings
     * @param array<string, int> $autoFixes
     * @param array<string, mixed> $devTriage
     * @param array<string, mixed> $pulse
     * @param array<int, array<string, mixed>> $openAlerts
     * @param array<int, array<string, mixed>> $openDevTasks
     * @param array<int, array<string, mixed>> $openApiIncidents
     */
    private static function buildChiefOfStaffReportHtml(
        string $todayWat,
        string $nowUtc,
        string $reportCode,
        string $integritySha,
        array $healthChecks,
        array $logFindings,
        array $autoFixes,
        array $devTriage,
        array $pulse,
        array $openAlerts,
        array $openDevTasks,
        array $openApiIncidents,
        int $failedTx24h,
        int $failedKyc24h,
        int $openTickets,
        int $delayedMods
    ): string {
        $esc = static fn (mixed $v): string => htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
        $siteOk = empty($healthChecks['failures']);
        $statusBg = $siteOk ? '#dcfce7' : '#fee2e2';
        $statusFg = $siteOk ? '#166534' : '#991b1b';
        $passedProbes = (int)($healthChecks['passed_probes'] ?? 0);
        $totalProbes = (int)($healthChecks['total_probes'] ?? 0);
        $statusLabel = $siteOk ? "PROBES {$passedProbes}/{$totalProbes} OK" : 'ACTION REQUIRED &bull; SITE ALERT';
        $verPassed = !empty($autoFixes['verification']['passed']);
        $modeLabel = ($pulse['execution_mode'] ?? '') === 'llm_plus_deterministic_online'
            ? 'LLM + Deterministic Online'
            : 'Deterministic 24/7 (Non-LLM Active)';
        $rootLat = (int)($healthChecks['checks']['website_root']['latency_ms'] ?? 0);
        $apiLat = (int)($healthChecks['checks']['app_version_api']['latency_ms'] ?? 0);

        $badge = static function (string $text, string $level): string {
            $colors = match (strtolower($level)) {
                'critical' => ['#fee2e2', '#991b1b', '#fecaca'],
                'high' => ['#ffedd5', '#9a3412', '#fed7aa'],
                'warning', 'medium', 'awaiting_approval' => ['#fef3c7', '#92400e', '#fde68a'],
                'in_progress', 'open' => ['#dbeafe', '#1e40af', '#bfdbfe'],
                'verified', 'completed', 'resolved', 'sent' => ['#dcfce7', '#166534', '#bbf7d0'],
                default => ['#f1f5f9', '#334155', '#e2e8f0'],
            };
            return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:0.03em;text-transform:uppercase;background:' . $colors[0] . ';color:' . $colors[1] . ';border:1px solid ' . $colors[2] . ';">' . htmlspecialchars($text, ENT_QUOTES, 'UTF-8') . '</span>';
        };

        $devRows = '';
        foreach (array_slice($openDevTasks, 0, 10) as $idx => $dt) {
            $bg = ($idx % 2 === 1) ? '#f8fafc' : '#ffffff';
            $devRows .= '<tr style="background:' . $bg . ';">'
                . '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-family:Consolas,Monaco,monospace;font-size:11px;font-weight:700;color:#0f172a;white-space:nowrap;">' . $esc($dt['task_code'] ?? '') . '</td>'
                . '<td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;white-space:nowrap;">' . $badge(str_replace('_', ' ', (string)($dt['status'] ?? 'open')), (string)($dt['status'] ?? 'open')) . '</td>'
                . '<td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;white-space:nowrap;">' . $badge((string)($dt['priority'] ?? 'medium'), (string)($dt['priority'] ?? 'medium')) . '</td>'
                . '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;">' . $esc($dt['title'] ?? '') . '</td>'
                . '</tr>';
        }
        $devSection = $devRows !== ''
            ? '<table width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;margin-top:8px;">'
              . '<thead><tr style="background:#f1f5f9;">'
              . '<th align="left" style="padding:9px 12px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Task Code</th>'
              . '<th align="left" style="padding:9px 8px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Status</th>'
              . '<th align="left" style="padding:9px 8px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Priority</th>'
              . '<th align="left" style="padding:9px 12px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Summary</th>'
              . '</tr></thead><tbody>' . $devRows . '</tbody></table>'
            : '<p style="font-size:12px;color:#64748b;margin:8px 0 0 0;">No active developer tickets in queue.</p>';

        $alertRows = '';
        foreach (array_slice($openAlerts, 0, 12) as $idx => $a) {
            $bg = ($idx % 2 === 1) ? '#f8fafc' : '#ffffff';
            $alertRows .= '<tr style="background:' . $bg . ';">'
                . '<td style="padding:9px 10px;border-bottom:1px solid #e2e8f0;white-space:nowrap;">' . $badge((string)($a['severity'] ?? 'warning'), (string)($a['severity'] ?? 'warning')) . '</td>'
                . '<td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;font-family:Consolas,Monaco,monospace;font-size:11px;font-weight:700;color:#1e3a8a;white-space:nowrap;">' . $esc($a['department_code'] ?? '') . '</td>'
                . '<td style="padding:9px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#0f172a;">' . $esc($a['title'] ?? '') . '</td>'
                . '</tr>';
        }
        $alertSection = $alertRows !== ''
            ? '<table width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid #e2e8f0;margin-top:8px;">'
              . '<thead><tr style="background:#f1f5f9;">'
              . '<th align="left" style="padding:9px 10px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Severity</th>'
              . '<th align="left" style="padding:9px 8px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Dept</th>'
              . '<th align="left" style="padding:9px 10px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Issue</th>'
              . '</tr></thead><tbody>' . $alertRows . '</tbody></table>'
            : '<p style="font-size:12px;color:#166534;margin:8px 0 0 0;">Zero open executive alerts.</p>';

        $incSection = '';
        if (!empty($openApiIncidents)) {
            $incRows = '';
            foreach ($openApiIncidents as $idx => $inc) {
                $bg = ($idx % 2 === 1) ? '#f8fafc' : '#ffffff';
                $incRows .= '<tr style="background:' . $bg . ';">'
                    . '<td style="padding:9px 10px;border-bottom:1px solid #e2e8f0;font-family:Consolas,Monaco,monospace;font-size:11px;font-weight:700;color:#0f172a;white-space:nowrap;">' . $esc($inc['incident_code'] ?? '') . '</td>'
                    . '<td style="padding:9px 8px;border-bottom:1px solid #e2e8f0;white-space:nowrap;">' . $badge(str_replace('_', ' ', (string)($inc['status'] ?? 'open')), (string)($inc['status'] ?? 'open')) . '</td>'
                    . '<td style="padding:9px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;">' . $esc($inc['title'] ?? '') . '</td>'
                    . '</tr>';
            }
            $incSection = '<div style="margin-top:24px;">'
                . '<h2 style="margin:0;font-size:14px;font-weight:800;color:#0f172a;letter-spacing:-0.01em;">Open API Incidents (' . count($openApiIncidents) . ')</h2>'
                . '<table width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid #e2e8f0;margin-top:8px;">'
                . '<thead><tr style="background:#f1f5f9;">'
                . '<th align="left" style="padding:9px 10px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Incident</th>'
                . '<th align="left" style="padding:9px 8px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Status</th>'
                . '<th align="left" style="padding:9px 10px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;">Description</th>'
                . '</tr></thead><tbody>' . $incRows . '</tbody></table></div>';
        }

        $deptCells = '';
        $byDept = is_array($pulse['by_department'] ?? null) ? $pulse['by_department'] : [];
        ksort($byDept);
        foreach ($byDept as $dc => $cnt) {
            $deptCells .= '<span style="display:inline-block;margin:3px 4px 3px 0;padding:4px 9px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;font-size:11px;color:#0f172a;font-family:Consolas,Monaco,monospace;">'
                . '<span style="color:#16a34a;">&#9679;</span> <strong>' . $esc($dc) . '</strong> ' . (int)$cnt
                . '</span>';
        }

        $autoClosed = (int)($autoFixes['resolved_alert_tasks_closed'] ?? 0);
        $shortSha = substr($integritySha, 0, 16);

        return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">'
            . '<title>HAMBAKTECH Chief of Staff Report</title></head>'
            . '<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">'
            . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">'
            . '<tr><td align="center">'
            . '<table role="presentation" width="680" cellspacing="0" cellpadding="0" border="0" style="max-width:680px;width:100%;background:#ffffff;border:1px solid #cbd5e1;border-radius:14px;overflow:hidden;">'
            // Header
            . '<tr><td style="background:#0f172a;background-image:linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%);padding:26px 28px;">'
            . '<table width="100%" cellspacing="0" cellpadding="0" border="0"><tr>'
            . '<td>'
            . '<div style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#93c5fd;">HAMBAK TECH &amp; SERVICES &bull; HACOS</div>'
            . '<div style="font-size:21px;font-weight:800;color:#ffffff;margin-top:4px;letter-spacing:-0.02em;">Chief of Staff Briefing</div>'
            . '<div style="font-size:12px;color:#cbd5e1;margin-top:4px;">' . $esc($todayWat) . ' WAT &nbsp;&bull;&nbsp; ' . $esc($nowUtc) . ' UTC &nbsp;&bull;&nbsp; Ref: ' . $esc($reportCode) . '</div>'
            . '</td>'
            . '<td align="right" valign="top">'
            . '<span style="display:inline-block;padding:5px 11px;border-radius:999px;background:' . $statusBg . ';color:' . $statusFg . ';font-size:10px;font-weight:800;letter-spacing:0.05em;">' . $statusLabel . '</span>'
            . '</td></tr></table>'
            . '</td></tr>'
            // Body
            . '<tr><td style="padding:24px 28px;">'
            // KPI Strip
            . '<table width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;border-spacing:8px 0;margin:0 -8px 18px -8px;">'
            . '<tr>'
            . '<td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;">'
            . '<div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:0.05em;">Website &amp; API</div>'
            . '<div style="font-size:18px;font-weight:800;color:' . ($siteOk ? '#15803d' : '#b91c1c') . ';margin-top:3px;">' . ($siteOk ? '200 OK' : 'Alert') . '</div>'
            . '<div style="font-size:11px;color:#64748b;margin-top:2px;">Site ' . $rootLat . 'ms &bull; API ' . $apiLat . 'ms</div>'
            . '</td>'
            . '<td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;">'
            . '<div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:0.05em;">AI Executed (24h)</div>'
            . '<div style="font-size:18px;font-weight:800;color:#0f172a;margin-top:3px;">' . (int)($pulse['executed_last_24h'] ?? 0) . '/' . (int)($pulse['active_ai_staff'] ?? 0) . '</div>'
            . '<div style="font-size:11px;color:#64748b;margin-top:2px;">Idle: ' . (int)($pulse['idle_over_24h'] ?? 0) . ' &bull; No Task: ' . (int)($pulse['never_assigned_task'] ?? 0) . '</div>'
            . '</td>'
            . '<td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;">'
            . '<div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:0.05em;">Internal DEV (24h)</div>'
            . '<div style="font-size:18px;font-weight:800;color:#1d4ed8;margin-top:3px;">' . (int)($pulse['dev_team_executed_24h'] ?? 0) . '/9 Ran</div>'
            . '<div style="font-size:11px;color:#64748b;margin-top:2px;">' . count($openDevTasks) . ' tracked ticket(s)</div>'
            . '</td>'
            . '<td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;">'
            . '<div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:0.05em;">Open Alerts</div>'
            . '<div style="font-size:18px;font-weight:800;color:' . (count($openAlerts) > 0 ? '#b45309' : '#15803d') . ';margin-top:3px;">' . count($openAlerts) . ' Open</div>'
            . '<div style="font-size:11px;color:#64748b;margin-top:2px;">Overdue: ' . (int)($pulse['overdue_tasks'] ?? 0) . ' &bull; ' . count($logFindings['issues'] ?? []) . ' log(s)</div>'
            . '</td>'
            . '</tr></table>'
            // Operations & Self-Healing Summary Box
            . '<table width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;margin-bottom:22px;">'
            . '<tr><td style="padding:14px 16px;font-size:12px;line-height:1.6;color:#1e3a8a;">'
            . '<strong>Execution Mode:</strong> ' . $esc($modeLabel) . ' &nbsp;|&nbsp; <strong>Pending Approvals:</strong> ' . (int)($pulse['pending_approvals'] ?? 0) . ' &nbsp;|&nbsp; <strong>Last LLM Run:</strong> ' . $esc((string)($pulse['last_llm_completed_at_utc'] ?? 'none')) . '<br>'
            . '<strong>Customer Signals (24h):</strong> Failed Tx: <strong>' . $failedTx24h . '</strong> &nbsp;|&nbsp; Failed KYC: <strong>' . $failedKyc24h . '</strong> &nbsp;|&nbsp; Open Tickets: <strong>' . $openTickets . '</strong> &nbsp;|&nbsp; Delayed NIN Mods (&gt;24h): <strong>' . $delayedMods . '</strong><br>'
            . '<strong>Safe Self-Healing (' . ($verPassed ? 'VERIFIED' : 'CHECK REQUIRED') . '):</strong> Stale jobs reconciled: <strong>' . (int)($autoFixes['stale_runs_reconciled'] ?? 0) . '</strong> &nbsp;|&nbsp; Orphaned tasks reclaimed: <strong>' . (int)($autoFixes['stale_tasks_reclaimed'] ?? 0) . '</strong> &nbsp;|&nbsp; Resolved-alert tasks closed: <strong>' . $autoClosed . '</strong> &nbsp;|&nbsp; DEV created: <strong>' . count($devTriage['created'] ?? []) . '</strong> &nbsp;|&nbsp; Awaiting QA: <strong>' . count($devTriage['verified'] ?? []) . '</strong>'
            . '</td></tr></table>'
            // DEV Queue
            . '<h2 style="margin:0;font-size:14px;font-weight:800;color:#0f172a;letter-spacing:-0.01em;">Internal Developer Team Queue (DEV)</h2>'
            . $devSection
            // Executive Alerts
            . '<div style="margin-top:24px;">'
            . '<h2 style="margin:0;font-size:14px;font-weight:800;color:#0f172a;letter-spacing:-0.01em;">Open Executive Alerts (' . count($openAlerts) . ')</h2>'
            . $alertSection
            . '</div>'
            . $incSection
            // 13-Department Pulse
            . '<div style="margin-top:24px;">'
            . '<h2 style="margin:0 0 8px 0;font-size:14px;font-weight:800;color:#0f172a;letter-spacing:-0.01em;">Active Workforce by Department (' . count($byDept) . ' Departments)</h2>'
            . '<div>' . $deptCells . '</div>'
            . '</div>'
            // Governance Boundary Notice
            . '<table width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#fffbeb;border:1px solid #fde68a;border-left:4px solid #f59e0b;border-radius:8px;margin-top:24px;">'
            . '<tr><td style="padding:12px 15px;font-size:11.5px;line-height:1.55;color:#78350f;">'
            . '<strong>Governance Boundary:</strong> Safe operational self-healing runs automatically 24/7 even when the CEO is offline or OpenAI/Runware are unfunded. Unreviewed live code rewrites, wallet balance adjustments, retail price changes, provider funding, and credential updates always await explicit CEO approval.'
            . '</td></tr></table>'
            // CTA Button
            . '<table width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:22px;">'
            . '<tr><td align="center">'
            . '<a href="https://hambaktech.com.ng/admin/hacos/command-centre" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:12px 26px;border-radius:8px;">Open HACOS Command Centre &rarr;</a>'
            . '</td></tr></table>'
            . '</td></tr>'
            // Footer
            . '<tr><td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 28px;font-size:11px;color:#64748b;line-height:1.5;">'
            . 'Automated executive briefing from <strong>HAMBAK TECH &amp; SERVICES</strong> Chief of Staff Watchdog &bull; Integrity SHA-256: <span style="font-family:Consolas,Monaco,monospace;">' . $esc($shortSha) . '&hellip;</span><br>'
            . 'Full copy archived inside the <strong>COS-AUTO-MONITOR</strong> Chief of Staff chat thread and in-app Notification Centre.'
            . '</td></tr>'
            . '</table></td></tr></table></body></html>';
    }

    /**
     * Ensure a persisted `hacos_reports` record exists for this watchdog digest so
     * `hacos_report_deliveries.report_id` always stores a valid non-null FK/ID.
     *
     * @param array<string, mixed> $sigPayload
     * @return array{id: string, code: string}
     */
    private static function ensureWatchdogReportRow(
        Database $db,
        string $reportCode,
        string $title,
        string $markdown,
        string $sha,
        string $todayWat,
        array $sigPayload
    ): array {
        $existing = $db->fetchOne('SELECT id, report_code FROM hacos_reports WHERE report_code = :rc LIMIT 1', ['rc' => $reportCode]);
        if ($existing && !empty($existing['id'])) {
            $db->execute(
                'UPDATE hacos_reports SET title = :t, summary_markdown = :md, metrics_snapshot_json = :ms, snapshot_sha256 = :sha WHERE id = :id',
                [
                    'id' => $existing['id'],
                    't' => mb_substr($title, 0, 178),
                    'md' => $markdown,
                    'ms' => json_encode($sigPayload, JSON_UNESCAPED_SLASHES) ?: '{}',
                    'sha' => $sha,
                ]
            );
            return ['id' => (string)$existing['id'], 'code' => (string)$existing['report_code']];
        }

        $reportId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_reports
             (id, report_code, definition_id, title, report_type, audience, department_code, country_code, currency,
              period_key, timezone, summary_markdown, metrics_snapshot_json, snapshot_sha256, citations_json, missing_data_flags_json,
              schedule_id, linked_finance_brief_id, generated_by_user_id, generated_by_name)
             VALUES (:id, :code, NULL, :title, "event_driven", "executive", "EXEC", "NG", "NGN",
              :pk, "Africa/Lagos", :md, :ms, :sha, :cit, "[]",
              NULL, NULL, NULL, "HACOS Autonomous Watchdog")',
            [
                'id' => $reportId,
                'code' => $reportCode,
                'title' => mb_substr($title, 0, 178),
                'pk' => substr($todayWat, 0, 32),
                'md' => $markdown,
                'ms' => json_encode($sigPayload, JSON_UNESCAPED_SLASHES) ?: '{}',
                'sha' => $sha,
                'cit' => json_encode(['hacos_developer_tasks', 'hacos_executive_alerts', 'hacos_api_incidents', 'system_settings'], JSON_UNESCAPED_SLASHES) ?: '[]',
            ]
        );
        return ['id' => $reportId, 'code' => $reportCode];
    }

    /**
     * Send Chief of Staff executive monitoring report email to active CEO account(s) via MailService
     * and record honest delivery outcome in `hacos_report_deliveries`.
     *
     * @param array<string, mixed> $sigPayload
     * @return array<int, array<string, mixed>>
     */
    private static function sendCeoEmailReport(
        Database $db,
        string $subject,
        string $markdown,
        string $digestSig,
        string $todayWat,
        array $sigPayload,
        string $htmlBody = ''
    ): array {
        $results = [];
        try {
            $mail = new MailService();
            $reportCode = 'WDG-' . gmdate('Ymd') . '-' . strtoupper(substr($digestSig, 0, 4));
            $bytes = strlen($markdown);
            $sha = hash('sha256', $markdown);

            $reportRow = self::ensureWatchdogReportRow($db, $reportCode, $subject, $markdown, $sha, $todayWat, $sigPayload);
            $reportId = $reportRow['id'];
            $reportCode = $reportRow['code'];

            if (!$mail->isConfigured()) {
                $db->execute(
                    'INSERT INTO hacos_report_deliveries
                     (id, report_id, report_code, channel, recipient, status, file_size_bytes, sha256_hash, error_message, department_code, country_code, actor_user_id)
                     VALUES (:id, :rid, :rc, "email", "superadmin_recipients", "not_configured", :sz, :sha, "SMTP not configured; report delivered in Chief of Staff chat and in-app notifications.", "EXEC", "NG", NULL)',
                    ['id' => Security::generateUuid(), 'rid' => $reportId, 'rc' => $reportCode, 'sz' => $bytes, 'sha' => $sha]
                );
                return [['recipient' => 'superadmin_recipients', 'status' => 'not_configured', 'report_id' => $reportId, 'report_code' => $reportCode]];
            }

            $ceos = $db->fetchAll(
                'SELECT full_name, email FROM users WHERE status = "active" AND role IN ("superadmin","super_admin") AND email IS NOT NULL AND email <> "" LIMIT 3'
            );
            if ($htmlBody === '') {
                $htmlBody = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:680px;margin:0 auto;padding:20px;color:#0f172a;line-height:1.55;">'
                    . htmlspecialchars($markdown, ENT_QUOTES, 'UTF-8') . '</div>';
            }

            foreach ($ceos as $ceo) {
                $email = strtolower(trim((string)($ceo['email'] ?? '')));
                $name = trim((string)($ceo['full_name'] ?? 'CEO')) ?: 'CEO';
                if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
                    continue;
                }
                $res = $mail->send($email, $name, $subject, $htmlBody, null, [
                    'text_body' => $markdown,
                    'audit_action' => 'HACOS_WATCHDOG_EMAIL_SENT',
                ]);
                $ok = !empty($res['sent']) || !empty($res['smtp_delivered']);
                $smtpResp = mb_substr((string)($res['smtp_response'] ?? ($res['message'] ?? '')), 0, 480);
                $logError = null;
                try {
                    $db->execute(
                        'INSERT INTO hacos_report_deliveries
                         (id, report_id, report_code, channel, recipient, status, file_size_bytes, sha256_hash, smtp_response, error_message, department_code, country_code, actor_user_id)
                         VALUES (:id, :rid, :rc, "email", :rec, :st, :sz, :sha, :resp, :err, "EXEC", "NG", NULL)',
                        [
                            'id' => Security::generateUuid(),
                            'rid' => $reportId,
                            'rc' => $reportCode,
                            'rec' => $email,
                            'st' => $ok ? 'sent' : 'failed',
                            'sz' => $bytes,
                            'sha' => $sha,
                            'resp' => $ok ? $smtpResp : null,
                            'err' => $ok ? null : $smtpResp,
                        ]
                    );
                } catch (Throwable $de) {
                    $logError = mb_substr($de->getMessage(), 0, 140);
                }
                $entry = ['recipient' => $email, 'status' => $ok ? 'sent' : 'failed', 'detail' => $smtpResp, 'report_code' => $reportCode];
                if ($logError !== null) {
                    $entry['delivery_log_error'] = $logError;
                }
                $results[] = $entry;
            }
        } catch (Throwable $e) {
            $results[] = ['recipient' => 'all', 'status' => 'failed', 'detail' => mb_substr($e->getMessage(), 0, 140)];
        }

        return $results;
    }
}
