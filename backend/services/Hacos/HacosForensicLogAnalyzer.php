<?php
/**
 * @file HacosForensicLogAnalyzer.php
 * Deterministic, read-only, AI-independent forensic analyzer for HOCOS.
 *
 * Capabilities:
 * - Parses api/error_log with full multi-line stack-trace correlation (file, line, function/method).
 * - Preserves exact entry timestamps (first_seen_utc / last_seen_utc) separately from snapshot_utc
 *   so query snapshot time is NEVER confused with the timestamp of the latest error entry.
 * - Separates production runtime errors from temporary/one-off probe scripts (_tmp_*, _cos_probe*).
 * - Classifies known HAMBAK root causes (undefined var interpolation, VARCHAR(36) run_id truncation,
 *   SQLSTATE[42S22] missing column, MySQL 1040/1203 connection ceiling, TheGreenDome malformed HTTP-200 JSON,
 *   UlamaData low-balance / not-found, 2SureVerify unconfigured webhook secret, Router TypeError).
 * - Strictly redacts API keys, tokens, bearer headers, and 11-digit NIN/BVN/phone values.
 * - Inspects stale in_progress department tasks and stuck running AI task runs read-only
 *   (never deletes records or falsely marks tasks completed).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use Throwable;

final class HacosForensicLogAnalyzer
{
    private const DEFAULT_MAX_LINES = 1500;
    private const TEMP_SCRIPT_REGEX = '/(_tmp_[A-Za-z0-9_.-]*\.php|_cos_probe[A-Za-z0-9_.-]*\.php|_diag_[A-Za-z0-9_.-]*\.php)/i';

    /**
     * Read-only forensic scan of the PHP error log.
     *
     * @return array<string, mixed>
     */
    public static function analyzeErrorLog(string $logPath, int $maxLines = self::DEFAULT_MAX_LINES, string $responseMode = 'technical'): array
    {
        $snapshotUtc = gmdate('Y-m-d H:i:s') . ' UTC';
        $snapshotTs = time();
        $result = [
            'readable' => false,
            'log_path' => $responseMode === 'executive' ? 'api/error_log' : $logPath,
            'snapshot_utc' => $snapshotUtc,
            'latest_entry_utc' => null,
            'oldest_scanned_utc' => null,
            'silence_gap_minutes' => null,
            'lines_scanned' => 0,
            'entries_parsed' => 0,
            'production_entries' => 0,
            'temp_script_entries' => 0,
            'file_size_bytes' => 0,
            'incidents' => [],
            'temp_incidents' => [],
        ];

        if (!is_file($logPath) || !is_readable($logPath)) {
            return $result;
        }

        $result['readable'] = true;
        $result['file_size_bytes'] = (int)(@filesize($logPath) ?: 0);

        $rawLines = self::readTailLines($logPath, max(100, min(5000, $maxLines)));
        $result['lines_scanned'] = count($rawLines);
        if (empty($rawLines)) {
            return $result;
        }

        // Group timestamped log entries together with their following stack-trace lines.
        $entries = [];
        $current = null;
        foreach ($rawLines as $line) {
            if (preg_match('/^\[([^\]]+)\]\s*(.*)$/', $line, $m)) {
                if ($current !== null) {
                    $entries[] = $current;
                }
                $tsRaw = trim($m[1]);
                $ts = strtotime($tsRaw);
                $current = [
                    'ts' => $ts !== false ? $ts : null,
                    'ts_utc' => $ts !== false ? (gmdate('Y-m-d H:i:s', $ts) . ' UTC') : $tsRaw,
                    'headline' => trim($m[2]),
                    'trace_lines' => [],
                ];
            } elseif ($current !== null) {
                $trimmed = trim($line);
                if ($trimmed !== '') {
                    $current['trace_lines'][] = $trimmed;
                }
            }
        }
        if ($current !== null) {
            $entries[] = $current;
        }

        $result['entries_parsed'] = count($entries);
        $latestTs = null;
        $oldestTs = null;
        $prodClusters = [];
        $tempClusters = [];

        foreach ($entries as $entry) {
            if ($entry['ts'] !== null) {
                if ($oldestTs === null || $entry['ts'] < $oldestTs) {
                    $oldestTs = $entry['ts'];
                }
                if ($latestTs === null || $entry['ts'] > $latestTs) {
                    $latestTs = $entry['ts'];
                }
            }

            $parsed = self::extractEntryDetails($entry['headline'], $entry['trace_lines'], $responseMode);
            $isTemp = (bool)$parsed['is_temp_script'];
            if ($isTemp) {
                $result['temp_script_entries']++;
            } else {
                $result['production_entries']++;
            }

            $clusterKey = $parsed['error_class'] . '|' . ($parsed['file'] ?: 'unknown') . '|' . ($parsed['line'] ?? 0) . '|' . $parsed['normalized_key'];
            $target = &$prodClusters;
            if ($isTemp) {
                $target = &$tempClusters;
            }

            if (!isset($target[$clusterKey])) {
                $target[$clusterKey] = [
                    'error_class' => $parsed['error_class'],
                    'severity' => $parsed['severity'],
                    'file' => $parsed['file'],
                    'line' => $parsed['line'],
                    'function' => $parsed['function'],
                    'sample_message' => $parsed['clean_message'],
                    'root_cause_hint' => $parsed['root_cause_hint'],
                    'recommended_fix' => $parsed['recommended_fix'],
                    'is_temp_script' => $isTemp,
                    'count' => 0,
                    'first_seen_ts' => $entry['ts'],
                    'first_seen_utc' => $entry['ts_utc'],
                    'last_seen_ts' => $entry['ts'],
                    'last_seen_utc' => $entry['ts_utc'],
                ];
            }

            $target[$clusterKey]['count']++;
            if ($entry['ts'] !== null) {
                if ($target[$clusterKey]['first_seen_ts'] === null || $entry['ts'] < $target[$clusterKey]['first_seen_ts']) {
                    $target[$clusterKey]['first_seen_ts'] = $entry['ts'];
                    $target[$clusterKey]['first_seen_utc'] = $entry['ts_utc'];
                }
                if ($target[$clusterKey]['last_seen_ts'] === null || $entry['ts'] > $target[$clusterKey]['last_seen_ts']) {
                    $target[$clusterKey]['last_seen_ts'] = $entry['ts'];
                    $target[$clusterKey]['last_seen_utc'] = $entry['ts_utc'];
                }
            }
            unset($target);
        }

        if ($latestTs !== null) {
            $result['latest_entry_utc'] = gmdate('Y-m-d H:i:s', $latestTs) . ' UTC';
            $result['silence_gap_minutes'] = max(0, (int)round(($snapshotTs - $latestTs) / 60));
        }
        if ($oldestTs !== null) {
            $result['oldest_scanned_utc'] = gmdate('Y-m-d H:i:s', $oldestTs) . ' UTC';
        }

        // Sort incidents: most recent first, then highest count.
        $sortFn = static function (array $a, array $b): int {
            $ta = (int)($a['last_seen_ts'] ?? 0);
            $tb = (int)($b['last_seen_ts'] ?? 0);
            if ($tb !== $ta) {
                return $tb <=> $ta;
            }
            return ($b['count'] ?? 0) <=> ($a['count'] ?? 0);
        };

        $prodList = array_values($prodClusters);
        $tempList = array_values($tempClusters);
        usort($prodList, $sortFn);
        usort($tempList, $sortFn);

        foreach ($prodList as &$item) {
            unset($item['first_seen_ts'], $item['last_seen_ts']);
        }
        unset($item);
        foreach ($tempList as &$item) {
            unset($item['first_seen_ts'], $item['last_seen_ts']);
        }
        unset($item);

        $result['incidents'] = array_slice($prodList, 0, 15);
        $result['temp_incidents'] = array_slice($tempList, 0, 10);

        return $result;
    }

    /**
     * Read-only audit of stale in_progress department tasks and stuck running AI task runs.
     * Never deletes records or falsely marks tasks completed.
     *
     * @return array<string, mixed>
     */
    public static function inspectStaleTasksAndRuns(Database $db, int $staleHours = 6): array
    {
        $cutoffHours = max(1, min(168, $staleHours));
        $out = [
            'snapshot_utc' => gmdate('Y-m-d H:i:s') . ' UTC',
            'stale_threshold_hours' => $cutoffHours,
            'stale_tasks_count' => 0,
            'stale_tasks' => [],
            'stuck_ai_runs_count' => 0,
            'stuck_ai_runs' => [],
            'recovery_guidance' => 'Safe read-only policy: never delete stale tasks or falsely mark them completed. Re-queue or move to needs_review/blocked with an explicit note and owner confirmation.',
            'errors' => [],
        ];

        try {
            $tasks = $db->fetchAll(
                "SELECT id, task_code, title, department_code, status, priority, assigned_to_user_id, assigned_ai_employee_id,
                        updated_at, created_at, TIMESTAMPDIFF(HOUR, updated_at, NOW()) AS age_hours
                 FROM hacos_department_tasks
                 WHERE status = \"in_progress\"
                   AND updated_at < DATE_SUB(NOW(), INTERVAL {$cutoffHours} HOUR)
                 ORDER BY updated_at ASC
                 LIMIT 30"
            );
            $out['stale_tasks_count'] = count($tasks);
            foreach ($tasks as $t) {
                $assigneeType = !empty($t['assigned_ai_employee_id'])
                    ? 'ai_employee'
                    : (!empty($t['assigned_to_user_id']) ? 'human_user' : 'unassigned');
                $out['stale_tasks'][] = [
                    'task_code' => (string)($t['task_code'] ?? $t['id'] ?? ''),
                    'department_code' => (string)($t['department_code'] ?? ''),
                    'title' => mb_substr((string)($t['title'] ?? ''), 0, 120),
                    'assignee_type' => $assigneeType,
                    'assigned_ai_employee_id' => $t['assigned_ai_employee_id'] !== null ? (string)$t['assigned_ai_employee_id'] : null,
                    'assigned_to_user_id' => $t['assigned_to_user_id'] !== null ? (string)$t['assigned_to_user_id'] : null,
                    'age_hours' => (int)($t['age_hours'] ?? 0),
                    'updated_at' => (string)($t['updated_at'] ?? ''),
                ];
            }
        } catch (Throwable $e) {
            $out['errors'][] = 'Could not inspect hacos_department_tasks: ' . self::redactSecrets($e->getMessage());
        }

        try {
            $runs = $db->fetchAll(
                "SELECT id, ai_employee_id, department_code, status, started_at, created_at,
                        TIMESTAMPDIFF(HOUR, COALESCE(started_at, created_at), NOW()) AS age_hours
                 FROM hacos_ai_task_runs
                 WHERE status = \"running\"
                   AND COALESCE(started_at, created_at) < DATE_SUB(NOW(), INTERVAL {$cutoffHours} HOUR)
                 ORDER BY COALESCE(started_at, created_at) ASC
                 LIMIT 30"
            );
            $out['stuck_ai_runs_count'] = count($runs);
            foreach ($runs as $r) {
                $out['stuck_ai_runs'][] = [
                    'run_id' => (string)($r['id'] ?? ''),
                    'department_code' => (string)($r['department_code'] ?? ''),
                    'ai_employee_id' => (string)($r['ai_employee_id'] ?? ''),
                    'age_hours' => (int)($r['age_hours'] ?? 0),
                    'started_at' => (string)($r['started_at'] ?? $r['created_at'] ?? ''),
                ];
            }
        } catch (Throwable $e) {
            $out['errors'][] = 'Could not inspect hacos_ai_task_runs: ' . self::redactSecrets($e->getMessage());
        }

        return $out;
    }

    /**
     * Format a structured forensic report section in Markdown for Chief of Staff replies.
     *
     * @param array<string, mixed> $analysis
     * @param array<string, mixed>|null $staleSummary
     */
    public static function formatMarkdownReport(array $analysis, ?array $staleSummary = null): string
    {
        if (empty($analysis['readable'])) {
            return 'Server PHP error log (`api/error_log`) is not readable from this runtime context.';
        }

        $snap = (string)($analysis['snapshot_utc'] ?? gmdate('Y-m-d H:i:s') . ' UTC');
        $latest = (string)($analysis['latest_entry_utc'] ?? 'none');
        $oldest = (string)($analysis['oldest_scanned_utc'] ?? 'none');
        $gap = $analysis['silence_gap_minutes'];
        $gapStr = $gap !== null ? "{$gap} min ago" : 'unknown';

        $lines = [];
        $lines[] = "| Telemetry Field | Value |";
        $lines[] = "|---|---|";
        $lines[] = "| Snapshot Checked (UTC) | `{$snap}` |";
        $lines[] = "| Latest Log Entry (UTC) | `{$latest}` ({$gapStr}) |";
        $lines[] = "| Scanned Window Start (UTC) | `{$oldest}` |";
        $lines[] = sprintf('| Lines / Parsed Entries | %d lines · %d entries (%d production · %d temp probe) |', (int)$analysis['lines_scanned'], (int)$analysis['entries_parsed'], (int)$analysis['production_entries'], (int)$analysis['temp_script_entries']);

        $incidents = (array)($analysis['incidents'] ?? []);
        if (!empty($incidents)) {
            $lines[] = '';
            $lines[] = '#### Production Error Root-Cause Clusters';
            $lines[] = '| Count | Last Seen (UTC) | Class | File:Line | Root-Cause Hint |';
            $lines[] = '|---:|---|---|---|---|';
            foreach (array_slice($incidents, 0, 10) as $inc) {
                $loc = ($inc['file'] ?: 'unknown') . ($inc['line'] ? ':' . (int)$inc['line'] : '');
                $hint = str_replace('|', '/', mb_substr((string)($inc['root_cause_hint'] ?: $inc['sample_message']), 0, 140));
                $lines[] = sprintf(
                    '| %d | `%s` | %s | `%s` | %s |',
                    (int)$inc['count'],
                    (string)$inc['last_seen_utc'],
                    (string)$inc['error_class'],
                    str_replace('|', '/', $loc),
                    $hint
                );
            }
        } else {
            $lines[] = '';
            $lines[] = 'No production-code error clusters found in the scanned window.';
        }

        $temp = (array)($analysis['temp_incidents'] ?? []);
        if (!empty($temp)) {
            $lines[] = '';
            $lines[] = '#### Temporary / One-Off Probe Script Errors (Separate from Production)';
            foreach (array_slice($temp, 0, 5) as $t) {
                $loc = ($t['file'] ?: 'unknown') . ($t['line'] ? ':' . (int)$t['line'] : '');
                $lines[] = sprintf('- `%s` (%d×, last `%s`) — %s', $loc, (int)$t['count'], (string)$t['last_seen_utc'], mb_substr((string)$t['sample_message'], 0, 140));
            }
        }

        if ($staleSummary !== null) {
            $stTasks = (int)($staleSummary['stale_tasks_count'] ?? 0);
            $stRuns = (int)($staleSummary['stuck_ai_runs_count'] ?? 0);
            $thresh = (int)($staleSummary['stale_threshold_hours'] ?? 6);
            $lines[] = '';
            $lines[] = "#### Stale Work Queue Check (>{$thresh}h unchanged)";
            $lines[] = "- Stale `in_progress` department tasks: **{$stTasks}**";
            $lines[] = "- Stuck `running` AI task runs: **{$stRuns}**";
            if ($stTasks > 0 || $stRuns > 0) {
                $lines[] = '- Safe recovery: never delete or falsely mark completed; transition to `blocked`/`needs_review` after owner check.';
            }
        }

        return implode("\n", $lines);
    }

    /**
     * @param array<int, string> $traceLines
     * @return array<string, mixed>
     */
    private static function extractEntryDetails(string $headline, array $traceLines, string $responseMode): array
    {
        $combined = $headline . (empty($traceLines) ? '' : "\n" . implode("\n", array_slice($traceLines, 0, 12)));
        $file = null;
        $line = null;
        $function = null;

        // Pattern 1: "in /path/file.php on line 123" or "in /path/file.php:123"
        if (preg_match('/\bin\s+([^\s:(]+\.php)(?:\s+on\s+line\s+|:)(\d+)/i', $headline, $m)) {
            $file = $m[1];
            $line = (int)$m[2];
        }
        // Pattern 2: "thrown in /path/file.php on line 123"
        if ($file === null && preg_match('/thrown\s+in\s+([^\s:(]+\.php)(?:\s+on\s+line\s+|:)(\d+)/i', $combined, $m)) {
            $file = $m[1];
            $line = (int)$m[2];
        }
        // Pattern 3: First stack frame "#0 /path/file.php(123): Class->method("
        foreach ($traceLines as $tl) {
            if (preg_match('/^#0\s+([^\s(]+\.php)\((\d+)\):\s*([^\s(]+)/', $tl, $m)) {
                if ($file === null) {
                    $file = $m[1];
                    $line = (int)$m[2];
                }
                $function = $m[3];
                break;
            }
        }

        $isTempScript = preg_match(self::TEMP_SCRIPT_REGEX, $combined) === 1;
        $cleanFile = $file !== null ? self::formatFilePath($file, $responseMode) : null;
        $cleanMsg = mb_substr(self::redactSecrets($headline, $responseMode), 0, 220);
        $msgLower = strtolower($headline);

        $class = 'Application Error';
        $severity = 'medium';
        $hint = '';
        $fix = '';
        $normKey = mb_substr((string)(preg_replace('/\b[0-9a-f]{8,}\b|\b\d{4,}\b/i', '#', $cleanMsg) ?? $cleanMsg), 0, 72);

        if (str_contains($msgLower, 'undefined variable $idx')) {
            $class = 'PHP Warning (Interpolation)';
            $severity = 'low';
            $hint = 'Unescaped `$idx` inside a double-quoted Markdown string in HacosOpsMemoryService (PHP interpolates it as a variable).';
            $fix = 'Escape as `\\$idx` or switch the string literal to single quotes / nowdoc.';
            $normKey = 'undefined_var_idx';
        } elseif (str_contains($msgLower, 'undefined variable $bundle')) {
            $class = 'PHP Warning (Scope)';
            $severity = 'medium';
            $hint = '`$bundle` referenced outside `synthesizeExecutiveReport()` where it is initialized.';
            $fix = 'Keep task-append inside `synthesizeExecutiveReport()` (verify live file matches local checksum).';
            $normKey = 'undefined_var_bundle';
        } elseif (str_contains($msgLower, 'sqlstate[22001]') || str_contains($msgLower, 'data too long for column \'run_id\'')) {
            $class = 'MySQL 22001 (Truncation)';
            $severity = 'high';
            $hint = 'Value inserted into `VARCHAR(36)` `run_id` column exceeds 36 characters.';
            $fix = 'Clamp `run_id` with `substr(trim((string)$runId), 0, 36)` in HacosBudgetUsageService, HacosAgentToolExecutor, and HacosToolRegistryService.';
            $normKey = 'sqlstate_22001_run_id';
        } elseif (str_contains($msgLower, 'sqlstate[42s22]') && str_contains($msgLower, 'event_type')) {
            $class = 'MySQL 42S22 (Unknown Column)';
            $severity = 'medium';
            $hint = $isTempScript
                ? 'Triggered by a temporary one-off probe script querying a non-existent `event_type` column.'
                : 'Query references `event_type` on a table that does not have that column.';
            $fix = $isTempScript
                ? 'Remove temporary `_tmp_*.php` probe scripts after CEO approval.'
                : 'Verify table schema before querying `event_type`; do not run speculative migrations.';
            $normKey = 'sqlstate_42s22_event_type';
        } elseif (str_contains($msgLower, '1203') || str_contains($msgLower, 'max_user_connections')) {
            $class = 'MySQL 1203 (Conn Limit)';
            $severity = 'critical';
            $hint = 'Shared-hosting MySQL per-user connection ceiling reached (`max_user_connections`).';
            $fix = 'Deploy retry/backoff in `config/database.php`, review overlapping crons, and confirm hosting connection limit.';
            $normKey = 'mysql_1203';
        } elseif (str_contains($msgLower, '1040') || str_contains($msgLower, 'too many connections')) {
            $class = 'MySQL 1040 (Conn Exhaustion)';
            $severity = 'critical';
            $hint = 'Global MySQL server connection pool exhausted (`Too many connections`).';
            $fix = 'Deploy exponential retry/backoff in `config/database.php` and reduce concurrent DB-holding workers.';
            $normKey = 'mysql_1040';
        } elseif (str_contains($msgLower, 'thegreendome') && (str_contains($msgLower, 'syntax error') || str_contains($msgLower, 'invalid_json') || str_contains($msgLower, 'upstream_application_db'))) {
            $class = 'TheGreenDome Malformed Response';
            $severity = 'high';
            $hint = 'Upstream TheGreenDome returned non-JSON/malformed HTTP 200 or DB error body.';
            $fix = 'Keep fail-safe `uncertain_outcome=true` (no silent success, no duplicate resubmit); verify upstream status via free check endpoint.';
            $normKey = 'thegreendome_malformed_json';
        } elseif (str_contains($msgLower, 'ulamadata') && (str_contains($msgLower, 'insufficient') || str_contains($msgLower, 'low balance') || str_contains($msgLower, 'balance'))) {
            $class = 'UlamaData Billing / Balance';
            $severity = 'high';
            $hint = 'Upstream UlamaData provider wallet balance is too low to fulfil the requested order.';
            $fix = 'Classify separately from outages; fund the UlamaData wallet (CEO approval required).';
            $normKey = 'ulamadata_low_balance';
        } elseif (str_contains($msgLower, 'ulamadata') && str_contains($msgLower, 'not found')) {
            $class = 'UlamaData Lookup Not Found';
            $severity = 'low';
            $hint = 'Transaction reference was not found at UlamaData (lookup miss, not necessarily an outage).';
            $fix = 'Verify reference format and confirm local order status before retrying or refunding.';
            $normKey = 'ulamadata_not_found';
        } elseif (str_contains($msgLower, 'webhook') && (str_contains($msgLower, 'secret') || str_contains($msgLower, 'unconfigured'))) {
            $class = 'Webhook Secret Unconfigured';
            $severity = 'high';
            $hint = 'Webhook signature secret is missing on server; incoming webhooks are safely rejected (fail-closed).';
            $fix = 'Configure the official webhook secret in server environment / provider settings (never hardcode).';
            $normKey = 'webhook_secret_missing';
        } elseif (str_contains($msgLower, 'typeerror') || str_contains($msgLower, 'too few arguments')) {
            $class = 'PHP TypeError';
            $severity = 'high';
            $hint = 'Controller/method signature mismatch during route dispatch or method call.';
            $fix = 'Confirm controller method matches Router signature `(Request $request, array $params)` and check live-vs-local sync/OPcache.';
            $normKey = 'php_typeerror_' . ($function ?? 'unknown');
        } elseif (str_contains($msgLower, 'php fatal error')) {
            $class = 'PHP Fatal Error';
            $severity = 'critical';
        } elseif (str_contains($msgLower, 'php warning')) {
            $class = 'PHP Warning';
            $severity = 'medium';
        }

        return [
            'error_class' => $class,
            'severity' => $severity,
            'file' => $cleanFile,
            'line' => $line,
            'function' => $function,
            'clean_message' => $cleanMsg,
            'root_cause_hint' => $hint,
            'recommended_fix' => $fix,
            'is_temp_script' => $isTempScript,
            'normalized_key' => $normKey,
        ];
    }

    private static function formatFilePath(string $path, string $responseMode): string
    {
        $normalized = str_replace('\\', '/', $path);
        if ($responseMode === 'executive') {
            $normalized = (string)(preg_replace('#^/home/[^/]+/public_html/#', '', $normalized) ?? $normalized);
        } else {
            $normalized = (string)(preg_replace('#^/home/[^/]+/public_html/api/#', 'api/', $normalized) ?? $normalized);
        }
        return $normalized;
    }

    public static function redactSecrets(string $text, string $responseMode = 'technical'): string
    {
        $out = $text;
        $out = (string)(preg_replace('/\b(sk-[A-Za-z0-9_\-]{8,}|AIza[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{12,})\b/', '[REDACTED_KEY]', $out) ?? $out);
        $out = (string)(preg_replace('/(Bearer\s+|Authorization:\s*Token\s+|password\s*[:=]\s*|api[_-]?key\s*[:=]\s*)[^\s"\',;]+/i', '$1[REDACTED]', $out) ?? $out);
        $out = (string)(preg_replace('/([?&](?:token|secret|key|api_key|sig|signature)=)[^&\s"\']+/i', '$1[REDACTED]', $out) ?? $out);
        $out = (string)(preg_replace('/\b\d{11}\b/', '[ID-MASKED]', $out) ?? $out);
        if ($responseMode === 'executive') {
            $out = (string)(preg_replace('#/home/[^\s:]+/#', 'app/', $out) ?? $out);
        }
        return $out;
    }

    /**
     * Memory-safe tail reader so large error logs never exhaust PHP memory on shared hosting.
     *
     * @return array<int, string>
     */
    private static function readTailLines(string $path, int $maxLines): array
    {
        $fh = @fopen($path, 'rb');
        if ($fh === false) {
            return [];
        }
        $chunkSize = 65536;
        @fseek($fh, 0, SEEK_END);
        $pos = @ftell($fh);
        if ($pos === false || $pos <= 0) {
            @fclose($fh);
            return [];
        }
        $buffer = '';
        $newlineCount = 0;
        while ($pos > 0 && $newlineCount <= $maxLines) {
            $readLen = min($chunkSize, $pos);
            $pos -= $readLen;
            @fseek($fh, $pos, SEEK_SET);
            $chunk = @fread($fh, $readLen);
            if ($chunk === false || $chunk === '') {
                break;
            }
            $buffer = $chunk . $buffer;
            $newlineCount += substr_count($chunk, "\n");
        }
        @fclose($fh);
        $lines = preg_split("/\r\n|\n|\r/", $buffer) ?: [];
        $lines = array_values(array_filter($lines, static fn(string $l): bool => trim($l) !== ''));
        return count($lines) > $maxLines ? array_slice($lines, -$maxLines) : $lines;
    }
}
