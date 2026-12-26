<?php
/**
 * @file HacosAgentToolExecutor.php
 * Sandboxed, read-mostly, secret-redacted tool execution layer for HOCOS
 * multi-agent OpenAI tool calling.
 *
 * Security invariants:
 * - Strictly confines file reads/lists/searches inside HAMBAKTECH_ROOT via realpath()
 * - Hard-blocks config/env/secret/key/credential files and scrubs secret patterns from all outputs
 * - query_readonly_sql accepts single-statement SELECT/SHOW/DESCRIBE/EXPLAIN only, max 50 rows,
 *   blocks mutating SQL and sensitive credential/session tables & columns
 * - Zero mutations of wallets, refunds, payouts, ledger, provider credentials, pricing, deployments,
 *   or production records. Only internal HOCOS task & approval records can be created/updated.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Security;
use Throwable;

final class HacosAgentToolExecutor
{
    private const ALLOWED_CODE_SUBDIRS = [
        'adapters',
        'controllers',
        'services',
        'core',
        'cron',
        'routes',
        'middleware',
        'src',
        'docs/HOCOS_KNOWLEDGE',
    ];

    private const BLOCKED_FILE_PATTERNS = [
        '#(^|/)\.env($|\.)#i',
        '#(^|/)config/(database|env|config|DatabaseConfig)\.php$#i',
        '#\.(pem|key|p12|pfx|crt|sql|bak|zip|tar|gz|log)$#i',
        '#(^|/)\.git(/|$)#i',
        '#(^|/)_tmp_#i',
    ];

    private const BLOCKED_SQL_TABLES = [
        'users',
        'user_sessions',
        'user_mfa_configs',
        'mfa_challenges',
        'password_resets',
        'password_reset_cooldowns',
        'smtp_configs',
        'sms_configs',
        'hacos_ai_providers',
        'staff_accounts',
        'email_verifications',
        'uploaded_documents',
        'kyc_submissions',
    ];

    private const SENSITIVE_COLUMN_REGEX = '/(password|passwd|secret|api_?key|private_?key|public_?key|encrypted_?key|access_?token|refresh_?token|session_?token|reset_?token|mfa_?secret|pin_?hash|auth_?header|credential|bvn|nin_?number)/i';

    private const MAX_TOOL_OUTPUT_BYTES = 14000;
    private const MAX_FILE_READ_LINES = 220;
    private const MAX_SQL_ROWS = 50;

    /**
     * Returns OpenAI Chat Completions tool definitions for the given allowlist.
     * Passing empty array returns all safe tools.
     *
     * @param array<int, string> $allowKeys
     * @return array<int, array<string, mixed>>
     */
    public static function getToolDefinitions(array $allowKeys = []): array
    {
        $all = self::allToolSchemas();
        if (empty($allowKeys)) {
            return array_values($all);
        }
        $out = [];
        foreach ($allowKeys as $k) {
            if (isset($all[$k])) {
                $out[] = $all[$k];
            }
        }
        return $out;
    }

    /**
     * Role/department-scoped allowlist of tools per AI employee.
     *
     * @return array<int, string>
     */
    public static function getAllowedToolsForDepartment(string $deptCode, bool $isLead = false): array
    {
        $d = strtoupper(trim($deptCode));
        $base = ['search_knowledge', 'get_department_roster', 'get_department_performance_metrics', 'get_prior_project_context'];
        $map = [
            'EXEC' => ['get_finance_and_wallet_audit', 'get_telecom_pricing_audit', 'get_provider_audit', 'get_support_tickets', 'get_operations_backlog', 'get_system_performance_health', 'inspect_db_schema', 'query_readonly_sql', 'record_task_and_status', 'create_approval_request'],
            'DEV'  => array_merge(['list_source_files', 'read_source_file', 'search_source_code', 'get_provider_audit', 'inspect_db_schema', 'query_readonly_sql', 'get_system_performance_health', 'create_approval_request'], HacosDevWorkspaceService::allToolNames()),
            'API'  => ['list_source_files', 'read_source_file', 'search_source_code', 'get_provider_audit', 'inspect_db_schema', 'query_readonly_sql', 'get_system_performance_health', 'create_approval_request'],
            'TECH' => ['get_system_performance_health', 'list_source_files', 'read_source_file', 'search_source_code', 'get_provider_audit', 'inspect_db_schema', 'query_readonly_sql', 'create_approval_request'],
            'FIN'  => ['get_finance_and_wallet_audit', 'get_telecom_pricing_audit', 'get_provider_audit', 'inspect_db_schema', 'query_readonly_sql', 'create_approval_request'],
            'CS'   => ['get_support_tickets', 'get_operations_backlog', 'get_finance_and_wallet_audit', 'query_readonly_sql', 'create_approval_request'],
            'OPS'  => ['get_operations_backlog', 'get_provider_audit', 'get_support_tickets', 'get_finance_and_wallet_audit', 'query_readonly_sql', 'create_approval_request'],
            'COMP' => ['get_finance_and_wallet_audit', 'get_telecom_pricing_audit', 'get_provider_audit', 'get_operations_backlog', 'get_system_performance_health', 'get_support_tickets', 'query_readonly_sql', 'create_approval_request'],
            'HR'   => ['get_department_roster', 'get_department_performance_metrics', 'query_readonly_sql', 'create_approval_request'],
            'SALES'=> ['get_telecom_pricing_audit', 'get_finance_and_wallet_audit', 'query_readonly_sql'],
            'MKT'  => ['get_telecom_pricing_audit', 'get_support_tickets', 'query_readonly_sql'],
            'ACAD' => ['inspect_db_schema', 'query_readonly_sql'],
            'DES'  => ['list_source_files', 'search_source_code', 'get_support_tickets'],
        ];
        $tools = array_values(array_unique(array_merge($base, $map[$d] ?? ['inspect_db_schema', 'query_readonly_sql'])));
        if ($isLead && !in_array('record_task_and_status', $tools, true)) {
            $tools[] = 'record_task_and_status';
        }
        return $tools;
    }

    /**
     * Execute one tool call safely with validation, redaction, and audit logging.
     *
     * @param array<string, mixed> $args
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public static function executeTool(
        Database $db,
        array $ctx,
        array $aiEmployee,
        string $toolName,
        array $args,
        Request $request,
        array $options = []
    ): array {
        $started = microtime(true);
        $deptCode = strtoupper((string)($aiEmployee['department_code'] ?? 'EXEC'));
        $isLead = !empty($aiEmployee['is_department_head']) || $deptCode === 'EXEC';
        $allowed = self::getAllowedToolsForDepartment($deptCode, $isLead);

        if (!in_array($toolName, $allowed, true)) {
            $res = [
                'ok' => false,
                'tool' => $toolName,
                'error_code' => 'TOOL_NOT_PERMITTED',
                'error' => "Tool '{$toolName}' is not authorized for department {$deptCode}.",
            ];
            self::logToolCall($db, $ctx, $aiEmployee, $toolName, $args, $res, 'denied', (int)round((microtime(true) - $started) * 1000), $options);
            return $res;
        }

        try {
            $payload = match ($toolName) {
                'search_knowledge' => self::toolSearchKnowledge($db, $ctx, $deptCode, $args, $request),
                'list_source_files' => self::toolListSourceFiles($args),
                'read_source_file' => self::toolReadSourceFile($args),
                'search_source_code' => self::toolSearchSourceCode($args),
                'inspect_db_schema' => self::toolInspectDbSchema($db, $args),
                'query_readonly_sql' => self::toolQueryReadonlySql($db, $args),
                'get_provider_audit' => self::toolGetProviderAudit($db, $args),
                'get_telecom_pricing_audit' => self::toolGetTelecomPricingAudit($db, $args),
                'get_finance_and_wallet_audit' => self::toolGetFinanceAndWalletAudit($db),
                'get_support_tickets' => self::toolGetSupportTickets($db, $args),
                'get_operations_backlog' => self::toolGetOperationsBacklog($db, $args),
                'get_system_performance_health' => self::toolGetSystemPerformanceHealth($db),
                'get_department_roster' => self::toolGetDepartmentRoster($db, $args),
                'get_department_performance_metrics' => self::toolGetDepartmentPerformanceMetrics($db),
                'get_prior_project_context' => self::toolGetPriorProjectContext($db, $args),
                'create_approval_request' => self::toolCreateApprovalRequest($db, $ctx, $aiEmployee, $args, $options),
                'record_task_and_status' => self::toolRecordTaskAndStatus($db, $ctx, $aiEmployee, $args, $options),
                'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
                'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact', 'dev_ws_record_qa_verdict'
                    => HacosDevWorkspaceService::execute($aiEmployee, $toolName, $args),
                default => ['ok' => false, 'error_code' => 'UNKNOWN_TOOL', 'error' => "Unknown tool '{$toolName}'."],
            };
            $ok = !isset($payload['ok']) || !empty($payload['ok']);
            $sanitized = self::scrubRecursive($payload);
            $encoded = json_encode($sanitized, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
            if (strlen($encoded) > self::MAX_TOOL_OUTPUT_BYTES) {
                $sanitized = [
                    'ok' => $ok,
                    'truncated' => true,
                    'note' => 'Output truncated to stay within context budget. Refine your query/limit for narrower detail.',
                    'preview' => mb_substr($encoded, 0, self::MAX_TOOL_OUTPUT_BYTES - 240),
                ];
            }
            $durMs = (int)round((microtime(true) - $started) * 1000);
            self::logToolCall($db, $ctx, $aiEmployee, $toolName, $args, $sanitized, $ok ? 'success' : 'failed', $durMs, $options);
            return $sanitized;
        } catch (Throwable $e) {
            $durMs = (int)round((microtime(true) - $started) * 1000);
            $res = [
                'ok' => false,
                'tool' => $toolName,
                'error_code' => 'TOOL_EXECUTION_ERROR',
                'error' => self::redactSecrets(mb_substr($e->getMessage(), 0, 260)),
            ];
            self::logToolCall($db, $ctx, $aiEmployee, $toolName, $args, $res, 'failed', $durMs, $options);
            return $res;
        }
    }

    // -------------------------------------------------------------------------
    // Tool implementations
    // -------------------------------------------------------------------------

    private static function toolSearchKnowledge(Database $db, array $ctx, string $deptCode, array $args, Request $request): array
    {
        $query = trim((string)($args['query'] ?? ''));
        if ($query === '') {
            return ['ok' => false, 'error' => 'query is required'];
        }
        $topK = max(1, min(8, (int)($args['top_k'] ?? 5)));
        $targetDept = strtoupper(trim((string)($args['department_code'] ?? '')));
        $rag = HacosKnowledgeService::retrieveKnowledge($db, $ctx, [
            'query' => $query,
            'department_code' => $targetDept !== '' ? $targetDept : ($deptCode === 'EXEC' ? '' : $deptCode),
            'country_code' => (string)($ctx['country_scope'] ?? 'NG'),
            'top_k' => $topK,
        ], $request);
        $hits = [];
        foreach (($rag['results'] ?? []) as $r) {
            $hits[] = [
                'doc_code' => (string)($r['doc_code'] ?? ''),
                'title' => (string)($r['title'] ?? ''),
                'citation' => (string)($r['citation'] ?? ''),
                'department_code' => (string)($r['department_code'] ?? ''),
                'score' => round((float)($r['score'] ?? 0), 4),
                'excerpt' => mb_substr((string)($r['content'] ?? $r['fenced_context'] ?? ''), 0, 900),
            ];
        }
        return ['ok' => true, 'tool' => 'search_knowledge', 'query' => $query, 'hits_count' => count($hits), 'hits' => $hits];
    }

    private static function toolListSourceFiles(array $args): array
    {
        $subdir = trim((string)($args['subdir'] ?? 'services'), "/ \t\r\n");
        $filter = strtolower(trim((string)($args['name_contains'] ?? '')));
        $baseSub = strtolower(explode('/', $subdir)[0] ?? '');
        if (!in_array($subdir, self::ALLOWED_CODE_SUBDIRS, true) && !in_array($baseSub, ['adapters', 'controllers', 'services', 'core', 'cron'], true)) {
            return ['ok' => false, 'error' => 'subdir must be one of: ' . implode(', ', self::ALLOWED_CODE_SUBDIRS)];
        }
        $root = realpath(HAMBAKTECH_ROOT);
        $dir = realpath(HAMBAKTECH_ROOT . '/' . $subdir);
        if (!$root || !$dir || !is_dir($dir) || !str_starts_with($dir, $root . DIRECTORY_SEPARATOR)) {
            return ['ok' => false, 'error' => 'Directory unavailable or outside root.'];
        }
        $files = [];
        $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS));
        foreach ($it as $fi) {
            /** @var \SplFileInfo $fi */
            if (!$fi->isFile()) {
                continue;
            }
            $rel = ltrim(str_replace($root, '', (string)$fi->getPathname()), DIRECTORY_SEPARATOR);
            if (self::isBlockedFilePath($rel)) {
                continue;
            }
            if ($filter !== '' && !str_contains(strtolower($rel), $filter)) {
                continue;
            }
            $ext = strtolower($fi->getExtension());
            if (!in_array($ext, ['php', 'md', 'json', 'js', 'ts', 'tsx'], true)) {
                continue;
            }
            $files[] = [
                'path' => str_replace('\\', '/', $rel),
                'bytes' => $fi->getSize(),
                'modified_utc' => gmdate('Y-m-d H:i:s', $fi->getMTime()),
            ];
            if (count($files) >= 120) {
                break;
            }
        }
        usort($files, static fn(array $a, array $b): int => strcmp($a['path'], $b['path']));
        return ['ok' => true, 'tool' => 'list_source_files', 'subdir' => $subdir, 'count' => count($files), 'files' => $files];
    }

    private static function toolReadSourceFile(array $args): array
    {
        $rel = ltrim(str_replace(['\\', '..'], ['/', ''], trim((string)($args['path'] ?? ''))), '/');
        if ($rel === '' || self::isBlockedFilePath($rel)) {
            return ['ok' => false, 'error' => 'Path is empty or restricted by security policy.'];
        }
        $topSeg = explode('/', $rel)[0] ?? '';
        if (!in_array($topSeg, ['adapters', 'controllers', 'services', 'core', 'cron', 'routes', 'middleware', 'docs'], true)) {
            return ['ok' => false, 'error' => 'File reads restricted to application source/docs directories.'];
        }
        $root = realpath(HAMBAKTECH_ROOT);
        $full = realpath(HAMBAKTECH_ROOT . '/' . $rel);
        if (!$root || !$full || !is_file($full) || !is_readable($full) || !str_starts_with($full, $root . DIRECTORY_SEPARATOR)) {
            return ['ok' => false, 'error' => 'File not found or outside allowed root.'];
        }
        $start = max(1, (int)($args['start_line'] ?? 1));
        $end = min($start + self::MAX_FILE_READ_LINES - 1, max($start, (int)($args['end_line'] ?? ($start + 140))));
        $lines = @file($full, FILE_IGNORE_NEW_LINES);
        if (!is_array($lines)) {
            return ['ok' => false, 'error' => 'Unable to read file.'];
        }
        $total = count($lines);
        $slice = [];
        for ($i = $start; $i <= min($end, $total); $i++) {
            $slice[] = sprintf('%4d: %s', $i, self::redactSecrets((string)$lines[$i - 1]));
        }
        return [
            'ok' => true,
            'tool' => 'read_source_file',
            'path' => $rel,
            'total_lines' => $total,
            'start_line' => $start,
            'end_line' => min($end, $total),
            'content' => implode("\n", $slice),
        ];
    }

    private static function toolSearchSourceCode(array $args): array
    {
        $pattern = trim((string)($args['pattern'] ?? ''));
        $subdir = trim((string)($args['subdir'] ?? 'services'), "/ \t\r\n");
        if ($pattern === '' || strlen($pattern) < 2) {
            return ['ok' => false, 'error' => 'pattern (>=2 chars) is required.'];
        }
        $baseSub = strtolower(explode('/', $subdir)[0] ?? '');
        if (!in_array($subdir, self::ALLOWED_CODE_SUBDIRS, true) && !in_array($baseSub, ['adapters', 'controllers', 'services', 'core', 'cron'], true)) {
            return ['ok' => false, 'error' => 'subdir must be one of: ' . implode(', ', self::ALLOWED_CODE_SUBDIRS)];
        }
        $root = realpath(HAMBAKTECH_ROOT);
        $dir = realpath(HAMBAKTECH_ROOT . '/' . $subdir);
        if (!$root || !$dir || !is_dir($dir) || !str_starts_with($dir, $root . DIRECTORY_SEPARATOR)) {
            return ['ok' => false, 'error' => 'Directory unavailable.'];
        }
        $nameFilter = strtolower(trim((string)($args['file_contains'] ?? '')));
        $needle = strtolower($pattern);
        $matches = [];
        $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS));
        foreach ($it as $fi) {
            /** @var \SplFileInfo $fi */
            if (!$fi->isFile() || $fi->getSize() > 400000) {
                continue;
            }
            $ext = strtolower($fi->getExtension());
            if (!in_array($ext, ['php', 'md', 'js', 'ts'], true)) {
                continue;
            }
            $rel = ltrim(str_replace($root, '', (string)$fi->getPathname()), DIRECTORY_SEPARATOR);
            if (self::isBlockedFilePath($rel)) {
                continue;
            }
            if ($nameFilter !== '' && !str_contains(strtolower($rel), $nameFilter)) {
                continue;
            }
            $lines = @file($fi->getPathname(), FILE_IGNORE_NEW_LINES);
            if (!is_array($lines)) {
                continue;
            }
            foreach ($lines as $idx => $ln) {
                if (str_contains(strtolower($ln), $needle)) {
                    $matches[] = [
                        'path' => str_replace('\\', '/', $rel),
                        'line' => $idx + 1,
                        'text' => self::redactSecrets(mb_substr(trim($ln), 0, 220)),
                    ];
                    if (count($matches) >= 40) {
                        break 2;
                    }
                }
            }
        }
        return ['ok' => true, 'tool' => 'search_source_code', 'pattern' => $pattern, 'subdir' => $subdir, 'matches_count' => count($matches), 'matches' => $matches];
    }

    private static function toolInspectDbSchema(Database $db, array $args): array
    {
        $table = trim((string)($args['table'] ?? ''));
        if ($table === '') {
            $filter = strtolower(trim((string)($args['filter'] ?? '')));
            $rows = $db->fetchAll('SHOW TABLES');
            $tables = [];
            foreach ($rows as $r) {
                $name = (string)array_values($r)[0];
                if ($filter !== '' && !str_contains(strtolower($name), $filter)) {
                    continue;
                }
                $tables[] = $name;
            }
            return ['ok' => true, 'tool' => 'inspect_db_schema', 'total' => count($tables), 'tables' => array_slice($tables, 0, 120)];
        }
        if (!preg_match('/^[a-zA-Z0-9_]{1,64}$/', $table)) {
            return ['ok' => false, 'error' => 'Invalid table name.'];
        }
        $cols = $db->fetchAll("SHOW COLUMNS FROM `{$table}`");
        $clean = array_map(static fn(array $c): array => [
            'field' => (string)$c['Field'],
            'type' => (string)$c['Type'],
            'null' => (string)$c['Null'],
            'key' => (string)$c['Key'],
        ], $cols);
        return ['ok' => true, 'tool' => 'inspect_db_schema', 'table' => $table, 'columns' => $clean];
    }

    private static function toolQueryReadonlySql(Database $db, array $args): array
    {
        $sql = trim((string)($args['sql'] ?? ''));
        if ($sql === '') {
            return ['ok' => false, 'error' => 'sql is required'];
        }
        $stripped = rtrim($sql, " \t\r\n;");
        if (str_contains($stripped, ';') || str_contains($stripped, '--') || str_contains($stripped, '/*') || str_contains($stripped, '*/')) {
            return ['ok' => false, 'error_code' => 'SQL_GUARD_REJECTED', 'error' => 'Multi-statement SQL and comments are forbidden.'];
        }
        if (!preg_match('/^(SELECT|SHOW|DESCRIBE|EXPLAIN)\s+/i', $stripped)) {
            return ['ok' => false, 'error_code' => 'SQL_GUARD_REJECTED', 'error' => 'Only read-only SELECT, SHOW, DESCRIBE, or EXPLAIN statements are permitted.'];
        }
        if (preg_match('/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|GRANT|REVOKE|SET|CALL|EXEC|EXECUTE|INTO\s+OUTFILE|INTO\s+DUMPFILE|LOAD_FILE|BENCHMARK|SLEEP|INFORMATION_SCHEMA\.USER_PRIVILEGES)\b/i', $stripped)) {
            return ['ok' => false, 'error_code' => 'SQL_GUARD_REJECTED', 'error' => 'Mutating or unsafe SQL keyword rejected.'];
        }
        $lower = strtolower($stripped);
        foreach (self::BLOCKED_SQL_TABLES as $bt) {
            if (preg_match('/\b' . preg_quote(strtolower($bt), '/') . '\b/', $lower)) {
                return ['ok' => false, 'error_code' => 'SQL_TABLE_BLOCKED', 'error' => "Table '{$bt}' contains sensitive records and cannot be queried via ad-hoc SQL."];
            }
        }
        if (preg_match('/^SELECT\s+/i', $stripped) && !preg_match('/\bLIMIT\s+\d+/i', $stripped)) {
            $stripped .= ' LIMIT ' . self::MAX_SQL_ROWS;
        }
        $rows = $db->fetchAll($stripped);
        $rows = array_slice($rows, 0, self::MAX_SQL_ROWS);
        $sanitized = [];
        foreach ($rows as $row) {
            $out = [];
            foreach ($row as $col => $val) {
                if (preg_match(self::SENSITIVE_COLUMN_REGEX, (string)$col)) {
                    $out[$col] = '[REDACTED]';
                } elseif (is_string($val)) {
                    $out[$col] = self::redactSecrets(mb_substr($val, 0, 500));
                } else {
                    $out[$col] = $val;
                }
            }
            $sanitized[] = $out;
        }
        return ['ok' => true, 'tool' => 'query_readonly_sql', 'row_count' => count($sanitized), 'rows' => $sanitized];
    }

    private static function toolGetProviderAudit(Database $db, array $args): array
    {
        $filter = strtolower(trim((string)($args['provider_filter'] ?? '')));
        $providers = $db->fetchAll(
            'SELECT id, name, provider_type, base_url, is_active, is_default, timeout_seconds, balance,
                    last_ping_status, last_ping_latency, last_ping_at, updated_at
             FROM providers ORDER BY provider_type, id'
        );
        if ($filter !== '') {
            $providers = array_values(array_filter(
                $providers,
                static fn(array $p): bool => str_contains(strtolower((string)$p['id'] . ' ' . $p['name']), $filter)
            ));
        }
        $provIds = array_column($providers, 'id');
        $mappings = [];
        $services = [];
        $recentErrors = [];
        if (!empty($provIds)) {
            $allMaps = $db->fetchAll(
                'SELECT provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, failed_charge,
                        price_verification_status, is_active, schema_verified, schema_verification_notes, last_verified_at
                 FROM provider_service_mappings ORDER BY provider_id, service_key'
            );
            $mappings = array_values(array_filter($allMaps, static fn(array $m): bool => in_array((string)$m['provider_id'], $provIds, true)));

            $allSvcs = $db->fetchAll(
                'SELECT service_key, name, provider_id, endpoint, wholesale_cost, selling_price, is_active, fulfilment_mode, provider_schema_verified
                 FROM service_catalogue ORDER BY provider_id, service_key'
            );
            $services = array_values(array_filter($allSvcs, static fn(array $s): bool => in_array((string)$s['provider_id'], $provIds, true)));

            $allLogs = $db->fetchAll(
                'SELECT provider_id, endpoint, method, status_code, latency_ms, reference, LEFT(response_body, 220) AS response_snippet, created_at
                 FROM provider_logs
                 WHERE status_code >= 400 OR status_code = 0 OR response_body LIKE "%error%" OR response_body LIKE "%failed%" OR response_body LIKE "%html%"
                 ORDER BY created_at DESC LIMIT 40'
            );
            $recentErrors = array_values(array_filter($allLogs, static fn(array $l): bool => in_array((string)$l['provider_id'], $provIds, true)));
            $recentErrors = array_slice($recentErrors, 0, 15);
        }

        // Check duplicate endpoint/plan mappings per provider
        $duplicates = [];
        $seen = [];
        foreach ($mappings as $m) {
            if (empty($m['is_active'])) {
                continue;
            }
            $sig = $m['provider_id'] . '|' . strtolower(trim((string)$m['provider_endpoint'])) . '|' . strtolower(trim((string)$m['provider_plan_code']));
            if ($m['provider_endpoint'] !== '' && $m['provider_endpoint'] !== null) {
                if (isset($seen[$sig])) {
                    $duplicates[] = ['provider_id' => $m['provider_id'], 'endpoint' => $m['provider_endpoint'], 'keys' => [$seen[$sig], $m['service_key']]];
                } else {
                    $seen[$sig] = $m['service_key'];
                }
            }
        }

        // Recursively check adapter files in api/adapters/ and api/services/ for timeout overrides
        $adapterChecks = [];
        $rootReal = realpath(HAMBAKTECH_ROOT) ?: HAMBAKTECH_ROOT;
        foreach (['adapters', 'services'] as $scanSub) {
            $scanDir = HAMBAKTECH_ROOT . '/' . $scanSub;
            if (!is_dir($scanDir)) {
                continue;
            }
            $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($scanDir, \FilesystemIterator::SKIP_DOTS));
            foreach ($it as $fi) {
                /** @var \SplFileInfo $fi */
                if (!$fi->isFile()) {
                    continue;
                }
                $fname = $fi->getFilename();
                if (!str_ends_with($fname, 'Adapter.php')) {
                    continue;
                }
                if ($filter !== '' && !str_contains(strtolower($fname), $filter)) {
                    continue;
                }
                $relPath = str_replace('\\', '/', ltrim(str_replace($rootReal, '', (string)$fi->getPathname()), DIRECTORY_SEPARATOR));
                $content = (string)@file_get_contents($fi->getPathname());
                $lineCount = substr_count($content, "\n") + 1;
                $timeoutHits = [];
                foreach (preg_split('/\R/', $content) ?: [] as $ln => $txt) {
                    if (preg_match('/timeout|CURLOPT_TIMEOUT|max\s*\([^)]*,\s*(60|90|120)/i', $txt)) {
                        $timeoutHits[] = 'L' . ($ln + 1) . ': ' . self::redactSecrets(mb_substr(trim($txt), 0, 140));
                        if (count($timeoutHits) >= 10) {
                            break;
                        }
                    }
                }
                $adapterChecks[] = ['file' => $relPath, 'lines' => $lineCount, 'timeout_lines' => $timeoutHits];
            }
        }

        // Scan api/error_log for provider-related warnings
        $logWarnings = [];
        $errFile = HAMBAKTECH_ROOT . '/error_log';
        if (is_file($errFile) && is_readable($errFile)) {
            $lines = @file($errFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
            foreach (array_reverse(array_slice($lines, -200)) as $line) {
                if ($filter === '' || str_contains(strtolower($line), $filter)) {
                    $logWarnings[] = self::redactSecrets(mb_substr($line, 0, 260));
                    if (count($logWarnings) >= 12) {
                        break;
                    }
                }
            }
        }

        return [
            'ok' => true,
            'tool' => 'get_provider_audit',
            'php_max_execution_time' => (int)ini_get('max_execution_time'),
            'providers' => $providers,
            'active_mappings_count' => count(array_filter($mappings, static fn($m) => !empty($m['is_active']))),
            'mappings' => array_slice($mappings, 0, 40),
            'duplicate_endpoint_mappings' => $duplicates,
            'service_catalogue_items' => array_slice($services, 0, 40),
            'recent_provider_errors' => $recentErrors,
            'adapter_checks' => $adapterChecks,
            'error_log_matches' => $logWarnings,
        ];
    }

    private static function toolGetTelecomPricingAudit(Database $db, array $args): array
    {
        $includeAllCount = (int)($args['max_items'] ?? 50);
        $maxItems = max(10, min(80, $includeAllCount));
        $plans = $db->fetchAll(
            'SELECT id, provider_id, provider_plan_id, network, name, size, plan_type, validity,
                    wholesale_cost, price, pricing_mode, markup_percent, discount_percent, admin_price_locked, is_active, sync_disabled
             FROM telecom_plans
             ORDER BY is_active DESC, (price - wholesale_cost) ASC'
        );
        $lossMaking = [];
        $breakEven = [];
        $zeroCost = [];
        $activeCount = 0;
        foreach ($plans as $p) {
            if (!empty($p['is_active'])) {
                $activeCount++;
            }
            $cost = (float)$p['wholesale_cost'];
            $price = (float)$p['price'];
            $margin = round($price - $cost, 2);
            $item = [
                'id' => $p['id'],
                'provider_id' => $p['provider_id'],
                'network' => $p['network'],
                'name' => $p['name'],
                'size' => $p['size'],
                'plan_type' => $p['plan_type'],
                'is_active' => (int)$p['is_active'],
                'wholesale_cost_ngn' => $cost,
                'selling_price_ngn' => $price,
                'margin_ngn' => $margin,
                'pricing_mode' => $p['pricing_mode'],
                'admin_price_locked' => (int)$p['admin_price_locked'],
            ];
            if ($cost <= 0) {
                $zeroCost[] = $item;
            } elseif ($margin < 0) {
                $lossMaking[] = $item;
            } elseif ($margin == 0.0) {
                $breakEven[] = $item;
            }
        }

        // Also check service_catalogue for loss-making or zero-cost items
        $svcs = $db->fetchAll(
            'SELECT service_key, name, provider_id, wholesale_cost, internal_fulfilment_cost, selling_price, is_active, fulfilment_mode
             FROM service_catalogue
             ORDER BY is_active DESC, (selling_price - GREATEST(COALESCE(wholesale_cost,0), COALESCE(internal_fulfilment_cost,0))) ASC'
        );
        $svcLoss = [];
        $svcZeroCost = [];
        foreach ($svcs as $s) {
            $effCost = max((float)($s['wholesale_cost'] ?? 0), (float)($s['internal_fulfilment_cost'] ?? 0));
            $sell = (float)($s['selling_price'] ?? 0);
            $margin = round($sell - $effCost, 2);
            $row = [
                'service_key' => $s['service_key'],
                'name' => $s['name'],
                'provider_id' => $s['provider_id'],
                'is_active' => (int)$s['is_active'],
                'wholesale_cost_ngn' => (float)($s['wholesale_cost'] ?? 0),
                'selling_price_ngn' => $sell,
                'margin_ngn' => $margin,
            ];
            if ($effCost <= 0 && !empty($s['is_active'])) {
                $svcZeroCost[] = $row;
            } elseif ($margin < 0) {
                $svcLoss[] = $row;
            }
        }

        $activeLoss = array_values(array_filter($lossMaking, static fn($i) => $i['is_active'] === 1));
        $inactiveLoss = array_values(array_filter($lossMaking, static fn($i) => $i['is_active'] === 0));

        return [
            'ok' => true,
            'tool' => 'get_telecom_pricing_audit',
            'telecom_total_plans' => count($plans),
            'telecom_active_plans' => $activeCount,
            'telecom_active_loss_making_count' => count($activeLoss),
            'telecom_inactive_loss_making_count' => count($inactiveLoss),
            'telecom_break_even_count' => count($breakEven),
            'telecom_zero_cost_count' => count($zeroCost),
            'telecom_loss_making_items' => array_slice($lossMaking, 0, $maxItems),
            'telecom_break_even_items' => array_slice($breakEven, 0, 15),
            'telecom_zero_cost_items' => array_slice($zeroCost, 0, 15),
            'service_catalogue_loss_count' => count($svcLoss),
            'service_catalogue_loss_items' => array_slice($svcLoss, 0, 20),
            'service_catalogue_zero_cost_active' => array_slice($svcZeroCost, 0, 15),
        ];
    }

    private static function toolGetFinanceAndWalletAudit(Database $db): array
    {
        $walletAgg = $db->fetchOne(
            'SELECT COUNT(*) AS total_wallets,
                    SUM(CASE WHEN balance > 0 THEN 1 ELSE 0 END) AS funded_wallets,
                    SUM(CASE WHEN balance = 0 THEN 1 ELSE 0 END) AS zero_wallets,
                    SUM(CASE WHEN balance < 0 THEN 1 ELSE 0 END) AS negative_wallets,
                    COALESCE(SUM(balance), 0) AS total_balance
             FROM wallets'
        );
        $txByStatus = $db->fetchAll(
            'SELECT status, COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS total_amount FROM transactions GROUP BY status ORDER BY cnt DESC'
        );
        $tx24h = $db->fetchOne(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(CASE WHEN type="credit" THEN amount ELSE 0 END), 0) AS credits, COALESCE(SUM(CASE WHEN type="debit" THEN amount ELSE 0 END), 0) AS debits
             FROM transactions WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)'
        );
        $entryRecon = $db->fetchAll(
            'SELECT reconciliation_status, COUNT(*) AS cnt, COALESCE(SUM(gross_amount), 0) AS gross
             FROM accounting_entries WHERE is_reversed = 0 GROUP BY reconciliation_status'
        );
        $openAlerts = $db->fetchAll(
            'SELECT alert_type, severity, title, expected_amount, recorded_amount, difference_amount, status, first_detected_at
             FROM financial_alerts WHERE status IN ("open","acknowledged","investigating") ORDER BY severity ASC, difference_amount DESC LIMIT 15'
        );
        $providerFloats = $db->fetchAll(
            'SELECT id, name, provider_type, balance, is_active, last_ping_status FROM providers WHERE is_active = 1 ORDER BY balance ASC'
        );
        $recentRecon = $db->fetchAll(
            'SELECT reconcile_number, reconcile_date, account_code, expected_closing, actual_counted, variance_amount, status
             FROM accounting_reconciliations ORDER BY reconcile_date DESC, created_at DESC LIMIT 8'
        );
        return [
            'ok' => true,
            'tool' => 'get_finance_and_wallet_audit',
            'wallets' => $walletAgg,
            'transactions_by_status' => $txByStatus,
            'transactions_last_24h' => $tx24h,
            'accounting_entries_by_recon_status' => $entryRecon,
            'open_financial_alerts' => $openAlerts,
            'active_provider_floats' => $providerFloats,
            'recent_reconciliations' => $recentRecon,
        ];
    }

    private static function toolGetSupportTickets(Database $db, array $args): array
    {
        $statusFilter = trim((string)($args['status_scope'] ?? 'open'));
        $where = $statusFilter === 'all'
            ? '1=1'
            : 't.status IN ("open","pending","in_progress","waiting_customer")';
        $tickets = $db->fetchAll(
            "SELECT t.id, t.ticket_number, t.subject, t.category, t.priority, t.status, t.department, t.order_id, t.assigned_to,
                    t.description, t.created_at, t.updated_at,
                    TIMESTAMPDIFF(HOUR, t.created_at, NOW()) AS age_hours
             FROM support_tickets t
             WHERE {$where}
             ORDER BY FIELD(t.priority, 'urgent', 'high', 'medium', 'low'), t.created_at ASC
             LIMIT 25"
        );
        $repliesMap = [];
        foreach ($tickets as $tk) {
            $replies = $db->fetchAll(
                'SELECT is_staff, is_internal_note, message, created_at FROM support_replies WHERE ticket_id = :tid ORDER BY created_at ASC LIMIT 8',
                ['tid' => $tk['id']]
            );
            $repliesMap[(string)$tk['ticket_number']] = array_map(static fn(array $r): array => [
                'sender' => !empty($r['is_staff']) ? (!empty($r['is_internal_note']) ? 'staff_internal' : 'staff') : 'customer',
                'message' => self::redactSecrets(mb_substr((string)$r['message'], 0, 500)),
                'created_at' => $r['created_at'],
            ], $replies);
        }
        $byStatus = $db->fetchAll('SELECT status, COUNT(*) AS cnt FROM support_tickets GROUP BY status ORDER BY cnt DESC');
        $enriched = [];
        foreach ($tickets as $tk) {
            $enriched[] = [
                'ticket_number' => $tk['ticket_number'],
                'subject' => self::redactSecrets((string)$tk['subject']),
                'category' => $tk['category'],
                'priority' => $tk['priority'],
                'status' => $tk['status'],
                'department' => $tk['department'],
                'order_id' => $tk['order_id'],
                'age_hours' => (int)$tk['age_hours'],
                'description' => self::redactSecrets(mb_substr((string)($tk['description'] ?? ''), 0, 700)),
                'created_at' => $tk['created_at'],
                'replies' => $repliesMap[(string)$tk['ticket_number']] ?? [],
            ];
        }
        return [
            'ok' => true,
            'tool' => 'get_support_tickets',
            'summary_by_status' => $byStatus,
            'returned_count' => count($enriched),
            'tickets' => $enriched,
        ];
    }

    private static function toolGetOperationsBacklog(Database $db, array $args): array
    {
        $modAgg = $db->fetchOne(
            'SELECT COUNT(*) AS total_open,
                    SUM(CASE WHEN TIMESTAMPDIFF(HOUR, created_at, NOW()) >= 24 THEN 1 ELSE 0 END) AS age_24h_plus,
                    SUM(CASE WHEN TIMESTAMPDIFF(HOUR, created_at, NOW()) >= 48 THEN 1 ELSE 0 END) AS age_48h_plus,
                    SUM(CASE WHEN TIMESTAMPDIFF(HOUR, created_at, NOW()) >= 72 THEN 1 ELSE 0 END) AS age_72h_plus,
                    MAX(TIMESTAMPDIFF(HOUR, created_at, NOW())) AS oldest_hours
             FROM modification_requests
             WHERE status IN ("pending","under_review","assigned","processing","query_required")'
        );
        $modItems = $db->fetchAll(
            'SELECT request_number, identity_type, service_name, provider_id, fulfilment_mode, status, provider_status,
                    customer_price, created_at, TIMESTAMPDIFF(HOUR, created_at, NOW()) AS age_hours, LEFT(last_dispatch_error, 160) AS last_error
             FROM modification_requests
             WHERE status IN ("pending","under_review","assigned","processing","query_required")
             ORDER BY created_at ASC LIMIT 15'
        );
        $incidents = $db->fetchAll(
            'SELECT incident_code, severity, status, department_code, affected_component, title, created_at
             FROM hacos_ops_incidents WHERE status IN ("open","investigating","mitigated")
             ORDER BY FIELD(severity, "sev1","sev2","sev3","sev4"), created_at ASC LIMIT 15'
        );
        $alerts = $db->fetchAll(
            'SELECT alert_code, source_module, department_code, severity, title, status, created_at
             FROM hacos_executive_alerts WHERE status = "open"
             ORDER BY FIELD(severity, "critical","high","warning","info"), created_at DESC LIMIT 20'
        );
        $auditIssues = $db->fetchAll(
            'SELECT issue_code, severity, department_code, affected_component, title, status, requires_ceo_approval
             FROM hacos_audit_issues WHERE status IN ("open","investigating","awaiting_approval","in_progress","blocked")
             ORDER BY FIELD(severity, "P0","P1","P2","P3"), created_at ASC LIMIT 20'
        );
        return [
            'ok' => true,
            'tool' => 'get_operations_backlog',
            'modification_requests_summary' => $modAgg,
            'modification_requests_oldest' => $modItems,
            'open_ops_incidents' => $incidents,
            'open_executive_alerts' => $alerts,
            'open_audit_issues' => $auditIssues,
        ];
    }

    private static function toolGetSystemPerformanceHealth(Database $db): array
    {
        $load = function_exists('sys_getloadavg') ? @sys_getloadavg() : null;
        $opcache = function_exists('opcache_get_status') ? @opcache_get_status(false) : false;
        $dbStatus = [];
        foreach (['Threads_connected', 'Threads_running', 'Max_used_connections', 'Connection_errors_max_connections', 'Aborted_connects', 'Slow_queries', 'Questions', 'Uptime'] as $k) {
            try {
                $r = $db->fetchOne('SHOW GLOBAL STATUS LIKE :k', ['k' => $k]);
                $dbStatus[$k] = $r['Value'] ?? null;
            } catch (Throwable) {
            }
        }
        $dbVars = [];
        foreach (['max_connections', 'max_user_connections', 'long_query_time', 'innodb_buffer_pool_size', 'slow_query_log'] as $v) {
            try {
                $r = $db->fetchOne('SHOW VARIABLES LIKE :v', ['v' => $v]);
                $dbVars[$v] = $r['Value'] ?? null;
            } catch (Throwable) {
            }
        }
        $aiProviders = $db->fetchAll(
            'SELECT p.provider_code, p.vendor_type, p.health_status, p.status, p.timeout_sec, p.last_health_check_at,
                    c.circuit_state, c.consecutive_failures, c.last_error_code
             FROM hacos_ai_providers p
             LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
             ORDER BY p.provider_code'
        );
        // Check large archive/backup files accidentally exposed in webroot
        $webroot = dirname(HAMBAKTECH_ROOT);
        $exposedBackups = [];
        if (is_dir($webroot)) {
            foreach (@scandir($webroot) ?: [] as $entry) {
                if (preg_match('/\.(zip|tar|gz|sql|bak)$/i', $entry)) {
                    $full = $webroot . '/' . $entry;
                    if (is_file($full)) {
                        $exposedBackups[] = ['file' => $entry, 'mb' => round((float)@filesize($full) / 1048576, 1)];
                    }
                }
            }
        }
        $errTail = [];
        $errFile = HAMBAKTECH_ROOT . '/error_log';
        if (is_file($errFile) && is_readable($errFile)) {
            $lines = @file($errFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
            foreach (array_slice($lines, -12) as $ln) {
                $errTail[] = self::redactSecrets(mb_substr($ln, 0, 220));
            }
        }
        // Check SchemaSync & cache markers
        $cacheFiles = [];
        $sysFiles = ['services/ServiceAvailabilityService.php', 'core/SchemaSync.php', 'core/Router.php'];
        foreach ($sysFiles as $sf) {
            $full = HAMBAKTECH_ROOT . '/' . $sf;
            if (is_file($full)) {
                $txt = (string)@file_get_contents($full);
                $cacheFiles[$sf] = [
                    'bytes' => strlen($txt),
                    'has_stamp_cache' => str_contains($txt, 'isStampFresh') || str_contains($txt, 'getPublicSummary') || str_contains($txt, 'static'),
                    'modified_utc' => gmdate('Y-m-d H:i:s', (int)@filemtime($full)),
                ];
            }
        }
        return [
            'ok' => true,
            'tool' => 'get_system_performance_health',
            'php_version' => PHP_VERSION,
            'php_max_execution_time' => (int)ini_get('max_execution_time'),
            'php_memory_limit' => ini_get('memory_limit'),
            'apcu_enabled' => function_exists('apcu_enabled') ? (bool)@apcu_enabled() : false,
            'opcache_enabled' => is_array($opcache) ? !empty($opcache['opcache_enabled']) : false,
            'opcache_hit_rate' => is_array($opcache) ? round((float)($opcache['opcache_statistics']['opcache_hit_rate'] ?? 0), 2) : null,
            'server_load_avg_1m_5m_15m' => $load,
            'mysql_status' => $dbStatus,
            'mysql_variables' => $dbVars,
            'ai_providers' => $aiProviders,
            'webroot_archive_files' => $exposedBackups,
            'optimization_markers' => $cacheFiles,
            'api_error_log_tail' => $errTail,
        ];
    }

    private static function toolGetDepartmentRoster(Database $db, array $args): array
    {
        $dept = strtoupper(trim((string)($args['department_code'] ?? '')));
        $depts = $db->fetchAll('SELECT dept_code, name, status, head_user_id FROM hacos_departments ORDER BY display_order, dept_code');
        $params = [];
        $where = 'e.status = "active"';
        if ($dept !== '') {
            $where .= ' AND e.department_code = :dc';
            $params['dc'] = $dept;
        }
        $emps = $db->fetchAll(
            "SELECT e.employee_code, e.display_name, e.department_code, e.job_title, e.is_department_head, m.provider_model_id
             FROM hacos_ai_employees e
             LEFT JOIN hacos_ai_models m ON m.id = e.primary_model_id
             WHERE {$where}
             ORDER BY e.department_code, e.is_department_head DESC, e.employee_code",
            $params
        );
        return [
            'ok' => true,
            'tool' => 'get_department_roster',
            'departments_count' => count($depts),
            'departments_without_human_head' => count(array_filter($depts, static fn($d) => empty($d['head_user_id']))),
            'departments' => $depts,
            'active_ai_employees_count' => count($emps),
            'ai_employees' => $emps,
        ];
    }

    private static function toolGetDepartmentPerformanceMetrics(Database $db): array
    {
        $depts = $db->fetchAll('SELECT dept_code, name, status, head_user_id FROM hacos_departments WHERE status = "active" ORDER BY display_order, dept_code');
        $taskRows = $db->fetchAll(
            'SELECT department_code, status,
                    COUNT(*) AS cnt,
                    SUM(CASE WHEN due_at IS NOT NULL AND due_at < NOW() AND status NOT IN ("completed","cancelled") THEN 1 ELSE 0 END) AS overdue_cnt
             FROM hacos_department_tasks
             GROUP BY department_code, status'
        );
        $runRows = $db->fetchAll(
            'SELECT department_code, status, COUNT(*) AS cnt, COALESCE(SUM(tokens_used), 0) AS tokens, COALESCE(SUM(estimated_cost_usd), 0) AS est_usd
             FROM hacos_ai_task_runs
             GROUP BY department_code, status'
        );
        $issueRows = $db->fetchAll(
            'SELECT department_code, status, severity, COUNT(*) AS cnt
             FROM hacos_audit_issues
             WHERE status NOT IN ("verified","closed","wont_fix")
             GROUP BY department_code, status, severity'
        );
        $incidentRows = $db->fetchAll(
            'SELECT department_code, severity, COUNT(*) AS cnt
             FROM hacos_ops_incidents
             WHERE status IN ("open","investigating","mitigated")
             GROUP BY department_code, severity'
        );
        $aiCounts = $db->fetchAll(
            'SELECT department_code, COUNT(*) AS ai_count, SUM(is_department_head) AS ai_heads
             FROM hacos_ai_employees WHERE status = "active" GROUP BY department_code'
        );

        $board = [];
        foreach ($depts as $d) {
            $code = (string)$d['dept_code'];
            $board[$code] = [
                'dept_code' => $code,
                'name' => (string)$d['name'],
                'human_head_assigned' => !empty($d['head_user_id']),
                'ai_employees' => 0,
                'ai_head_assigned' => false,
                'tasks' => ['open' => 0, 'in_progress' => 0, 'blocked' => 0, 'awaiting_approval' => 0, 'escalated' => 0, 'completed' => 0, 'overdue' => 0],
                'ai_runs' => ['completed' => 0, 'failed' => 0, 'running' => 0, 'tokens' => 0, 'est_usd' => 0.0],
                'open_audit_issues' => 0,
                'open_incidents' => 0,
            ];
        }
        foreach ($aiCounts as $a) {
            $c = (string)$a['department_code'];
            if (isset($board[$c])) {
                $board[$c]['ai_employees'] = (int)$a['ai_count'];
                $board[$c]['ai_head_assigned'] = ((int)$a['ai_heads']) > 0;
            }
        }
        foreach ($taskRows as $t) {
            $c = (string)$t['department_code'];
            $st = (string)$t['status'];
            if (isset($board[$c])) {
                if (isset($board[$c]['tasks'][$st])) {
                    $board[$c]['tasks'][$st] += (int)$t['cnt'];
                }
                $board[$c]['tasks']['overdue'] += (int)$t['overdue_cnt'];
            }
        }
        foreach ($runRows as $r) {
            $c = (string)$r['department_code'];
            $st = (string)$r['status'];
            if (isset($board[$c])) {
                if (isset($board[$c]['ai_runs'][$st])) {
                    $board[$c]['ai_runs'][$st] += (int)$r['cnt'];
                }
                $board[$c]['ai_runs']['tokens'] += (int)$r['tokens'];
                $board[$c]['ai_runs']['est_usd'] = round($board[$c]['ai_runs']['est_usd'] + (float)$r['est_usd'], 4);
            }
        }
        foreach ($issueRows as $i) {
            $c = (string)$i['department_code'];
            if (isset($board[$c])) {
                $board[$c]['open_audit_issues'] += (int)$i['cnt'];
            }
        }
        foreach ($incidentRows as $inc) {
            $c = (string)$inc['department_code'];
            if (isset($board[$c])) {
                $board[$c]['open_incidents'] += (int)$inc['cnt'];
            }
        }
        $pendingApprovals = (int)($db->fetchOne('SELECT COUNT(*) AS c FROM hacos_approvals WHERE status IN ("pending","clarification_requested")')['c'] ?? 0);
        return [
            'ok' => true,
            'tool' => 'get_department_performance_metrics',
            'pending_ceo_approvals' => $pendingApprovals,
            'departments' => array_values($board),
        ];
    }

    private static function toolGetPriorProjectContext(Database $db, array $args): array
    {
        $taskCode = strtoupper(trim((string)($args['task_code'] ?? '')));
        $search = trim((string)($args['query'] ?? ''));
        $limit = max(1, min(12, (int)($args['limit'] ?? 8)));

        if ($taskCode !== '') {
            $task = $db->fetchOne(
                'SELECT t.task_code, t.title, t.description, t.department_code, t.priority, t.status, t.approval_id,
                        t.resolution_notes, t.completed_at, t.created_at, t.updated_at,
                        e.employee_code, e.display_name AS assigned_ai_name
                 FROM hacos_department_tasks t
                 LEFT JOIN hacos_ai_employees e ON e.id = t.assigned_ai_employee_id
                 WHERE t.task_code = :tc LIMIT 1',
                ['tc' => $taskCode]
            );
            if (!$task) {
                return ['ok' => false, 'tool' => 'get_prior_project_context', 'error' => "Task '{$taskCode}' not found."];
            }
            $approval = null;
            if (!empty($task['approval_id'])) {
                $approval = $db->fetchOne(
                    'SELECT approval_code, action_type, risk_level, status, reason, decided_at FROM hacos_approvals WHERE id = :id LIMIT 1',
                    ['id' => $task['approval_id']]
                );
            }
            $relatedRuns = $db->fetchAll(
                'SELECT r.run_code, r.status, r.steps_taken, r.tool_calls_count, r.tokens_used, r.estimated_cost_usd,
                        LEFT(r.output_summary, 1600) AS output_excerpt, r.finished_at
                 FROM hacos_ai_task_runs r
                 WHERE r.department_code = :dc AND r.task_title = :ti
                 ORDER BY r.created_at DESC LIMIT 3',
                ['dc' => $task['department_code'], 'ti' => $task['title']]
            );
            $relatedFixes = $db->fetchAll(
                'SELECT task_code, title, status, approval_id, LEFT(resolution_notes, 500) AS notes
                 FROM hacos_department_tasks
                 WHERE resolution_notes LIKE :ref AND task_code <> :self
                 ORDER BY created_at DESC LIMIT 5',
                ['ref' => '%' . $taskCode . '%', 'self' => $taskCode]
            );
            return [
                'ok' => true,
                'tool' => 'get_prior_project_context',
                'task' => $task,
                'linked_approval' => $approval,
                'related_runs' => $relatedRuns,
                'related_follow_up_tasks' => $relatedFixes,
            ];
        }

        $params = [];
        $where = '1=1';
        if ($search !== '') {
            $where = '(t.title LIKE :q OR t.description LIKE :q2 OR t.resolution_notes LIKE :q3 OR t.task_code LIKE :q4 OR t.department_code LIKE :q5)';
            $like = '%' . $search . '%';
            $params = ['q' => $like, 'q2' => $like, 'q3' => $like, 'q4' => $like, 'q5' => $like];
        }
        $tasks = $db->fetchAll(
            "SELECT t.task_code, t.title, t.department_code, t.priority, t.status, t.approval_id,
                    LEFT(t.resolution_notes, 550) AS findings_excerpt, t.completed_at, t.created_at,
                    e.employee_code, e.display_name AS assigned_ai_name
             FROM hacos_department_tasks t
             LEFT JOIN hacos_ai_employees e ON e.id = t.assigned_ai_employee_id
             WHERE {$where}
             ORDER BY t.created_at DESC
             LIMIT {$limit}",
            $params
        );
        $approvals = $db->fetchAll(
            'SELECT approval_code, department_code, action_type, risk_level, status, resource_id, LEFT(reason, 220) AS reason, created_at
             FROM hacos_approvals
             ORDER BY created_at DESC
             LIMIT 10'
        );
        return [
            'ok' => true,
            'tool' => 'get_prior_project_context',
            'matching_tasks_count' => count($tasks),
            'tasks' => $tasks,
            'recent_approvals' => $approvals,
        ];
    }

    private static function toolCreateApprovalRequest(Database $db, array $ctx, array $aiEmployee, array $args, array $options): array
    {
        if (isset($options['persist_writes']) && !$options['persist_writes']) {
            return [
                'ok' => true,
                'tool' => 'create_approval_request',
                'dry_run' => true,
                'message' => 'Approval preview generated (dry-run mode).',
                'proposed_action' => (string)($args['action_type'] ?? 'change_proposal'),
            ];
        }
        $actionType = preg_replace('/[^a-z0-9_]/', '_', strtolower(trim((string)($args['action_type'] ?? 'production_change')))) ?: 'production_change';
        $dept = strtoupper(trim((string)($args['department_code'] ?? $aiEmployee['department_code'] ?? 'EXEC')));
        $reason = mb_substr(trim((string)($args['reason'] ?? 'CEO approval required before applying production changes.')), 0, 480);
        $risk = strtolower(trim((string)($args['risk_level'] ?? 'high')));
        if (!in_array($risk, ['low', 'medium', 'high', 'critical'], true)) {
            $risk = 'high';
        }
        $summary = is_array($args['summary_points'] ?? null) ? $args['summary_points'] : [$reason];
        $resourceType = mb_substr(trim((string)($args['resource_type'] ?? 'production_system')), 0, 64);
        $resourceId = mb_substr(trim((string)($args['resource_id'] ?? $dept)), 0, 128);

        // Dedupe recent identical pending approval (24h window)
        $existing = $db->fetchOne(
            'SELECT approval_code, status FROM hacos_approvals
             WHERE action_type = :at AND resource_id = :rid AND department_code = :dc AND status = "pending"
               AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
             LIMIT 1',
            ['at' => $actionType, 'rid' => $resourceId, 'dc' => $dept]
        );
        if ($existing) {
            return [
                'ok' => true,
                'tool' => 'create_approval_request',
                'approval_code' => $existing['approval_code'],
                'status' => $existing['status'],
                'deduplicated' => true,
            ];
        }

        $id = Security::generateUuid();
        $code = 'APR-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
        $snapshot = [
            'requested_by_ai' => (string)($aiEmployee['employee_code'] ?? 'AIE-EXEC-COS'),
            'department_code' => $dept,
            'action_type' => $actionType,
            'resource_type' => $resourceType,
            'resource_id' => $resourceId,
            'summary' => $summary,
        ];
        $snapJson = json_encode($snapshot, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        $db->execute(
            'INSERT INTO hacos_approvals
             (id, approval_code, tier, action_type, resource_type, resource_id, department_code, country_code, risk_level,
              reason, plain_summary_json, requested_by_type, requested_by_user_id, requested_by_ai_id, required_role,
              payload_snapshot_json, payload_sha256, status, audit_ref, expires_at)
             VALUES
             (:id, :ac, 4, :at, :rt, :rid, :dc, "NG", :rl, :rsn, :psj, "ai_employee", :uid, :aiid, "ceo", :ps, :sha, "pending", :aref, DATE_ADD(NOW(), INTERVAL 7 DAY))',
            [
                'id' => $id,
                'ac' => $code,
                'at' => $actionType,
                'rt' => $resourceType,
                'rid' => $resourceId,
                'dc' => $dept,
                'rl' => $risk,
                'rsn' => $reason,
                'psj' => json_encode(['bullets' => array_slice($summary, 0, 6)], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'uid' => $ctx['user_id'] ?? null,
                'aiid' => $aiEmployee['id'] ?? null,
                'ps' => $snapJson,
                'sha' => hash('sha256', $snapJson),
                'aref' => 'agentic:' . $code,
            ]
        );
        return ['ok' => true, 'tool' => 'create_approval_request', 'approval_id' => $id, 'approval_code' => $code, 'status' => 'pending', 'tier' => 4, 'risk_level' => $risk];
    }

    private static function toolRecordTaskAndStatus(Database $db, array $ctx, array $aiEmployee, array $args, array $options): array
    {
        if (isset($options['persist_writes']) && !$options['persist_writes']) {
            return ['ok' => true, 'tool' => 'record_task_and_status', 'dry_run' => true];
        }
        $taskCode = strtoupper(trim((string)($args['task_code'] ?? '')));
        $dept = strtoupper(trim((string)($args['department_code'] ?? $aiEmployee['department_code'] ?? 'EXEC')));
        $title = mb_substr(trim((string)($args['title'] ?? '')), 0, 195);
        $desc = mb_substr(trim((string)($args['description'] ?? '')), 0, 2000);
        $priority = strtolower(trim((string)($args['priority'] ?? 'medium')));
        if (!in_array($priority, ['low', 'medium', 'high', 'critical'], true)) {
            $priority = 'medium';
        }
        $canonicalStatus = strtolower(trim((string)($args['status'] ?? 'in_progress')));
        $enumStatus = match ($canonicalStatus) {
            'queued', 'assigned', 'open' => 'open',
            'in_progress' => 'in_progress',
            'awaiting_approval' => 'awaiting_approval',
            'blocked' => 'blocked',
            'escalated' => 'escalated',
            'completed' => 'completed',
            'failed' => 'blocked',
            default => 'in_progress',
        };
        $evidence = mb_substr(trim((string)($args['evidence_notes'] ?? '')), 0, 2500);
        if ($enumStatus === 'completed' && $evidence === '') {
            $enumStatus = 'in_progress';
            $canonicalStatus = 'in_progress';
            $evidence = 'Cannot mark completed without concrete evidence notes.';
        }
        if ($taskCode !== '') {
            $existing = $db->fetchOne('SELECT id FROM hacos_department_tasks WHERE task_code = :tc LIMIT 1', ['tc' => $taskCode]);
            if ($existing) {
                $db->execute(
                    'UPDATE hacos_department_tasks
                     SET status = :st, resolution_notes = CONCAT(COALESCE(resolution_notes, ""), :note),
                         completed_at = CASE WHEN :st2 = "completed" THEN NOW() ELSE completed_at END
                     WHERE id = :id',
                    [
                        'st' => $enumStatus,
                        'st2' => $enumStatus,
                        'note' => "\n[" . gmdate('Y-m-d H:i:s') . "Z | {$canonicalStatus}] " . $evidence,
                        'id' => $existing['id'],
                    ]
                );
                return ['ok' => true, 'tool' => 'record_task_and_status', 'task_code' => $taskCode, 'db_status' => $enumStatus, 'canonical_status' => $canonicalStatus, 'updated' => true];
            }
        }
        if ($title === '') {
            return ['ok' => false, 'error' => 'title is required when creating a task'];
        }
        $id = Security::generateUuid();
        $code = $taskCode !== '' ? $taskCode : ('TSK-' . $dept . '-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(2)), 0, 4)));
        $db->execute(
            'INSERT INTO hacos_department_tasks
             (id, task_code, title, description, department_code, country_code, priority, status, assigned_ai_employee_id, resolution_notes, created_by_user_id, completed_at)
             VALUES
             (:id, :tc, :ti, :ds, :dc, "NG", :pr, :st, :aiid, :rn, :uid, CASE WHEN :st2 = "completed" THEN NOW() ELSE NULL END)',
            [
                'id' => $id, 'tc' => $code, 'ti' => $title, 'ds' => $desc, 'dc' => $dept,
                'pr' => $priority, 'st' => $enumStatus, 'st2' => $enumStatus,
                'aiid' => $aiEmployee['id'] ?? null,
                'rn' => "[canonical_status={$canonicalStatus}] " . $evidence,
                'uid' => $ctx['user_id'] ?? null,
            ]
        );
        return ['ok' => true, 'tool' => 'record_task_and_status', 'task_id' => $id, 'task_code' => $code, 'db_status' => $enumStatus, 'canonical_status' => $canonicalStatus, 'created' => true];
    }

    // -------------------------------------------------------------------------
    // Security helpers & OpenAI tool schemas
    // -------------------------------------------------------------------------

    private static function isBlockedFilePath(string $relPath): bool
    {
        $norm = str_replace('\\', '/', $relPath);
        foreach (self::BLOCKED_FILE_PATTERNS as $rx) {
            if (preg_match($rx, $norm)) {
                return true;
            }
        }
        return false;
    }

    public static function redactSecrets(string $text): string
    {
        $clean = preg_replace('/\b(sk-[A-Za-z0-9_\-]{12,}|pk_(?:live|test)_[A-Za-z0-9_\-]{10,}|sk_(?:live|test)_[A-Za-z0-9_\-]{10,}|whsec_[A-Za-z0-9_\-]{10,}|FLWSECK[-_A-Za-z0-9]{10,})\b/', '[REDACTED_KEY]', $text) ?? $text;
        $clean = preg_replace('/(Bearer\s+)[A-Za-z0-9._\-]{10,}/i', '$1[REDACTED]', $clean) ?? $clean;
        $clean = preg_replace('/(["\']?(?:api_?key|secret_?key|password|db_?pass|smtp_?pass|auth_?token|private_?key)["\']?\s*[:=>]+\s*["\'])([^"\']{4,})(["\'])/i', '$1[REDACTED]$3', $clean) ?? $clean;
        return $clean;
    }

    private static function scrubRecursive(mixed $value): mixed
    {
        if (is_string($value)) {
            return self::redactSecrets($value);
        }
        if (is_array($value)) {
            $out = [];
            foreach ($value as $k => $v) {
                if (is_string($k) && preg_match(self::SENSITIVE_COLUMN_REGEX, $k) && !str_contains($k, 'count') && !str_contains($k, 'status')) {
                    $out[$k] = '[REDACTED]';
                } else {
                    $out[$k] = self::scrubRecursive($v);
                }
            }
            return $out;
        }
        return $value;
    }

    private static function logToolCall(
        Database $db,
        array $ctx,
        array $aiEmployee,
        string $toolName,
        array $args,
        array $result,
        string $status,
        int $durMs,
        array $options
    ): void {
        try {
            $reqId = 'agtool_' . bin2hex(random_bytes(6));
            $db->execute(
                'INSERT INTO hacos_ai_tool_execution_logs
                 (id, request_id, run_id, ai_employee_id, tool_key, department_code, actor_user_id,
                  input_summary_json, output_summary_json, result_status, error_code, error_message, duration_ms, executed_at)
                 VALUES
                 (:id, :rid, :runid, :aiid, :tk, :dc, :uid, :inp, :out, :st, :ec, :emsg, :dur, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'rid' => $reqId,
                    'runid' => isset($options['run_id']) && trim((string)$options['run_id']) !== '' ? substr(trim((string)$options['run_id']), 0, 36) : null,
                    'aiid' => $aiEmployee['id'] ?? null,
                    'tk' => substr($toolName, 0, 64),
                    'dc' => strtoupper(substr((string)($aiEmployee['department_code'] ?? 'EXEC'), 0, 24)),
                    'uid' => $ctx['user_id'] ?? null,
                    'inp' => mb_substr(json_encode(self::scrubRecursive($args), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}', 0, 1800),
                    'out' => mb_substr(json_encode(['ok' => !isset($result['ok']) || !empty($result['ok']), 'summary_bytes' => strlen(json_encode($result) ?: '')], JSON_UNESCAPED_SLASHES) ?: '{}', 0, 1000),
                    'st' => in_array($status, ['success', 'denied', 'failed', 'blocked', 'pending_approval'], true) ? $status : 'failed',
                    'ec' => isset($result['error_code']) ? substr((string)$result['error_code'], 0, 64) : null,
                    'emsg' => isset($result['error']) ? mb_substr(self::redactSecrets((string)$result['error']), 0, 250) : null,
                    'dur' => max(0, $durMs),
                ]
            );
        } catch (Throwable) {
            // Logging failure must never break tool execution
        }
    }

    /**
     * @return array<string, array<string, mixed>>
     */
    private static function allToolSchemas(): array
    {
        $fn = static fn(string $name, string $desc, array $props, array $required = []): array => [
            'type' => 'function',
            'function' => [
                'name' => $name,
                'description' => $desc,
                'parameters' => [
                    'type' => 'object',
                    'properties' => empty($props) ? new \stdClass() : $props,
                    'required' => $required,
                ],
            ],
        ];
        return [
            'search_knowledge' => $fn(
                'search_knowledge',
                'Search HAMBAK internal approved knowledge base (architecture, SOPs, API specs, policies, live runtime snapshot).',
                [
                    'query' => ['type' => 'string', 'description' => 'Search query'],
                    'department_code' => ['type' => 'string', 'description' => 'Optional department code filter (DEV, API, TECH, FIN, CS, OPS, COMP, EXEC)'],
                    'top_k' => ['type' => 'integer', 'description' => 'Max chunks to return (1-8)'],
                ],
                ['query']
            ),
            'list_source_files' => $fn(
                'list_source_files',
                'List application source files inside a permitted HAMBAK directory (controllers, services, core, cron, docs/HOCOS_KNOWLEDGE).',
                [
                    'subdir' => ['type' => 'string', 'description' => 'Subdirectory name (adapters, adapters/verification, adapters/telecom, adapters/payment, controllers, services, core, cron, docs/HOCOS_KNOWLEDGE)'],
                    'name_contains' => ['type' => 'string', 'description' => 'Optional case-insensitive filename filter'],
                ]
            ),
            'read_source_file' => $fn(
                'read_source_file',
                'Read a line range (max 220 lines) from a permitted HAMBAK PHP/JS/MD source file (secrets are redacted automatically).',
                [
                    'path' => ['type' => 'string', 'description' => 'Relative path under api/, e.g. services/TheGreenDomeAdapter.php'],
                    'start_line' => ['type' => 'integer', 'description' => '1-indexed start line'],
                    'end_line' => ['type' => 'integer', 'description' => '1-indexed end line'],
                ],
                ['path']
            ),
            'search_source_code' => $fn(
                'search_source_code',
                'Search for a text substring across PHP/MD/JS/TS files inside one permitted directory.',
                [
                    'pattern' => ['type' => 'string', 'description' => 'Case-insensitive text to search'],
                    'subdir' => ['type' => 'string', 'description' => 'Permitted directory: adapters, controllers, services, core, cron'],
                    'file_contains' => ['type' => 'string', 'description' => 'Optional filename filter, e.g. TheGreenDome'],
                ],
                ['pattern', 'subdir']
            ),
            'inspect_db_schema' => $fn(
                'inspect_db_schema',
                'List live MySQL tables (when table omitted) or show columns/types for one table.',
                [
                    'table' => ['type' => 'string', 'description' => 'Optional table name'],
                    'filter' => ['type' => 'string', 'description' => 'Optional substring filter when listing tables'],
                ]
            ),
            'query_readonly_sql' => $fn(
                'query_readonly_sql',
                'Run one safe read-only SELECT/SHOW/DESCRIBE/EXPLAIN query against live MySQL (max 50 rows; sensitive tables/columns blocked).',
                [
                    'sql' => ['type' => 'string', 'description' => 'Single read-only SQL query'],
                ],
                ['sql']
            ),
            'get_provider_audit' => $fn(
                'get_provider_audit',
                'Audit live external providers (no secrets): config, timeouts, service mappings, duplicate endpoints, catalogue items, recent HTTP errors, adapter timeout code lines, and error_log matches.',
                [
                    'provider_filter' => ['type' => 'string', 'description' => 'Optional filter such as greendome, 2sure, ulama, paystack, vtpass'],
                ]
            ),
            'get_telecom_pricing_audit' => $fn(
                'get_telecom_pricing_audit',
                'Inspect ALL telecom_plans and service_catalogue prices vs wholesale cost to identify every loss-making, break-even, or zero-cost item.',
                [
                    'max_items' => ['type' => 'integer', 'description' => 'Max loss-making items to return (10-80)'],
                ]
            ),
            'get_finance_and_wallet_audit' => $fn(
                'get_finance_and_wallet_audit',
                'Live wallets summary (count, funded, zero, negative, balance), transactions by status & 24h flow, unreconciled accounting entries, open financial alerts, provider floats, and recent reconciliations.',
                []
            ),
            'get_support_tickets' => $fn(
                'get_support_tickets',
                'Read live customer support tickets (with description, age, priority, order_id, and reply history) so Customer Service can investigate and draft accurate responses.',
                [
                    'status_scope' => ['type' => 'string', 'description' => 'open (default) or all'],
                ]
            ),
            'get_operations_backlog' => $fn(
                'get_operations_backlog',
                'Read delayed NIN/BVN modification requests (with aging buckets), open ops incidents, open executive alerts, and open audit issues.',
                []
            ),
            'get_system_performance_health' => $fn(
                'get_system_performance_health',
                'Inspect live PHP runtime, opcache/apcu, server load average, MySQL connection/slow-query counters & limits, AI provider health/circuits, webroot backup exposure, and api/error_log tail.',
                []
            ),
            'get_department_roster' => $fn(
                'get_department_roster',
                'Read all 13 HAMBAK departments (including human head status) and active AI employees with their roles, AI head flags, and assigned models.',
                [
                    'department_code' => ['type' => 'string', 'description' => 'Optional department filter'],
                ]
            ),
            'get_department_performance_metrics' => $fn(
                'get_department_performance_metrics',
                'Read per-department live operational scorecard: open/in_progress/blocked/awaiting_approval/escalated/completed/overdue tasks, AI run stats, open audit issues, and open incidents.',
                []
            ),
            'get_prior_project_context' => $fn(
                'get_prior_project_context',
                'Retrieve prior HOCOS tasks, verified findings, evidence notes, AI task runs, and linked CEO approvals for follow-up continuity without asking the CEO to repeat background.',
                [
                    'task_code' => ['type' => 'string', 'description' => 'Exact task_code to inspect in full detail (optional)'],
                    'query' => ['type' => 'string', 'description' => 'Search keyword such as TheGreenDome, telecom, MTN, dashboard, wallet (optional)'],
                    'limit' => ['type' => 'integer', 'description' => 'Max matching tasks to return (1-12)'],
                ]
            ),
            'create_approval_request' => $fn(
                'create_approval_request',
                'Create a pending Tier-4 CEO approval request in hacos_approvals before any production mutation (pricing change, wallet fix, provider config, deployment, refund, file deletion).',
                [
                    'action_type' => ['type' => 'string', 'description' => 'Short snake_case action key'],
                    'department_code' => ['type' => 'string', 'description' => 'Responsible department code'],
                    'risk_level' => ['type' => 'string', 'description' => 'low, medium, high, or critical'],
                    'resource_type' => ['type' => 'string', 'description' => 'Target resource type'],
                    'resource_id' => ['type' => 'string', 'description' => 'Target resource identifier'],
                    'reason' => ['type' => 'string', 'description' => 'Clear plain-language reason CEO approval is needed'],
                    'summary_points' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => '2-5 concrete bullets of what will change after approval'],
                ],
                ['action_type', 'department_code', 'reason']
            ),
            'record_task_and_status' => $fn(
                'record_task_and_status',
                'Create or update a department task record in hacos_department_tasks with truthful lifecycle state and concrete evidence notes.',
                [
                    'task_code' => ['type' => 'string', 'description' => 'Existing task_code to update, or omit to generate'],
                    'department_code' => ['type' => 'string', 'description' => 'Responsible department code'],
                    'title' => ['type' => 'string', 'description' => 'Task title'],
                    'description' => ['type' => 'string', 'description' => 'Objective and scope'],
                    'priority' => ['type' => 'string', 'description' => 'low, medium, high, or critical'],
                    'status' => ['type' => 'string', 'description' => 'queued, assigned, in_progress, awaiting_approval, completed, failed, or blocked'],
                    'evidence_notes' => ['type' => 'string', 'description' => 'Concrete verified evidence produced'],
                ],
                ['department_code', 'status']
            ),
            'dev_ws_list_files' => self::fn(
                'dev_ws_list_files',
                'List files inside the isolated non-production DEV sandbox workspace (never live production).',
                ['workspace_id' => ['type' => 'string'], 'subdir' => ['type' => 'string']],
                []
            ),
            'dev_ws_read_file' => self::fn(
                'dev_ws_read_file',
                'Read a file inside the isolated DEV workspace (secret-redacted).',
                ['workspace_id' => ['type' => 'string'], 'path' => ['type' => 'string'], 'start_line' => ['type' => 'integer'], 'max_lines' => ['type' => 'integer']],
                ['path']
            ),
            'dev_ws_write_file' => self::fn(
                'dev_ws_write_file',
                'Create or overwrite a file strictly inside the isolated non-production DEV workspace.',
                ['workspace_id' => ['type' => 'string'], 'path' => ['type' => 'string'], 'content' => ['type' => 'string']],
                ['path', 'content']
            ),
            'dev_ws_patch_file' => self::fn(
                'dev_ws_patch_file',
                'Apply a targeted exact search/replace patch inside the isolated DEV workspace and return a unified diff.',
                ['workspace_id' => ['type' => 'string'], 'path' => ['type' => 'string'], 'search' => ['type' => 'string'], 'replace' => ['type' => 'string']],
                ['path', 'search', 'replace']
            ),
            'dev_ws_get_diff' => self::fn(
                'dev_ws_get_diff',
                'Return the unified diff and SHA-256 checksum for a modified file in the isolated DEV workspace.',
                ['workspace_id' => ['type' => 'string'], 'path' => ['type' => 'string']],
                ['path']
            ),
            'dev_ws_run_check' => self::fn(
                'dev_ws_run_check',
                'Run an allow-listed check (php_syntax, tsc_check, vite_build, api_mock_test, unit_test) inside the isolated workspace.',
                ['workspace_id' => ['type' => 'string'], 'check' => ['type' => 'string'], 'path' => ['type' => 'string']],
                ['check']
            ),
            'dev_ws_save_artifact' => self::fn(
                'dev_ws_save_artifact',
                'Save a verifiable development artifact manifest requiring concrete files_modified, diff_sha256, commands, and tests.',
                ['workspace_id' => ['type' => 'string'], 'task_code' => ['type' => 'string'], 'files_inspected' => ['type' => 'array', 'items' => ['type' => 'string']], 'files_modified' => ['type' => 'array', 'items' => ['type' => 'string']], 'diff_sha256' => ['type' => 'string'], 'commands_executed' => ['type' => 'array', 'items' => ['type' => 'string']], 'tests' => ['type' => 'array', 'items' => ['type' => 'string']], 'build_status' => ['type' => 'string']],
                ['task_code']
            ),
            'dev_ws_record_qa_verdict' => self::fn(
                'dev_ws_record_qa_verdict',
                'Independent QA verdict recorder (AIE-DEV-QA only; blocks self-approval and requires executed test evidence).',
                ['workspace_id' => ['type' => 'string'], 'artifact_code' => ['type' => 'string'], 'verdict' => ['type' => 'string'], 'evidence_summary' => ['type' => 'string'], 'tests_executed' => ['type' => 'array', 'items' => ['type' => 'string']], 'defects_found' => ['type' => 'array', 'items' => ['type' => 'string']]],
                ['artifact_code', 'verdict', 'evidence_summary']
            ),
        ];
    }
}
