<?php
/**
 * @file HacosDevWorkspaceService.php
 * Secure, isolated, non-production AI Software-Development Workspace for HOCOS DEV workforce.
 *
 * Security invariants:
 * - Confines all reads/writes/patches/diffs/artifacts strictly inside an isolated workspace root
 *   (outside live public_html) verified via realpath() prefix checks.
 * - Never permits unrestricted shell execution: only allow-listed checks run via argument arrays.
 * - Hard-blocks .env, credentials, keys, config/database.php, SQL dumps, backups, and symlink escapes.
 * - Enforces per-employee DEV tool matrix (MR CRIS coordinates; BE/PHP edit backend; FE/RCT edit src/;
 *   INT runs mock API tests; QA reviews independently and CANNOT self-approve own code; DEP packages
 *   read-only deployment-prep bundles and NEVER deploys to live production).
 * - Requires concrete evidence (files modified, unified diff SHA-256, commands, test results)
 *   before any artifact can be recorded as a completed software-development task.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use Throwable;

final class HacosDevWorkspaceService
{
    public const MAX_FILE_BYTES = 262144; // 256 KB per isolated workspace file
    public const MAX_DIFF_BYTES = 65536;
    public const DEFAULT_WORKSPACE_ID = 'ws_default';

    private const ALLOWED_EXTENSIONS = [
        'php', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'json', 'css', 'html', 'md', 'sql', 'txt', 'yml', 'yaml', 'py',
    ];

    private const BLOCKED_PATH_PATTERNS = [
        '#(^|/)\.env($|\.)#i',
        '#(^|/)config/(database|env|config|DatabaseConfig)\.php$#i',
        '#\.(pem|key|p12|pfx|crt|cer|der|bak|zip|tar|gz|log|sqlite)$#i',
        '#(^|/)\.git(/|$)#i',
        '#(^|/)node_modules(/|$)#i',
        '#(^|/)public_html(/|$)#i',
        '#(^|/)_tmp_#i',
    ];

    private const ALLOWED_WRITE_ROOTS = [
        'backend/',
        'src/',
        'tests/',
        'docs/',
        'migrations_draft/',
        'mocks/',
        '.artifacts/',
    ];

    /**
     * Strict per-employee DEV capability matrix.
     *
     * @var array<string, array<int, string>>
     */
    private const EMPLOYEE_TOOL_MATRIX = [
        'AIDEV' => [
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
            'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact',
        ],
        'AIE-DEV-BE' => [
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
            'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact',
        ],
        'AIE-DEV-PHP' => [
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
            'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact',
        ],
        'AIE-DEV-DB' => [
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
            'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact',
        ],
        'AIE-DEV-FE' => [
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
            'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact',
        ],
        'AIE-DEV-RCT' => [
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
            'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact',
        ],
        'AIE-DEV-INT' => [
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_write_file', 'dev_ws_patch_file',
            'dev_ws_get_diff', 'dev_ws_run_check', 'dev_ws_save_artifact',
        ],
        'AIE-DEV-QA' => [
            // QA is intentionally read-only on source files and owns independent defect reporting & verdicts.
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_get_diff', 'dev_ws_run_check',
            'dev_ws_save_artifact', 'dev_ws_record_qa_verdict',
        ],
        'AIE-DEV-DEP' => [
            // Deployment Prep packages diffs/manifests/rollback plans only — zero live deploy capability.
            'dev_ws_list_files', 'dev_ws_read_file', 'dev_ws_get_diff', 'dev_ws_save_artifact',
        ],
    ];

    /**
     * Allow-listed validation commands mapped to fixed argument arrays (no shell interpolation).
     *
     * @var array<string, array<int, string>>
     */
    private const ALLOWED_CHECKS = [
        'php_syntax'    => ['php', '-l'],
        'tsc_check'     => ['npx', '--no-install', 'tsc', '--noEmit'],
        'vite_build'    => ['npx', '--no-install', 'vite', 'build'],
        'api_mock_test' => ['python3', 'tests/test_api_mock.py'],
        'unit_test'     => ['python3', 'tests/run_unit_tests.py'],
    ];

    /**
     * Return all DEV workspace tool names.
     *
     * @return array<int, string>
     */
    public static function allToolNames(): array
    {
        return [
            'dev_ws_list_files',
            'dev_ws_read_file',
            'dev_ws_write_file',
            'dev_ws_patch_file',
            'dev_ws_get_diff',
            'dev_ws_run_check',
            'dev_ws_save_artifact',
            'dev_ws_record_qa_verdict',
        ];
    }

    /**
     * Check whether an AI employee is authorized to call a specific DEV workspace tool.
     *
     * @return array<int, string>
     */
    public static function getToolsForEmployee(string $employeeCode): array
    {
        $code = strtoupper(trim($employeeCode));
        return self::EMPLOYEE_TOOL_MATRIX[$code] ?? [];
    }

    public static function isToolAllowedForEmployee(string $employeeCode, string $toolName): bool
    {
        return in_array($toolName, self::getToolsForEmployee($employeeCode), true);
    }

    /**
     * Resolve the isolated non-production workspace root (never inside public_html).
     */
    public static function resolveWorkspaceRoot(string $workspaceId = self::DEFAULT_WORKSPACE_ID): string
    {
        $safeId = preg_replace('/[^a-zA-Z0-9_-]/', '', trim($workspaceId)) ?: self::DEFAULT_WORKSPACE_ID;
        $envBase = trim((string)(getenv('HACOS_DEV_WORKSPACE_ROOT') ?: ($_ENV['HACOS_DEV_WORKSPACE_ROOT'] ?? '')));
        if ($envBase !== '') {
            $base = rtrim($envBase, '/\\');
        } else {
            $projectRoot = defined('HAMBAKTECH_ROOT') ? rtrim((string)HAMBAKTECH_ROOT, '/\\') : rtrim((string)getcwd(), '/\\');
            $base = $projectRoot . DIRECTORY_SEPARATOR . 'tmp' . DIRECTORY_SEPARATOR . 'hacos_dev_sandbox';
        }
        // Hard safety guard: never allow live public_html as writable AI workspace root.
        if (str_contains(str_replace('\\', '/', strtolower($base)), '/public_html')) {
            $base = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'hacos_dev_sandbox';
        }
        $root = $base . DIRECTORY_SEPARATOR . $safeId;
        if (!is_dir($root)) {
            @mkdir($root, 0750, true);
        }
        if (!is_dir($root . DIRECTORY_SEPARATOR . '.artifacts')) {
            @mkdir($root . DIRECTORY_SEPARATOR . '.artifacts', 0750, true);
        }
        if (!is_dir($root . DIRECTORY_SEPARATOR . '.baselines')) {
            @mkdir($root . DIRECTORY_SEPARATOR . '.baselines', 0750, true);
        }
        $real = realpath($root);
        return $real !== false ? $real : $root;
    }

    /**
     * Validate and resolve a relative path strictly inside the isolated workspace root.
     */
    public static function resolveSafePath(string $workspaceRoot, string $relPath, bool $forWrite = false): ?string
    {
        $clean = str_replace('\\', '/', trim($relPath));
        $clean = ltrim($clean, '/');
        if ($clean === '' || str_contains($clean, "\0") || preg_match('#(^|/)\.\.(/|$)#', $clean)) {
            return null;
        }
        foreach (self::BLOCKED_PATH_PATTERNS as $rx) {
            if (preg_match($rx, $clean)) {
                return null;
            }
        }
        $ext = strtolower(pathinfo($clean, PATHINFO_EXTENSION));
        if ($forWrite) {
            $allowedRoot = false;
            foreach (self::ALLOWED_WRITE_ROOTS as $prefix) {
                if (str_starts_with($clean, $prefix)) {
                    $allowedRoot = true;
                    break;
                }
            }
            if (!$allowedRoot || !in_array($ext, self::ALLOWED_EXTENSIONS, true)) {
                return null;
            }
        }
        $realRoot = realpath($workspaceRoot);
        if ($realRoot === false) {
            return null;
        }
        $candidate = $realRoot . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $clean);
        if (file_exists($candidate)) {
            if (is_link($candidate)) {
                return null;
            }
            $realCand = realpath($candidate);
            if ($realCand === false || !str_starts_with($realCand, $realRoot . DIRECTORY_SEPARATOR)) {
                return null;
            }
            return $realCand;
        }
        if (!$forWrite) {
            return null;
        }
        $parent = dirname($candidate);
        if (!is_dir($parent)) {
            @mkdir($parent, 0750, true);
        }
        $realParent = realpath($parent);
        if ($realParent === false || ($realParent !== $realRoot && !str_starts_with($realParent, $realRoot . DIRECTORY_SEPARATOR))) {
            return null;
        }
        return $realParent . DIRECTORY_SEPARATOR . basename($candidate);
    }

    /**
     * Dispatch a DEV workspace tool call with RBAC and path enforcement.
     *
     * @param array<string, mixed> $aiEmployee
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    public static function execute(array $aiEmployee, string $toolName, array $args): array
    {
        $empCode = strtoupper(trim((string)($aiEmployee['employee_code'] ?? '')));
        if (!self::isToolAllowedForEmployee($empCode, $toolName)) {
            return [
                'ok' => false,
                'tool' => $toolName,
                'error_code' => 'DEV_WS_ROLE_DENIED',
                'error' => "Employee '{$empCode}' is not permitted to invoke '{$toolName}'.",
            ];
        }
        $wsId = (string)($args['workspace_id'] ?? self::DEFAULT_WORKSPACE_ID);
        $root = self::resolveWorkspaceRoot($wsId);

        return match ($toolName) {
            'dev_ws_list_files'        => self::listFiles($root, $args),
            'dev_ws_read_file'         => self::readFile($root, $args),
            'dev_ws_write_file'        => self::writeFile($root, $empCode, $args),
            'dev_ws_patch_file'        => self::patchFile($root, $empCode, $args),
            'dev_ws_get_diff'          => self::getDiff($root, $args),
            'dev_ws_run_check'         => self::runAllowedCheck($root, $empCode, $args),
            'dev_ws_save_artifact'     => self::saveArtifact($root, $empCode, $args),
            'dev_ws_record_qa_verdict' => self::recordQaVerdict($root, $empCode, $args),
            default => ['ok' => false, 'error_code' => 'UNKNOWN_DEV_WS_TOOL', 'error' => "Unknown tool '{$toolName}'."],
        };
    }

    /**
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function listFiles(string $root, array $args): array
    {
        $subdir = trim(str_replace('\\', '/', (string)($args['subdir'] ?? '')), '/');
        $target = $subdir === '' ? $root : self::resolveSafePath($root, $subdir, false);
        if ($target === null || !is_dir($target)) {
            return ['ok' => false, 'error_code' => 'DIR_NOT_FOUND', 'error' => 'Directory not found inside isolated workspace.'];
        }
        $files = [];
        $it = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($target, \FilesystemIterator::SKIP_DOTS)
        );
        foreach ($it as $fi) {
            if (!$fi->isFile() || $fi->isLink()) {
                continue;
            }
            $rel = ltrim(str_replace('\\', '/', substr($fi->getPathname(), strlen($root))), '/');
            if (str_starts_with($rel, '.baselines/') || str_contains($rel, '/node_modules/')) {
                continue;
            }
            $files[] = ['path' => $rel, 'bytes' => $fi->getSize(), 'sha256' => hash_file('sha256', $fi->getPathname()) ?: ''];
            if (count($files) >= 200) {
                break;
            }
        }
        return ['ok' => true, 'workspace_root' => basename($root), 'count' => count($files), 'files' => $files];
    }

    /**
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function readFile(string $root, array $args): array
    {
        $rel = (string)($args['path'] ?? '');
        $full = self::resolveSafePath($root, $rel, false);
        if ($full === null || !is_file($full)) {
            return ['ok' => false, 'error_code' => 'FILE_NOT_FOUND_OR_BLOCKED', 'error' => 'File not found or blocked by workspace policy.'];
        }
        $raw = (string)@file_get_contents($full);
        $redacted = self::redactSecrets($raw);
        $lines = explode("\n", $redacted);
        $start = max(1, (int)($args['start_line'] ?? 1));
        $limit = max(1, min(300, (int)($args['max_lines'] ?? 220)));
        $slice = array_slice($lines, $start - 1, $limit);
        return [
            'ok' => true,
            'path' => ltrim(str_replace('\\', '/', $rel), '/'),
            'total_lines' => count($lines),
            'start_line' => $start,
            'sha256' => hash('sha256', $raw),
            'content' => implode("\n", $slice),
        ];
    }

    /**
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function writeFile(string $root, string $empCode, array $args): array
    {
        $rel = (string)($args['path'] ?? '');
        $content = (string)($args['content'] ?? '');
        if (!self::isRoleAllowedPath($empCode, $rel)) {
            return ['ok' => false, 'error_code' => 'PATH_SCOPE_DENIED', 'error' => "Employee '{$empCode}' cannot write to '{$rel}'."];
        }
        if (strlen($content) > self::MAX_FILE_BYTES) {
            return ['ok' => false, 'error_code' => 'FILE_TOO_LARGE', 'error' => 'Content exceeds 256 KB workspace limit.'];
        }
        $full = self::resolveSafePath($root, $rel, true);
        if ($full === null) {
            return ['ok' => false, 'error_code' => 'PATH_BLOCKED', 'error' => 'Write path rejected by workspace sandbox rules.'];
        }
        self::snapshotBaselineIfMissing($root, $rel, $full);
        $written = @file_put_contents($full, $content);
        if ($written === false) {
            return ['ok' => false, 'error_code' => 'WRITE_FAILED', 'error' => 'Could not write file in isolated workspace.'];
        }
        return [
            'ok' => true,
            'author_employee_code' => $empCode,
            'path' => ltrim(str_replace('\\', '/', $rel), '/'),
            'bytes_written' => $written,
            'sha256' => hash('sha256', $content),
            'isolation_scope' => 'non_production_sandbox',
        ];
    }

    /**
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function patchFile(string $root, string $empCode, array $args): array
    {
        $rel = (string)($args['path'] ?? '');
        $search = (string)($args['search'] ?? '');
        $replace = (string)($args['replace'] ?? '');
        if ($search === '') {
            return ['ok' => false, 'error_code' => 'EMPTY_SEARCH', 'error' => 'Non-empty search block required for patch.'];
        }
        if (!self::isRoleAllowedPath($empCode, $rel)) {
            return ['ok' => false, 'error_code' => 'PATH_SCOPE_DENIED', 'error' => "Employee '{$empCode}' cannot patch '{$rel}'."];
        }
        $full = self::resolveSafePath($root, $rel, true);
        if ($full === null || !is_file($full)) {
            return ['ok' => false, 'error_code' => 'FILE_NOT_FOUND_OR_BLOCKED', 'error' => 'Target patch file not found in workspace.'];
        }
        $before = (string)@file_get_contents($full);
        $count = substr_count($before, $search);
        if ($count !== 1) {
            return [
                'ok' => false,
                'error_code' => $count === 0 ? 'PATCH_NOT_FOUND' : 'PATCH_AMBIGUOUS',
                'error' => "Expected exactly 1 match for search block, found {$count}.",
            ];
        }
        self::snapshotBaselineIfMissing($root, $rel, $full);
        $after = str_replace($search, $replace, $before);
        @file_put_contents($full, $after);
        return [
            'ok' => true,
            'author_employee_code' => $empCode,
            'path' => ltrim(str_replace('\\', '/', $rel), '/'),
            'before_sha256' => hash('sha256', $before),
            'after_sha256' => hash('sha256', $after),
            'unified_diff' => mb_substr(self::buildSimpleDiff($rel, $before, $after), 0, self::MAX_DIFF_BYTES),
        ];
    }

    /**
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function getDiff(string $root, array $args): array
    {
        $rel = ltrim(str_replace('\\', '/', (string)($args['path'] ?? '')), '/');
        if ($rel === '') {
            return ['ok' => false, 'error_code' => 'PATH_REQUIRED', 'error' => 'path is required.'];
        }
        $full = self::resolveSafePath($root, $rel, false);
        if ($full === null || !is_file($full)) {
            return ['ok' => false, 'error_code' => 'FILE_NOT_FOUND', 'error' => 'File not found in workspace.'];
        }
        $basePath = self::baselinePath($root, $rel);
        $before = is_file($basePath) ? (string)@file_get_contents($basePath) : '';
        $after = (string)@file_get_contents($full);
        $diff = self::buildSimpleDiff($rel, $before, $after);
        return [
            'ok' => true,
            'path' => $rel,
            'has_changes' => ($before !== $after),
            'diff_sha256' => hash('sha256', $diff),
            'unified_diff' => mb_substr(self::redactSecrets($diff), 0, self::MAX_DIFF_BYTES),
        ];
    }

    /**
     * Execute an allow-listed validation command without shell interpolation.
     *
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function runAllowedCheck(string $root, string $empCode, array $args): array
    {
        $checkKey = strtolower(trim((string)($args['check'] ?? '')));
        if (!isset(self::ALLOWED_CHECKS[$checkKey])) {
            return [
                'ok' => false,
                'error_code' => 'CHECK_NOT_ALLOWED',
                'error' => 'Allowed checks: ' . implode(', ', array_keys(self::ALLOWED_CHECKS)),
            ];
        }
        if (!function_exists('proc_open')) {
            return [
                'ok' => false,
                'error_code' => 'CAPABILITY_UNAVAILABLE',
                'error' => 'Subprocess execution (proc_open) is disabled on this host runtime. Use the isolated non-production workspace runner.',
            ];
        }
        $cmd = self::ALLOWED_CHECKS[$checkKey];
        if ($checkKey === 'php_syntax') {
            $rel = (string)($args['path'] ?? '');
            $full = self::resolveSafePath($root, $rel, false);
            if ($full === null || strtolower(pathinfo($full, PATHINFO_EXTENSION)) !== 'php') {
                return ['ok' => false, 'error_code' => 'INVALID_PHP_TARGET', 'error' => 'Valid workspace PHP file path is required.'];
            }
            $cmd[] = $full;
        }

        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];
        $started = microtime(true);
        $proc = @proc_open($cmd, $descriptors, $pipes, $root, null, ['bypass_shell' => true]);
        if (!is_resource($proc)) {
            return [
                'ok' => false,
                'error_code' => 'CAPABILITY_UNAVAILABLE',
                'error' => 'Failed to start allow-listed command inside isolated workspace.',
                'command' => implode(' ', $cmd),
            ];
        }
        @fclose($pipes[0]);
        $stdout = (string)@stream_get_contents($pipes[1]);
        $stderr = (string)@stream_get_contents($pipes[2]);
        @fclose($pipes[1]);
        @fclose($pipes[2]);
        $exitCode = proc_close($proc);
        $durMs = (int)round((microtime(true) - $started) * 1000);

        return [
            'ok' => ($exitCode === 0),
            'check' => $checkKey,
            'executed_by' => $empCode,
            'command' => implode(' ', $cmd),
            'exit_code' => $exitCode,
            'duration_ms' => $durMs,
            'stdout' => mb_substr(self::redactSecrets($stdout), 0, 4000),
            'stderr' => mb_substr(self::redactSecrets($stderr), 0, 4000),
        ];
    }

    /**
     * Persist a verifiable development artifact manifest requiring concrete evidence.
     *
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function saveArtifact(string $root, string $empCode, array $args): array
    {
        $taskCode = trim((string)($args['task_code'] ?? ''));
        $filesModified = array_values(array_filter(array_map('strval', (array)($args['files_modified'] ?? []))));
        $tests = (array)($args['tests'] ?? []);
        if ($taskCode === '') {
            return ['ok' => false, 'error_code' => 'TASK_CODE_REQUIRED', 'error' => 'task_code is required.'];
        }
        $isCodeChange = !empty($filesModified);
        $artifactType = $isCodeChange && !empty($tests) ? 'verified_dev_change' : ($isCodeChange ? 'untested_dev_change' : 'audit_or_plan_only');
        $artCode = 'ART-' . gmdate('YmdHis') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $manifest = [
            'artifact_code' => $artCode,
            'artifact_type' => $artifactType,
            'task_code' => $taskCode,
            'parent_task_code' => $args['parent_task_code'] ?? null,
            'author_employee_code' => $empCode,
            'run_code' => $args['run_code'] ?? null,
            'files_inspected' => array_values(array_map('strval', (array)($args['files_inspected'] ?? []))),
            'files_modified' => $filesModified,
            'diff_sha256' => $args['diff_sha256'] ?? null,
            'commands_executed' => array_values(array_map('strval', (array)($args['commands_executed'] ?? []))),
            'tests' => $tests,
            'build_status' => $args['build_status'] ?? 'not_run',
            'defects_discovered' => array_values(array_map('strval', (array)($args['defects_discovered'] ?? []))),
            'limitations' => array_values(array_map('strval', (array)($args['limitations'] ?? []))),
            'qa_verdict' => 'pending_independent_qa',
            'deployment_executed' => false,
            'requires_ceo_approval_for_deploy' => true,
            'created_at_utc' => gmdate('c'),
        ];
        $path = $root . DIRECTORY_SEPARATOR . '.artifacts' . DIRECTORY_SEPARATOR . $artCode . '.json';
        @file_put_contents($path, json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
        return ['ok' => true, 'artifact_code' => $artCode, 'artifact_type' => $artifactType, 'manifest' => $manifest];
    }

    /**
     * Record an independent QA verdict — strictly blocks developer self-approval!
     *
     * @param array<string, mixed> $args
     * @return array<string, mixed>
     */
    private static function recordQaVerdict(string $root, string $qaEmpCode, array $args): array
    {
        $artCode = preg_replace('/[^A-Za-z0-9_-]/', '', (string)($args['artifact_code'] ?? ''));
        $verdict = strtolower(trim((string)($args['verdict'] ?? '')));
        if ($artCode === '' || !in_array($verdict, ['approved', 'changes_requested', 'blocked'], true)) {
            return ['ok' => false, 'error_code' => 'INVALID_QA_INPUT', 'error' => 'artifact_code and verdict (approved|changes_requested|blocked) required.'];
        }
        $artPath = $root . DIRECTORY_SEPARATOR . '.artifacts' . DIRECTORY_SEPARATOR . $artCode . '.json';
        if (!is_file($artPath)) {
            return ['ok' => false, 'error_code' => 'ARTIFACT_NOT_FOUND', 'error' => "Artifact '{$artCode}' not found."];
        }
        $manifest = json_decode((string)@file_get_contents($artPath), true);
        if (!is_array($manifest)) {
            return ['ok' => false, 'error_code' => 'ARTIFACT_CORRUPT', 'error' => 'Could not parse artifact manifest.'];
        }
        $author = strtoupper(trim((string)($manifest['author_employee_code'] ?? '')));
        if ($author !== '' && $author === $qaEmpCode) {
            return [
                'ok' => false,
                'error_code' => 'QA_SELF_APPROVAL_BLOCKED',
                'error' => "Independent QA violation: '{$qaEmpCode}' cannot review or approve its own artifact.",
            ];
        }
        $evidence = trim((string)($args['evidence_summary'] ?? ''));
        $qaTests = (array)($args['tests_executed'] ?? []);
        if ($verdict === 'approved' && ($evidence === '' || empty($qaTests))) {
            return [
                'ok' => false,
                'error_code' => 'QA_EVIDENCE_REQUIRED',
                'error' => 'QA approval requires non-empty evidence_summary and executed test results.',
            ];
        }
        $manifest['qa_verdict'] = $verdict;
        $manifest['qa_employee_code'] = $qaEmpCode;
        $manifest['qa_evidence_summary'] = self::redactSecrets($evidence);
        $manifest['qa_tests_executed'] = $qaTests;
        $manifest['qa_defects_found'] = array_values(array_map('strval', (array)($args['defects_found'] ?? [])));
        $manifest['qa_reviewed_at_utc'] = gmdate('c');
        @file_put_contents($artPath, json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
        return ['ok' => true, 'artifact_code' => $artCode, 'qa_verdict' => $verdict, 'qa_employee_code' => $qaEmpCode];
    }

    private static function isRoleAllowedPath(string $empCode, string $relPath): bool
    {
        $clean = ltrim(str_replace('\\', '/', $relPath), '/');
        return match ($empCode) {
            'AIDEV' => true,
            'AIE-DEV-BE', 'AIE-DEV-PHP' => str_starts_with($clean, 'backend/') || str_starts_with($clean, 'tests/') || str_starts_with($clean, 'docs/'),
            'AIE-DEV-DB' => str_starts_with($clean, 'migrations_draft/') || str_starts_with($clean, 'tests/') || str_starts_with($clean, 'docs/'),
            'AIE-DEV-FE', 'AIE-DEV-RCT' => str_starts_with($clean, 'src/') || str_starts_with($clean, 'tests/') || str_starts_with($clean, 'docs/'),
            'AIE-DEV-INT' => str_starts_with($clean, 'backend/') || str_starts_with($clean, 'mocks/') || str_starts_with($clean, 'tests/') || str_starts_with($clean, 'docs/'),
            default => false,
        };
    }

    private static function baselinePath(string $root, string $rel): string
    {
        $safeKey = hash('sha256', ltrim(str_replace('\\', '/', $rel), '/')) . '.orig';
        return $root . DIRECTORY_SEPARATOR . '.baselines' . DIRECTORY_SEPARATOR . $safeKey;
    }

    private static function snapshotBaselineIfMissing(string $root, string $rel, string $fullPath): void
    {
        $bp = self::baselinePath($root, $rel);
        if (!is_file($bp)) {
            $content = is_file($fullPath) ? (string)@file_get_contents($fullPath) : '';
            @file_put_contents($bp, $content);
        }
    }

    private static function buildSimpleDiff(string $rel, string $before, string $after): string
    {
        if ($before === $after) {
            return '';
        }
        $clean = ltrim(str_replace('\\', '/', $rel), '/');
        $bLines = $before === '' ? [] : explode("\n", $before);
        $aLines = $after === '' ? [] : explode("\n", $after);
        $out = ["--- a/{$clean}", "+++ b/{$clean}", sprintf('@@ -1,%d +1,%d @@', count($bLines), count($aLines))];
        $max = max(count($bLines), count($aLines));
        for ($i = 0; $i < $max; $i++) {
            $bl = $bLines[$i] ?? null;
            $al = $aLines[$i] ?? null;
            if ($bl === $al) {
                $out[] = ' ' . $bl;
            } else {
                if ($bl !== null) {
                    $out[] = '-' . $bl;
                }
                if ($al !== null) {
                    $out[] = '+' . $al;
                }
            }
        }
        return implode("\n", $out) . "\n";
    }

    private static function redactSecrets(string $text): string
    {
        $patterns = [
            // Authorization headers & tokens (Bearer / Basic / Token)
            '/(?i)\b(Authorization\s*:\s*)(?:Bearer|Basic|Token)\s+\S+/' => '$1[REDACTED]',
            '/(?i)\b(Bearer|Basic|Token)\s+[A-Za-z0-9._\-+\/=]{8,}/' => '$1 [REDACTED]',
            // Known API keys & provider tokens
            '/\b(?:sk-[A-Za-z0-9_-]{8,}|(?:sk|pk)_(?:live|test)_[A-Za-z0-9_-]{8,}|whsec_[A-Za-z0-9_-]{8,}|FLWSECK[-_A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{20,}|rw_[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[abprs]-[A-Za-z0-9-]{8,})\b/' => '[REDACTED]',
            // URL query secret parameters (?token=..., &api_key=..., &secret=..., &password=...)
            '/(?i)([?&](?:token|access_token|auth_token|api_?key|apikey|secret|password|passwd|sig|signature|key)=)[^&\s#]+/' => '$1[REDACTED]',
            // Credential key=value / key: value pairs (quoted or unquoted)
            '/(?i)(["\']?(?:password|passwd|pwd|db_?pass|smtp_?pass|secret|secret_?key|client_?secret|api_?key|apikey|token|auth_?token|access_?token|private_?key|webhook_?secret)["\']?\s*[:=>]+\s*)(?:"[^"]*"|\'[^\']*\'|[^\s,;)\]]+)/' => '$1[REDACTED]',
            // Labeled Nigerian NIN / BVN / phone (11 digits) and bank account numbers (10 digits)
            '/(?i)\b(NIN|BVN|phone)(?:\s*(?:number|no\.?|id|#))?\s*[:=#-]?\s*\d{11}\b/' => '$1: [REDACTED]',
            '/(?i)\b(account|acct)(?:\s*(?:number|no\.?|#))?\s*[:=#-]?\s*\d{10}\b/' => '$1: [REDACTED]',
        ];
        $out = $text;
        foreach ($patterns as $rx => $repl) {
            $replaced = preg_replace($rx, $repl, $out);
            if ($replaced !== null) {
                $out = $replaced;
            }
        }
        return $out;
    }
}
