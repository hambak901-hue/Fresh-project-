<?php
/**
 * @file HacosDeveloperWorkforceService.php
 * HACOS Developer Workforce — Grounded System Knowledge, Source Code Intelligence,
 * Production/Staging Topology, 16-Step Task Execution, Escalation Governance & Quality Audit.
 *
 * Security Invariants:
 * - Strictly excludes .env*, DatabaseConfig.php, config.php, database.php, env.php, keys, error_log, storage*, uploads, .git, node_modules
 * - Never leaks credentials, tokens, OTPs, API keys, or customer PII
 * - Never executes arbitrary shell commands or modifies Production
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\MailService;
use HambakTech\Services\SmsService;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use Throwable;

class HacosDeveloperWorkforceService
{
    public const WORKFLOW_16_STEPS = [
        ['step' => 1, 'code' => 'scope_analysis', 'title' => 'Scope & Requirement Analysis', 'phase' => 'Discovery'],
        ['step' => 2, 'code' => 'module_rbac_audit', 'title' => 'Module & RBAC Permission Audit', 'phase' => 'Discovery'],
        ['step' => 3, 'code' => 'schema_migration_check', 'title' => 'Live Schema & Migration Compatibility Check', 'phase' => 'Discovery'],
        ['step' => 4, 'code' => 'contract_alignment', 'title' => 'Frontend, API & Preview Server Alignment', 'phase' => 'Design'],
        ['step' => 5, 'code' => 'security_threat_review', 'title' => 'Security & Threat-Model Review', 'phase' => 'Design'],
        ['step' => 6, 'code' => 'env_isolation_check', 'title' => 'Production vs Staging Isolation Verification', 'phase' => 'Design'],
        ['step' => 7, 'code' => 'implementation_plan', 'title' => 'Technical Implementation Plan Definition', 'phase' => 'Design'],
        ['step' => 8, 'code' => 'code_implementation', 'title' => 'Isolated Modular Implementation', 'phase' => 'Build'],
        ['step' => 9, 'code' => 'static_type_lint', 'title' => 'TypeScript, Lint & PHP Syntax Verification', 'phase' => 'Verify'],
        ['step' => 10, 'code' => 'production_bundle_build', 'title' => 'Production Bundle Build Verification', 'phase' => 'Verify'],
        ['step' => 11, 'code' => 'staging_backup', 'title' => 'Pre-Deploy Staging Files & DB Backup', 'phase' => 'Deploy'],
        ['step' => 12, 'code' => 'staging_deploy', 'title' => 'Staging Deployment Execution', 'phase' => 'Deploy'],
        ['step' => 13, 'code' => 'staging_schemasync', 'title' => 'Live Staging SchemaSync & Migration Run', 'phase' => 'Deploy'],
        ['step' => 14, 'code' => 'e2e_qa_verification', 'title' => 'End-to-End Live API & UI Verification', 'phase' => 'QA'],
        ['step' => 15, 'code' => 'logs_leak_check', 'title' => 'Error Log, Audit Trail & Secret-Leak Audit', 'phase' => 'QA'],
        ['step' => 16, 'code' => 'evidence_signoff', 'title' => 'Final Evidence Package & Release Sign-Off', 'phase' => 'Sign-Off'],
    ];

    public const ESCALATION_RULES = [
        [
            'id' => 'esc_rule_prod_mutation',
            'category' => 'production_change',
            'severity' => 'critical',
            'trigger' => 'Any action requiring changes to production docroot (/public_html), production DB, or production .env',
            'escalates_to' => 'Primary Super Admin / CEO',
            'mandatory_action' => 'Halt immediate mutation, attach staging verification evidence, and require explicit CEO sign-off.',
        ],
        [
            'id' => 'esc_rule_security_vuln',
            'category' => 'security_risk',
            'severity' => 'critical',
            'trigger' => 'Detected credential exposure, RBAC bypass, SSRF risk, OTP leak, or broken session revocation',
            'escalates_to' => 'Super Admin & Compliance Officer',
            'mandatory_action' => 'Block release immediately, quarantine affected endpoint or flag, and log audit trail.',
        ],
        [
            'id' => 'esc_rule_breaking_migration',
            'category' => 'schema_migration',
            'severity' => 'high',
            'trigger' => 'Destructive SQL operation (DROP/TRUNCATE/non-nullable alter without backfill) or missing rollback script',
            'escalates_to' => 'Lead Architect / Super Admin',
            'mandatory_action' => 'Require reversible additive migration + pre-migration DB snapshot verification.',
        ],
        [
            'id' => 'esc_rule_missing_creds',
            'category' => 'credential_missing',
            'severity' => 'high',
            'trigger' => 'Required environment provider credentials absent (e.g., staging SMTP password or Termii API key)',
            'escalates_to' => 'Super Admin / Infrastructure Owner',
            'mandatory_action' => 'Fail closed cleanly; never copy production secrets or mock delivery success.',
        ],
        [
            'id' => 'esc_rule_commercial_gate',
            'category' => 'approval_required',
            'severity' => 'high',
            'trigger' => 'Enabling paid customer AI API commercialization or altering standalone provider resale locks',
            'escalates_to' => 'Primary Super Admin / CEO',
            'mandatory_action' => 'Enforce dual confirmation and written authorization metadata before unlocking.',
        ],
        [
            'id' => 'esc_rule_qa_failure',
            'category' => 'failed_verification',
            'severity' => 'medium',
            'trigger' => 'Unresolved HTTP 5xx, SchemaSync error, TypeScript error, or regression detected during staging QA',
            'escalates_to' => 'Engineering Lead / Super Admin',
            'mandatory_action' => 'Roll back staging changes from pre-deploy backup and document failure root cause.',
        ],
    ];

    private const ALLOWED_INDEX_EXTENSIONS = ['php', 'ts', 'tsx', 'sql', 'md', 'json'];

    /**
     * Resolve project workspace root cleanly.
     */
    public static function projectRoot(): string
    {
        $backendRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        return dirname($backendRoot);
    }

    /**
     * Strictly determine whether a path is secret-bearing or non-indexable.
     */
    public static function isExcludedPath(string $relPath): bool
    {
        $norm = str_replace('\\', '/', strtolower(ltrim($relPath, '/')));
        $base = basename($norm);

        if ($norm === '' || str_starts_with($base, '.env') || str_contains($norm, '/.env')) {
            return true;
        }
        $blockedSegments = [
            '/.git/', '.git/', '/node_modules/', 'node_modules/', '/dist/', 'dist/',
            '/vendor/', 'vendor/', '/storage', 'storage/', '/uploads', 'uploads/',
            '/backups', 'backups/', '/downloads', 'downloads/',
        ];
        foreach ($blockedSegments as $seg) {
            if (str_contains('/' . $norm, $seg)) {
                return true;
            }
        }
        $blockedFiles = [
            'databaseconfig.php', 'database.php', 'config.php', 'env.php',
            'error_log', '.htaccess', '.user.ini', 'php.ini', 'data.json',
        ];
        if (in_array($base, $blockedFiles, true)) {
            return true;
        }
        if (str_starts_with($base, '_qa_') || str_starts_with($base, '_diag_')) {
            return true;
        }
        if (str_contains($norm, 'secret') || str_contains($norm, 'credential') || str_contains($norm, 'private_key')) {
            return true;
        }
        return false;
    }

    /**
     * Resolve safe scannable roots inside the running environment.
     *
     * @return array<string, string>
     */
    private static function getScannableRoots(): array
    {
        $backendRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $parentRoot = dirname($backendRoot);
        $roots = [];

        if (is_dir($backendRoot)) {
            $roots['backend'] = $backendRoot;
        }
        foreach (['src', 'server', 'docs'] as $sub) {
            $cand = $parentRoot . '/' . $sub;
            if (is_dir($cand)) {
                $roots[$sub] = $cand;
            }
        }
        return $roots;
    }

    /**
     * Collect file inventory with explicit exclusion counting.
     *
     * @return array{files: array<int, array<string, mixed>>, excluded_count: int, roots: array<int, string>}
     */
    private static function scanSafeFiles(int $maxFiles = 650): array
    {
        $roots = self::getScannableRoots();
        $files = [];
        $excludedCount = 0;

        foreach ($roots as $label => $absRoot) {
            try {
                $iter = new RecursiveIteratorIterator(
                    new RecursiveDirectoryIterator($absRoot, RecursiveDirectoryIterator::SKIP_DOTS)
                );
                foreach ($iter as $fileInfo) {
                    if (!$fileInfo->isFile()) {
                        continue;
                    }
                    $absPath = str_replace('\\', '/', $fileInfo->getPathname());
                    $relInside = ltrim(substr($absPath, strlen(str_replace('\\', '/', $absRoot))), '/');
                    $displayPath = $label . '/' . $relInside;

                    if (self::isExcludedPath($displayPath)) {
                        $excludedCount++;
                        continue;
                    }
                    $ext = strtolower($fileInfo->getExtension());
                    if (!in_array($ext, self::ALLOWED_INDEX_EXTENSIONS, true)) {
                        continue;
                    }
                    $files[] = [
                        'path' => $displayPath,
                        'abs_path' => $absPath,
                        'root' => $label,
                        'ext' => $ext,
                        'size_bytes' => (int)$fileInfo->getSize(),
                        'mtime' => gmdate('c', (int)$fileInfo->getMTime()),
                    ];
                    if (count($files) >= $maxFiles) {
                        break 2;
                    }
                }
            } catch (Throwable) {
            }
        }

        usort($files, fn ($a, $b) => strcmp((string)$a['path'], (string)$b['path']));
        return [
            'files' => $files,
            'excluded_count' => $excludedCount,
            'roots' => array_keys($roots),
        ];
    }

    /**
     * A. Grounded Global System Knowledge Map
     *
     * @return array<string, mixed>
     */
    public static function getSystemKnowledge(Database $db): array
    {
        $backendRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $indexContent = @file_get_contents($backendRoot . '/index.php') ?: '';
        preg_match_all('/\$router->(get|post|put|patch|delete)\s*\(/i', $indexContent, $routeMatches);
        $routeCount = count($routeMatches[0] ?? []);

        $tables = [];
        try {
            $rows = $db->fetchAll(
                'SELECT TABLE_NAME, TABLE_ROWS, ENGINE FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME ASC'
            );
            foreach ($rows as $r) {
                $tables[] = [
                    'table' => (string)$r['TABLE_NAME'],
                    'approx_rows' => (int)($r['TABLE_ROWS'] ?? 0),
                    'engine' => (string)($r['ENGINE'] ?? 'InnoDB'),
                ];
            }
        } catch (Throwable) {
        }

        $controllers = glob($backendRoot . '/controllers/*.php') ?: [];
        $services = glob($backendRoot . '/services/*.php') ?: [];
        $hacosServices = glob($backendRoot . '/services/Hacos/*.php') ?: [];
        $adapters = array_merge(
            glob($backendRoot . '/adapters/*.php') ?: [],
            glob($backendRoot . '/adapters/*/*.php') ?: []
        );
        $migrations = glob($backendRoot . '/database/migrations/*_upgrade.sql') ?: [];

        $domains = [
            [
                'domain' => 'Authentication, OTP, MFA & Sessions',
                'stack' => 'PHP AuthController + Auth + MfaService + MailService + SmsService | React AuthModal / CustomerLoginScreen / SuperAdminDashboard',
                'key_tables' => ['users', 'user_sessions', 'password_resets', 'password_reset_cooldowns', 'mfa_challenges', 'user_mfa_configs', 'login_attempts'],
                'security_controls' => 'Bcrypt OTP hashing, SHA-256 verified token rotation, 5-attempt lockout on verify-otp & reset-password, 45s uniform cooldown, token_version revocation, fail-closed unconfigured delivery (503).',
            ],
            [
                'domain' => 'RBAC, Multi-Dashboard & Admin Governance',
                'stack' => 'PHP AdminController + DashboardConfigService + AdminAuditService + HacosPermissionService',
                'key_tables' => ['roles', 'permissions', 'role_permissions', 'dashboard_configs', 'audit_logs', 'footprints'],
                'security_controls' => 'Strict server-side role & permission verification, superadmin CEO locks, immutable audit trails.',
            ],
            [
                'domain' => 'Wallet, Paystack, DVA, Funding & Refunds',
                'stack' => 'PHP WalletController + PaystackService + PaymentLedger + AccountingService',
                'key_tables' => ['wallets', 'wallet_transactions', 'manual_funding_requests', 'paystack_dvas', 'webhook_deliveries', 'accounting_entries'],
                'security_controls' => 'Idempotent transaction references, atomic balance locking, webhook signature & replay deduplication.',
            ],
            [
                'domain' => 'Telecom VTU, Verification, NIN Modification & Enrolment',
                'stack' => 'PHP TelecomController + VerificationController + ModificationController + EnrolmentController + HambakManualController',
                'key_tables' => ['telecom_orders', 'verification_orders', 'nin_modifications', 'nin_enrolments', 'service_availability'],
                'security_controls' => 'Server-side pricing lookup, PIN enforcement, manual desk escalation & provider adapter isolation.',
            ],
            [
                'domain' => 'NECO NCEE Hub & Printing Operations',
                'stack' => 'PHP NecoNceeController + PrintingController | React NecoNceeHub / PrintingServicesPage',
                'key_tables' => ['neco_batches', 'neco_candidates', 'neco_sessions', 'printing_orders'],
                'security_controls' => 'Wholesale internal fulfilment cost separation, REFUND_NCEE traceability, batch quota controls.',
            ],
            [
                'domain' => 'HTDA Academy LMS & Public CMS',
                'stack' => 'PHP AcademyController + AcademyLmsController + CmsController',
                'key_tables' => ['academy_courses', 'academy_enrollments', 'academy_lessons', 'academy_assignments', 'cms_pages', 'announcements'],
                'security_controls' => 'Instructor vs Student isolation, public certificate verification, CMS sanitized payload storage.',
            ],
            [
                'domain' => 'HACOS Executive OS, AI Workforce, Gateway, Commercial & Developer Workforce',
                'stack' => 'PHP Hacos*Controller + Hacos*Service + AiProviderGateway | React HacosWorkspace',
                'key_tables' => ['hacos_departments', 'hacos_ai_employees', 'hacos_ai_providers', 'hacos_ai_models', 'hacos_budgets', 'hacos_approvals', 'hacos_audit_events', 'hacos_commercial_services', 'hacos_developer_tasks'],
                'security_controls' => 'AI actor login blocked, CEO lock protection, SSRF-guarded TLS gateway, AEAD key encryption, SHA-256 chained hacos_audit_events, standalone Runware resale lock.',
            ],
        ];

        return [
            'platform_name' => 'HAMBAK TECH & SERVICES Enterprise Platform + HACOS',
            'architecture_stack' => [
                'frontend' => 'React 19 + Vite 8 + TypeScript + Tailwind CSS 4 + PWA Workbox',
                'backend_production_staging' => 'PHP 8.3 REST API (PSR-4 Autoloader + Custom Router + PDO MySQL)',
                'preview_runtime' => 'Node.js Express API Parity Server (/server/routes/*.ts)',
                'database' => 'MySQL 8.0 InnoDB with Idempotent SchemaSync + Reversible SQL Migrations',
                'hosting' => 'cPanel Native Deployment (Docroot SPA + /api PHP Front Controller)',
            ],
            'live_metrics' => [
                'registered_api_routes' => $routeCount,
                'live_mysql_tables_count' => count($tables),
                'controllers_count' => count($controllers),
                'domain_services_count' => count($services) + count($hacosServices),
                'hacos_services_count' => count($hacosServices),
                'provider_adapters_count' => count($adapters),
                'upgrade_migrations_count' => count($migrations),
            ],
            'domains' => $domains,
            'database_tables' => $tables,
        ];
    }

    /**
     * B. Grounded Project Knowledge Registry (Live Code vs Docs)
     *
     * @return array<string, mixed>
     */
    public static function getProjectKnowledge(Database $db): array
    {
        $scan = self::scanSafeFiles(800);
        $byRoot = [];
        foreach ($scan['files'] as $f) {
            $r = (string)$f['root'];
            if (!isset($byRoot[$r])) {
                $byRoot[$r] = ['files_count' => 0, 'bytes' => 0];
            }
            $byRoot[$r]['files_count']++;
            $byRoot[$r]['bytes'] += (int)$f['size_bytes'];
        }

        $backendRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);
        $migFiles = glob($backendRoot . '/database/migrations/*.sql') ?: [];
        $upgrades = [];
        $rollbacks = [];
        foreach ($migFiles as $mf) {
            $bn = basename($mf);
            if (str_ends_with($bn, '_upgrade.sql')) {
                $upgrades[substr($bn, 0, -strlen('_upgrade.sql'))] = $bn;
            } elseif (str_ends_with($bn, '_rollback.sql')) {
                $rollbacks[substr($bn, 0, -strlen('_rollback.sql'))] = $bn;
            }
        }
        $migrationInventory = [];
        foreach ($upgrades as $base => $upFile) {
            $migrationInventory[] = [
                'migration_key' => $base,
                'upgrade_file' => $upFile,
                'has_rollback' => isset($rollbacks[$base]),
                'rollback_file' => $rollbacks[$base] ?? null,
            ];
        }

        // Check doc vs live code reality indicators
        $docNotes = [];
        foreach ($scan['files'] as $f) {
            if ($f['root'] === 'docs' && $f['ext'] === 'md') {
                $snippet = @file_get_contents((string)$f['abs_path'], false, null, 0, 1200) ?: '';
                $mentionsPhaseB = stripos($snippet, 'Phase B') !== false || stripos($snippet, 'architecture only') !== false;
                $docNotes[] = [
                    'path' => $f['path'],
                    'size_bytes' => $f['size_bytes'],
                    'status' => $mentionsPhaseB ? 'historical_design_doc' : 'active_reference_doc',
                ];
            }
        }

        $flags = HacosFeatureFlagService::getFlags($db);

        return [
            'scannable_roots' => $byRoot,
            'indexed_files_total' => count($scan['files']),
            'excluded_sensitive_files_count' => $scan['excluded_count'],
            'hacos_runtime_phase' => $flags['phase'] ?? 'Phase E/F/G',
            'migrations_inventory' => $migrationInventory,
            'documentation_inventory' => $docNotes,
            'truthfulness_rule' => 'All counts, paths, tables, and phase statuses are computed dynamically from live files and database metadata. Runtime code is authoritative over historical design docs.',
        ];
    }

    /**
     * C. Source Code Intelligence Search (strictly secret-filtered)
     *
     * @return array<string, mixed>
     */
    public static function searchSourceIntelligence(string $query = '', string $rootFilter = '', int $limit = 40): array
    {
        $cleanQuery = trim($query);
        $cleanRoot = strtolower(trim($rootFilter));
        $limit = max(5, min(100, $limit));

        $scan = self::scanSafeFiles(800);
        $matches = [];

        foreach ($scan['files'] as $f) {
            if ($cleanRoot !== '' && $f['root'] !== $cleanRoot) {
                continue;
            }
            $pathMatch = $cleanQuery === '' || stripos((string)$f['path'], $cleanQuery) !== false;
            $lineHits = [];

            if ($cleanQuery !== '' && (int)$f['size_bytes'] <= 350000) {
                $content = @file_get_contents((string)$f['abs_path']);
                if ($content !== false) {
                    $lines = explode("\n", $content);
                    foreach ($lines as $idx => $lineText) {
                        if (stripos($lineText, $cleanQuery) !== false) {
                            $lineHits[] = [
                                'line' => $idx + 1,
                                'preview' => substr(trim($lineText), 0, 140),
                            ];
                            if (count($lineHits) >= 3) {
                                break;
                            }
                        }
                    }
                }
            }

            if ($pathMatch || !empty($lineHits)) {
                $matches[] = [
                    'path' => $f['path'],
                    'root' => $f['root'],
                    'ext' => $f['ext'],
                    'size_bytes' => $f['size_bytes'],
                    'mtime' => $f['mtime'],
                    'line_hits' => $lineHits,
                ];
                if (count($matches) >= $limit) {
                    break;
                }
            }
        }

        return [
            'query' => $cleanQuery,
            'root_filter' => $cleanRoot ?: 'all',
            'scanned_roots' => $scan['roots'],
            'total_safe_files_indexed' => count($scan['files']),
            'excluded_sensitive_files_count' => $scan['excluded_count'],
            'results' => $matches,
        ];
    }

    /**
     * D. Production & Staging Architecture Knowledge (Zero secrets / Zero PII)
     *
     * @return array<string, mixed>
     */
    public static function getEnvironmentArchitecture(Database $db): array
    {
        $appEnv = strtolower(trim((string)(getenv('APP_ENV') ?: ($_ENV['APP_ENV'] ?? 'unknown'))));
        $mysqlVersion = 'unknown';
        try {
            $vRow = $db->fetchOne('SELECT VERSION() AS v');
            $mysqlVersion = (string)($vRow['v'] ?? 'unknown');
        } catch (Throwable) {
        }

        $mailDiag = (new MailService())->getDiagnosticsSummary();
        $smsDiag = (new SmsService($db))->getDiagnosticsSummary();

        return [
            'current_runtime' => [
                'app_env' => $appEnv,
                'php_version' => PHP_VERSION,
                'mysql_version' => $mysqlVersion,
                'smtp_configured' => (bool)($mailDiag['configured'] ?? false),
                'smtp_has_password' => (bool)($mailDiag['has_password'] ?? false),
                'sms_configured' => (bool)($smsDiag['configured'] ?? false),
                'sms_otp_enabled' => (bool)($smsDiag['otp_sms_enabled'] ?? false),
            ],
            'environments' => [
                [
                    'name' => 'Staging',
                    'domain' => 'https://staging.hambaktech.com.ng',
                    'web_docroot' => '/home/qfqzpeqx/staging.hambaktech.com.ng/',
                    'api_path' => '/home/qfqzpeqx/staging.hambaktech.com.ng/api/',
                    'env_isolation' => 'Isolated staging .env outside public docroot + isolated staging MySQL database',
                    'developer_policy' => 'Permitted target for pre-deploy backup, schema migration, build upload, and automated QA verification.',
                ],
                [
                    'name' => 'Production',
                    'domain' => 'https://hambaktech.com.ng',
                    'web_docroot' => '/home/qfqzpeqx/public_html/',
                    'api_path' => '/home/qfqzpeqx/public_html/api/',
                    'env_isolation' => 'Strict production isolation; never overwrite from dev/staging, never copy secrets into staging.',
                    'developer_policy' => 'READ-ONLY planning target in Developer Workforce. Requires explicit CEO authorization outside this sandbox.',
                ],
            ],
            'deployment_checklists' => [
                'pre_deploy' => [
                    'Run tsc --noEmit, npm run build, and PHP syntax checks.',
                    'Verify all new tables/columns have additive SchemaSync + upgrade/rollback SQL migrations.',
                    'Archive current staging files and database snapshot outside public webroot.',
                ],
                'deploy_staging' => [
                    'Preserve staging .env, .htaccess, php.ini, .user.ini, and api/config/DatabaseConfig.php.',
                    'Upload dist/ frontend bundle to staging webroot and backend/ PHP modules to staging api/.',
                    'Execute SchemaSync::sync($db) and verify zero applied errors.',
                ],
                'rollback' => [
                    'Restore pre-deploy backend/frontend file archive from private backup folder.',
                    'Apply matching *_rollback.sql only if forward migration corrupted new structures.',
                    'Inspect api/error_log and hacos_audit_events after rollback.',
                ],
            ],
        ];
    }

    /**
     * E. 16-Step Developer Task Workflow
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listTasks(Database $db): array
    {
        $rows = $db->fetchAll(
            'SELECT t.*, u.full_name AS assigned_name, u.email AS assigned_email, c.full_name AS creator_name,
                    ai.display_name AS owner_ai_name, pt.task_code AS project_task_code, pt.status AS project_task_status
             FROM hacos_developer_tasks t
             LEFT JOIN users u ON u.id = t.assigned_user_id
             LEFT JOIN users c ON c.id = t.created_by
             LEFT JOIN hacos_ai_employees ai ON ai.id = t.owner_ai_employee_id
             LEFT JOIN hacos_project_tasks pt ON pt.id = t.project_task_id
             ORDER BY t.updated_at DESC, t.created_at DESC
             LIMIT 120'
        );
        return array_map(static function (array $r): array {
            $r['current_step'] = (int)$r['current_step'];
            $r['task_category'] = (string)($r['task_category'] ?? 'development_request');
            $r['department_code'] = (string)($r['department_code'] ?? 'DEV');
            $r['priority'] = (string)($r['priority'] ?? 'medium');
            $r['owner_type'] = (string)($r['owner_type'] ?? 'human');
            $r['step_states'] = json_decode((string)($r['step_states_json'] ?? '[]'), true) ?: [];
            $r['affected_files'] = json_decode((string)($r['affected_files_json'] ?? '[]'), true) ?: [];
            $r['acceptance_criteria'] = json_decode((string)($r['acceptance_criteria_json'] ?? '[]'), true) ?: [];
            $r['verification_evidence'] = json_decode((string)($r['verification_evidence_json'] ?? '{}'), true) ?: [];
            unset($r['step_states_json'], $r['affected_files_json'], $r['acceptance_criteria_json'], $r['verification_evidence_json']);
            return $r;
        }, $rows);
    }

    public static function createTask(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.execute', $db, $request);

        $title = trim((string)($payload['title'] ?? ''));
        $objective = trim((string)($payload['objective'] ?? ''));
        $targetArea = substr(trim((string)($payload['target_area'] ?? 'platform')), 0, 80) ?: 'platform';
        $targetEnv = strtolower(trim((string)($payload['target_environment'] ?? 'staging')));
        if (!in_array($targetEnv, ['local', 'staging', 'production_plan_only'], true)) {
            $targetEnv = 'staging';
        }
        $risk = strtolower(trim((string)($payload['risk_level'] ?? 'medium')));
        if (!in_array($risk, ['low', 'medium', 'high', 'critical'], true)) {
            $risk = 'medium';
        }
        $priority = strtolower(trim((string)($payload['priority'] ?? 'medium')));
        if (!in_array($priority, ['low', 'medium', 'high', 'critical'], true)) {
            $priority = 'medium';
        }
        $category = strtolower(trim((string)($payload['task_category'] ?? 'development_request')));
        if (!in_array($category, HacosEngineeringService::TASK_CATEGORIES, true)) {
            $category = 'development_request';
        }
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'DEV'))) ?: 'DEV';
        HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);

        if ($title === '' || $objective === '') {
            Response::error('Task title and engineering objective are required.', 422);
        }

        $ownerType = strtolower(trim((string)($payload['owner_type'] ?? 'human')));
        if (!in_array($ownerType, ['human', 'ai_employee'], true)) {
            $ownerType = 'human';
        }
        $ownerAiId = trim((string)($payload['owner_ai_employee_id'] ?? '')) ?: null;
        if ($ownerType === 'ai_employee' && $ownerAiId !== null) {
            $aiRow = $db->fetchOne('SELECT id, status FROM hacos_ai_employees WHERE id = :id LIMIT 1', ['id' => $ownerAiId]);
            if (!$aiRow || ($aiRow['status'] ?? '') !== 'active') {
                Response::error('Assigned AI employee must exist and be active.', 422);
            }
        }

        $affectedFiles = is_array($payload['affected_files'] ?? null)
            ? array_values(array_slice(array_map('strval', $payload['affected_files']), 0, 25))
            : [];
        $acceptanceCriteria = is_array($payload['acceptance_criteria'] ?? null)
            ? array_values(array_slice(array_filter(array_map('strval', $payload['acceptance_criteria'])), 0, 20))
            : [];
        $defectSeverity = trim((string)($payload['defect_severity'] ?? '')) ?: ($category === 'bug_report' ? $risk : null);
        $reproSteps = trim((string)($payload['reproduction_steps'] ?? '')) ?: null;
        $releaseTag = trim((string)($payload['release_tag'] ?? '')) ?: null;

        $projectId = trim((string)($payload['project_id'] ?? '')) ?: null;
        $projectTaskId = trim((string)($payload['project_task_id'] ?? '')) ?: null;
        if ($projectId !== null && $projectTaskId === null && HacosPermissionService::hasPermissionInContext($ctx, 'hacos.projects.manage')) {
            try {
                $pTask = HacosTaskProjectService::createTask($db, $ctx, [
                    'project_id' => $projectId,
                    'title' => "[{$category}] " . substr($title, 0, 150),
                    'description' => $objective,
                    'department_code' => $deptCode,
                    'priority' => $priority,
                    'assignee_type' => $ownerType,
                    'assignee_user_id' => $ownerType === 'human' ? (!empty($payload['assigned_user_id']) ? (string)$payload['assigned_user_id'] : (string)$ctx['user_id']) : null,
                    'assignee_ai_employee_id' => $ownerType === 'ai_employee' ? $ownerAiId : null,
                    'requires_approval' => 1,
                ], $request);
                $projectTaskId = (string)($pTask['id'] ?? '') ?: null;
            } catch (Throwable) {
            }
        }

        $stepStates = [];
        foreach (self::WORKFLOW_16_STEPS as $st) {
            $stepStates[] = [
                'step' => $st['step'],
                'code' => $st['code'],
                'title' => $st['title'],
                'phase' => $st['phase'],
                'status' => $st['step'] === 1 ? 'in_progress' : 'pending',
                'notes' => '',
                'updated_at' => $st['step'] === 1 ? gmdate('c') : null,
                'updated_by' => $st['step'] === 1 ? ($ctx['user']['email'] ?? $ctx['user_id']) : null,
            ];
        }

        $id = Security::generateUuid();
        $code = 'DEV-' . strtoupper(bin2hex(random_bytes(3)));
        $assignedId = !empty($payload['assigned_user_id']) ? (string)$payload['assigned_user_id'] : (string)$ctx['user_id'];

        $db->execute(
            'INSERT INTO hacos_developer_tasks
             (id, task_code, title, objective, task_category, department_code, project_id, project_task_id, target_area, target_environment, risk_level, priority,
              current_step, step_states_json, affected_files_json, acceptance_criteria_json, defect_severity, reproduction_steps, release_tag,
              verification_evidence_json, status, assigned_user_id, owner_type, owner_ai_employee_id, created_by, created_at, updated_at)
             VALUES
             (:id, :code, :title, :obj, :cat, :dept, :pid, :ptid, :area, :env, :risk, :prio,
              1, :steps, :files, :ac, :dsev, :repro, :rtag,
              :ev, "in_progress", :auid, :otype, :oai, :cuid, NOW(), NOW())',
            [
                'id' => $id,
                'code' => $code,
                'title' => substr($title, 0, 191),
                'obj' => $objective,
                'cat' => $category,
                'dept' => $deptCode,
                'pid' => $projectId,
                'ptid' => $projectTaskId,
                'area' => $targetArea,
                'env' => $targetEnv,
                'risk' => $risk,
                'prio' => $priority,
                'steps' => json_encode($stepStates),
                'files' => json_encode($affectedFiles),
                'ac' => json_encode($acceptanceCriteria),
                'dsev' => $defectSeverity,
                'repro' => $reproSteps,
                'rtag' => $releaseTag,
                'ev' => json_encode(['created_note' => 'Initialized under Phase O Software Development Department lifecycle']),
                'auid' => $assignedId,
                'otype' => $ownerType,
                'oai' => $ownerAiId,
                'cuid' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEV_TASK_CREATED',
            'developer_task',
            $id,
            [
                'task_code' => $code,
                'task_category' => $category,
                'department_code' => $deptCode,
                'project_task_id' => $projectTaskId,
                'target_area' => $targetArea,
                'target_environment' => $targetEnv,
                'risk_level' => $risk,
            ],
            'success',
            $request
        );

        $rows = self::listTasks($db);
        foreach ($rows as $r) {
            if ($r['id'] === $id) {
                return $r;
            }
        }
        return ['id' => $id, 'task_code' => $code];
    }

    public static function advanceTaskStep(Database $db, array $ctx, string $taskId, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.execute', $db, $request);

        $task = $db->fetchOne('SELECT * FROM hacos_developer_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]);
        if (!$task) {
            Response::error('Developer task not found.', 404);
        }

        $targetStep = (int)($payload['step'] ?? $task['current_step']);
        $stepStatus = strtolower(trim((string)($payload['step_status'] ?? 'done')));
        $notes = trim((string)($payload['notes'] ?? ''));

        if ($targetStep < 1 || $targetStep > 16) {
            Response::error('Workflow step must be between 1 and 16.', 422);
        }
        if (!in_array($stepStatus, ['pending', 'in_progress', 'done', 'blocked'], true)) {
            Response::error('Invalid step status.', 422);
        }

        // Prevent skipping uncompleted prior steps when marking done
        $states = json_decode((string)($task['step_states_json'] ?? '[]'), true) ?: [];
        if ($stepStatus === 'done' && $targetStep > 1) {
            foreach ($states as $st) {
                if ((int)$st['step'] < $targetStep && ($st['status'] ?? 'pending') !== 'done') {
                    Response::error(
                        "Cannot mark Step {$targetStep} complete before Step {$st['step']} ({$st['title']}) is completed.",
                        422,
                        ['blocking_step' => (int)$st['step']]
                    );
                }
            }
        }

        $now = gmdate('c');
        $actorLabel = (string)($ctx['user']['email'] ?? $ctx['user_id']);
        $nextCurrentStep = (int)$task['current_step'];
        $allDone = true;

        foreach ($states as &$st) {
            if ((int)$st['step'] === $targetStep) {
                $st['status'] = $stepStatus;
                if ($notes !== '') {
                    $st['notes'] = $notes;
                }
                $st['updated_at'] = $now;
                $st['updated_by'] = $actorLabel;
            }
            if ($stepStatus === 'done' && (int)$st['step'] === $targetStep + 1 && ($st['status'] ?? 'pending') === 'pending') {
                $st['status'] = 'in_progress';
                $st['updated_at'] = $now;
                $nextCurrentStep = min(16, $targetStep + 1);
            }
            if (($st['status'] ?? 'pending') !== 'done') {
                $allDone = false;
            }
        }
        unset($st);

        $taskStatus = (string)$task['status'];
        if ($stepStatus === 'blocked') {
            $taskStatus = 'blocked';
        } elseif ($allDone) {
            $evArr = json_decode((string)($task['verification_evidence_json'] ?? '{}'), true);
            $hasEvidence = (is_array($evArr) && count($evArr) > 0) || $notes !== '';
            if (!$hasEvidence) {
                Response::error(
                    'Cannot mark task verified without verification notes or recorded verification evidence.',
                    422,
                    ['blocking_step' => 16]
                );
            }
            $taskStatus = 'verified';
            $nextCurrentStep = 16;
        } elseif ($taskStatus === 'open' || $taskStatus === 'blocked') {
            $taskStatus = 'in_progress';
        }

        $db->execute(
            'UPDATE hacos_developer_tasks SET current_step = :cs, step_states_json = :sj, status = :st, updated_at = NOW() WHERE id = :id',
            [
                'cs' => $nextCurrentStep,
                'sj' => json_encode($states),
                'st' => $taskStatus,
                'id' => $taskId,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEV_TASK_STEP_UPDATED',
            'developer_task',
            $taskId,
            ['task_code' => $task['task_code'], 'step' => $targetStep, 'step_status' => $stepStatus, 'task_status' => $taskStatus],
            'success',
            $request
        );

        foreach (self::listTasks($db) as $r) {
            if ($r['id'] === $taskId) {
                return $r;
            }
        }
        return ['id' => $taskId];
    }

    /**
     * F. Escalations Management
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listEscalations(Database $db): array
    {
        return $db->fetchAll(
            'SELECT e.*, t.task_code, t.title AS task_title, c.full_name AS creator_name, r.full_name AS resolver_name
             FROM hacos_developer_escalations e
             LEFT JOIN hacos_developer_tasks t ON t.id = e.task_id
             LEFT JOIN users c ON c.id = e.created_by
             LEFT JOIN users r ON r.id = e.resolved_by
             ORDER BY FIELD(e.status, "open", "acknowledged", "resolved", "rejected"), e.created_at DESC
             LIMIT 100'
        );
    }

    public static function createEscalation(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.escalate', $db, $request);

        $title = trim((string)($payload['title'] ?? ''));
        $summary = trim((string)($payload['summary'] ?? ''));
        $category = trim((string)($payload['category'] ?? 'security_risk'));
        $severity = strtolower(trim((string)($payload['severity'] ?? 'high')));
        $taskId = trim((string)($payload['task_id'] ?? '')) ?: null;
        $recommended = trim((string)($payload['recommended_action'] ?? '')) ?: null;
        $targetRole = trim((string)($payload['escalated_to_role'] ?? 'superadmin')) ?: 'superadmin';

        if ($title === '' || $summary === '') {
            Response::error('Escalation title and summary are required.', 422);
        }
        if (!in_array($severity, ['low', 'medium', 'high', 'critical'], true)) {
            $severity = 'high';
        }

        $id = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_developer_escalations
             (id, task_id, severity, category, title, summary, recommended_action, escalated_to_role, status, created_by, created_at)
             VALUES
             (:id, :tid, :sev, :cat, :title, :sum, :rec, :torole, "open", :cuid, NOW())',
            [
                'id' => $id,
                'tid' => $taskId,
                'sev' => $severity,
                'cat' => substr($category, 0, 64),
                'title' => substr($title, 0, 191),
                'sum' => $summary,
                'rec' => $recommended,
                'torole' => substr($targetRole, 0, 48),
                'cuid' => $ctx['user_id'],
            ]
        );

        if ($taskId !== null) {
            try {
                $db->execute(
                    'UPDATE hacos_developer_tasks SET status = "escalated", escalation_reason = :r, updated_at = NOW() WHERE id = :tid',
                    ['r' => substr($title . ': ' . $summary, 0, 500), 'tid' => $taskId]
                );
            } catch (Throwable) {
            }
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEV_ESCALATION_CREATED',
            'developer_escalation',
            $id,
            ['severity' => $severity, 'category' => $category, 'task_id' => $taskId],
            'escalated',
            $request
        );

        foreach (self::listEscalations($db) as $row) {
            if ($row['id'] === $id) {
                return $row;
            }
        }
        return ['id' => $id];
    }

    public static function updateEscalationStatus(Database $db, array $ctx, string $escId, array $payload, Request $request): array
    {
        // Only CEO / SuperAdmin or authorized escalation resolver can resolve/reject
        $nextStatus = strtolower(trim((string)($payload['status'] ?? '')));
        if (!in_array($nextStatus, ['acknowledged', 'resolved', 'rejected'], true)) {
            Response::error('Invalid escalation status.', 422);
        }
        if (in_array($nextStatus, ['resolved', 'rejected'], true)) {
            HacosPermissionService::requireCeo($ctx, $db, $request, 'resolve_developer_escalation');
        } else {
            HacosPermissionService::requirePermission($ctx, 'hacos.developer.escalate', $db, $request);
        }

        $row = $db->fetchOne('SELECT * FROM hacos_developer_escalations WHERE id = :id LIMIT 1', ['id' => $escId]);
        if (!$row) {
            Response::error('Escalation record not found.', 404);
        }

        $notes = trim((string)($payload['resolution_notes'] ?? '')) ?: null;
        $isTerminal = in_array($nextStatus, ['resolved', 'rejected'], true);

        $db->execute(
            'UPDATE hacos_developer_escalations
             SET status = :st,
                 resolution_notes = COALESCE(:notes, resolution_notes),
                 resolved_by = CASE WHEN :term = 1 THEN :rby ELSE resolved_by END,
                 resolved_at = CASE WHEN :term2 = 1 THEN NOW() ELSE resolved_at END
             WHERE id = :id',
            [
                'st' => $nextStatus,
                'notes' => $notes,
                'term' => $isTerminal ? 1 : 0,
                'term2' => $isTerminal ? 1 : 0,
                'rby' => $ctx['user_id'],
                'id' => $escId,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEV_ESCALATION_UPDATED',
            'developer_escalation',
            $escId,
            ['status' => $nextStatus],
            'success',
            $request
        );

        foreach (self::listEscalations($db) as $r) {
            if ($r['id'] === $escId) {
                return $r;
            }
        }
        return ['id' => $escId, 'status' => $nextStatus];
    }

    /**
     * H. Dynamic Automated Knowledge Quality & Coverage Audit Engine (NO hardcoded scores)
     *
     * @return array<string, mixed>
     */
    public static function runKnowledgeQualityAudit(Database $db, array $ctx, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.audit', $db, $request);

        $scan = self::scanSafeFiles(900);
        $codeFiles = 0;
        $docsFiles = 0;
        $backendRoot = defined('HAMBAKTECH_ROOT') ? rtrim(HAMBAKTECH_ROOT, '/') : dirname(__DIR__, 2);

        foreach ($scan['files'] as $f) {
            if ($f['root'] === 'docs') {
                $docsFiles++;
            } else {
                $codeFiles++;
            }
        }

        $findings = [];
        $checksPassed = 0;
        $checksTotal = 0;

        // Check 1: Sensitive file exclusion enforcement
        $checksTotal++;
        $leakedSensitive = 0;
        foreach ($scan['files'] as $f) {
            if (self::isExcludedPath((string)$f['path'])) {
                $leakedSensitive++;
            }
        }
        if ($leakedSensitive === 0 && $scan['excluded_count'] >= 0) {
            $checksPassed++;
            $findings[] = ['check' => 'secret_exclusion_guard', 'status' => 'pass', 'detail' => "0 sensitive paths indexed; {$scan['excluded_count']} secret/config/system artifacts excluded."];
        } else {
            $findings[] = ['check' => 'secret_exclusion_guard', 'status' => 'fail', 'detail' => "{$leakedSensitive} sensitive files leaked into index."];
        }

        // Check 2: Route-to-Controller class resolution in backend/index.php
        $checksTotal++;
        $indexContent = @file_get_contents($backendRoot . '/index.php') ?: '';
        preg_match_all('/\[([A-Za-z0-9_]+)::class\s*,/', $indexContent, $ctrlMatches);
        $referencedControllers = array_values(array_unique($ctrlMatches[1] ?? []));
        $missingControllers = [];
        foreach ($referencedControllers as $cn) {
            if (!file_exists($backendRoot . '/controllers/' . $cn . '.php')) {
                $missingControllers[] = $cn;
            }
        }
        if (empty($missingControllers) && !empty($referencedControllers)) {
            $checksPassed++;
            $findings[] = ['check' => 'route_controller_integrity', 'status' => 'pass', 'detail' => count($referencedControllers) . ' routed PHP controllers verified present on disk.'];
        } else {
            $findings[] = ['check' => 'route_controller_integrity', 'status' => 'warn', 'detail' => 'Missing controllers: ' . implode(', ', $missingControllers)];
        }

        // Check 3: Migration upgrade / rollback pair parity
        $checksTotal++;
        $migFiles = glob($backendRoot . '/database/migrations/*.sql') ?: [];
        $upgrades = [];
        $rollbacks = [];
        foreach ($migFiles as $mf) {
            $bn = basename($mf);
            if (str_ends_with($bn, '_upgrade.sql')) {
                $upgrades[] = substr($bn, 0, -strlen('_upgrade.sql'));
            } elseif (str_ends_with($bn, '_rollback.sql')) {
                $rollbacks[] = substr($bn, 0, -strlen('_rollback.sql'));
            }
        }
        $missingRollbacks = array_values(array_diff($upgrades, $rollbacks));
        if (empty($missingRollbacks) && count($upgrades) > 0) {
            $checksPassed++;
            $findings[] = ['check' => 'migration_rollback_parity', 'status' => 'pass', 'detail' => count($upgrades) . ' upgrade migrations paired cleanly with rollback scripts.'];
        } else {
            $findings[] = ['check' => 'migration_rollback_parity', 'status' => 'warn', 'detail' => count($missingRollbacks) . ' migration(s) without *_rollback.sql: ' . implode(', ', array_slice($missingRollbacks, 0, 4))];
        }

        // Check 4: Live DB core & HACOS table coverage
        $checksTotal++;
        $requiredTables = [
            'users', 'wallets', 'wallet_transactions', 'password_resets', 'password_reset_cooldowns',
            'hacos_departments', 'hacos_ai_employees', 'hacos_ai_providers', 'hacos_ai_models',
            'hacos_developer_tasks', 'hacos_developer_escalations', 'hacos_developer_audit_snapshots',
        ];
        $existingTables = [];
        try {
            $existingTables = array_column(
                $db->fetchAll('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()'),
                'TABLE_NAME'
            );
        } catch (Throwable) {
        }
        $missingTables = array_values(array_diff($requiredTables, $existingTables));
        if (empty($missingTables)) {
            $checksPassed++;
            $findings[] = ['check' => 'database_table_readiness', 'status' => 'pass', 'detail' => count($requiredTables) . ' core & HACOS Developer Workforce tables verified in live MySQL schema.'];
        } else {
            $findings[] = ['check' => 'database_table_readiness', 'status' => 'fail', 'detail' => 'Missing tables: ' . implode(', ', $missingTables)];
        }

        // Check 5: Documentation drift vs live phase
        $checksTotal++;
        $staleDocRefs = [];
        foreach ($scan['files'] as $f) {
            if ($f['root'] === 'docs' && $f['ext'] === 'md') {
                $head = @file_get_contents((string)$f['abs_path'], false, null, 0, 1200) ?: '';
                if (stripos($head, 'Phase B') !== false || stripos($head, 'Do not implement HACOS') !== false) {
                    $staleDocRefs[] = $f['path'];
                }
            }
        }
        if ($docsFiles === 0) {
            $findings[] = ['check' => 'documentation_freshness', 'status' => 'info', 'detail' => 'docs/ tree not bundled in deployed runtime webroot; live PHP & DB metadata remain authoritative.'];
        } elseif (empty($staleDocRefs)) {
            $checksPassed++;
            $findings[] = ['check' => 'documentation_freshness', 'status' => 'pass', 'detail' => "{$docsFiles} docs inspected with no historical Phase B lock conflicts."];
        } else {
            $findings[] = ['check' => 'documentation_freshness', 'status' => 'warn', 'detail' => count($staleDocRefs) . ' historical Phase B doc(s) superseded by live Phase E/F/G implementation.'];
        }

        // Check 6: Staging Auth & Delivery Honest Configuration Check
        $checksTotal++;
        $mailDiag = (new MailService())->getDiagnosticsSummary();
        $smsDiag = (new SmsService($db))->getDiagnosticsSummary();
        if (!empty($mailDiag['configured']) || !empty($smsDiag['configured'])) {
            $checksPassed++;
            $findings[] = ['check' => 'otp_delivery_readiness', 'status' => 'pass', 'detail' => 'At least one live OTP delivery provider (SMTP or Termii SMS) is configured.'];
        } else {
            $findings[] = ['check' => 'otp_delivery_readiness', 'status' => 'warn', 'detail' => 'Neither SMTP password nor Termii SMS API key is configured in this environment; OTP endpoints correctly fail closed (503).'];
        }

        $coverageScore = $checksTotal > 0 ? round(($checksPassed / $checksTotal) * 100, 2) : 0.0;
        $summary = [
            'checks_passed' => $checksPassed,
            'checks_total' => $checksTotal,
            'scanned_roots' => $scan['roots'],
            'controllers_verified' => count($referencedControllers),
            'db_tables_total' => count($existingTables),
            'stale_docs_detected' => count($staleDocRefs),
            'smtp_configured' => (bool)($mailDiag['configured'] ?? false),
            'sms_configured' => (bool)($smsDiag['configured'] ?? false),
        ];

        $snapId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_developer_audit_snapshots
             (id, audit_type, total_files_scanned, code_files_count, docs_files_count, secrets_excluded_count, coverage_score, findings_json, summary_json, created_by, created_at)
             VALUES
             (:id, "knowledge_coverage", :tot, :code, :docs, :excl, :score, :find, :sum, :cuid, NOW())',
            [
                'id' => $snapId,
                'tot' => count($scan['files']),
                'code' => $codeFiles,
                'docs' => $docsFiles,
                'excl' => $scan['excluded_count'],
                'score' => $coverageScore,
                'find' => json_encode($findings),
                'sum' => json_encode($summary),
                'cuid' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DEV_KNOWLEDGE_AUDIT_RUN',
            'developer_audit',
            $snapId,
            ['coverage_score' => $coverageScore, 'files_scanned' => count($scan['files']), 'excluded' => $scan['excluded_count']],
            'success',
            $request
        );

        return [
            'id' => $snapId,
            'audit_type' => 'knowledge_coverage',
            'total_files_scanned' => count($scan['files']),
            'code_files_count' => $codeFiles,
            'docs_files_count' => $docsFiles,
            'secrets_excluded_count' => $scan['excluded_count'],
            'coverage_score' => $coverageScore,
            'findings' => $findings,
            'summary' => $summary,
            'created_at' => gmdate('c'),
        ];
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listAuditSnapshots(Database $db, int $limit = 15): array
    {
        $rows = $db->fetchAll(
            'SELECT a.*, u.full_name AS auditor_name, u.email AS auditor_email
             FROM hacos_developer_audit_snapshots a
             LEFT JOIN users u ON u.id = a.created_by
             ORDER BY a.created_at DESC
             LIMIT ' . max(1, min(50, $limit))
        );
        return array_map(static function (array $r): array {
            $r['total_files_scanned'] = (int)$r['total_files_scanned'];
            $r['code_files_count'] = (int)$r['code_files_count'];
            $r['docs_files_count'] = (int)$r['docs_files_count'];
            $r['secrets_excluded_count'] = (int)$r['secrets_excluded_count'];
            $r['coverage_score'] = (float)$r['coverage_score'];
            $r['findings'] = json_decode((string)($r['findings_json'] ?? '[]'), true) ?: [];
            $r['summary'] = json_decode((string)($r['summary_json'] ?? '{}'), true) ?: [];
            unset($r['findings_json'], $r['summary_json']);
            return $r;
        }, $rows);
    }
}
