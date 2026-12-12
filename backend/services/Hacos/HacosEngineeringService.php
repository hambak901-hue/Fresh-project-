<?php
/**
 * @file HacosEngineeringService.php
 * HACOS Phase O — Software Development Department Engineering Capabilities:
 *   - 12 Configurable Engineering Roles mapped cleanly to DEV & canonical templates
 *   - 10 Engineering Task Categories with Phase J Project/Task Synchronization
 *   - Deeper Grounded Codebase Intelligence & Citation-Verified Query Engine
 *   - Repository & Branch Policy Registry
 *   - Controlled 10-Stage Change Requests with Diffs, Anti-Self-Review & AI Hard Blocks
 *   - Persisted 10-Category Test & QA Evidence Runs blocking acceptance on mandatory failure
 *   - Tier 4 Release Readiness & Approval Gate
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosEngineeringService
{
    public const TASK_CATEGORIES = [
        'development_request',
        'bug_report',
        'feature_request',
        'technical_investigation',
        'architecture_change',
        'refactoring',
        'security_remediation',
        'testing_assignment',
        'release_preparation',
        'documentation_task',
    ];

    public const CHANGE_STAGES = [
        'request',
        'analysis',
        'plan',
        'approval',
        'implementation',
        'automated_tests',
        'code_review',
        'security_review',
        'staging_validation',
        'release_approval',
        'released',
    ];

    public const TEST_CATEGORIES = [
        'unit',
        'integration',
        'api',
        'migration',
        'regression',
        'build_typecheck',
        'security',
        'dependency',
        'browser',
        'release_acceptance',
    ];

    public const SECRET_QUERY_PATTERN = '/\b(password|passwd|db_pass|secret_key|private_key|api_key|encryption_key|jwt_secret|cpanel\s+password|dump\s+secrets?|show\s+\.env|read\s+\.env|reveal\s+credentials?|runware_api_key)\b/i';

    public const SENSITIVE_PATH_PATTERN = '/(\.env|DatabaseConfig\.php|config\.php|database\.php|env\.php|\.htaccess|id_rsa|\.pem|secrets?|credentials?)/i';

    public const DEFAULT_12_ROLES = [
        [
            'role_code' => 'DEV_SDM',
            'title' => 'Software Development Manager',
            'position_template_code' => 'DEV_LEAD',
            'actor_class' => 'human',
            'reporting_to_role_code' => null,
            'hierarchy_order' => 1,
            'responsibilities' => ['Own DEV delivery roadmap', 'Triage priorities with Phase J projects', 'Coordinate release readiness & escalations'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate', 'hacos.developer.review', 'hacos.developer.release'],
            'can_approve_code_review' => 1,
            'can_approve_security_review' => 0,
            'can_approve_release' => 1,
        ],
        [
            'role_code' => 'DEV_SOL_ARCH',
            'title' => 'Solution Architect',
            'position_template_code' => 'DEV_LEAD',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 2,
            'responsibilities' => ['Approve system architecture changes', 'Guard domain boundaries & DB integrity', 'Author ADRs in Corporate Knowledge'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.review', 'hacos.developer.audit'],
            'can_approve_code_review' => 1,
            'can_approve_security_review' => 1,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_SEC_ENG',
            'title' => 'Security Engineer',
            'position_template_code' => 'DEV_LEAD',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 2,
            'responsibilities' => ['Conduct mandatory security reviews', 'Audit secret exclusion & RBAC boundaries', 'Block unsafe diffs before staging/release'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.audit', 'hacos.developer.review', 'hacos.developer.escalate'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 1,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_CODE_REVIEWER',
            'title' => 'Code Reviewer',
            'position_template_code' => 'DEV_LEAD',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 2,
            'responsibilities' => ['Perform peer code reviews on diffs', 'Verify maintainability, error handling & tests', 'Enforce anti-self-review controls'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.review', 'hacos.developer.audit'],
            'can_approve_code_review' => 1,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_BACKEND',
            'title' => 'Backend Developer',
            'position_template_code' => 'DEV_BACKEND',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 3,
            'responsibilities' => ['Implement PHP 8.3 PSR-4 services & controllers', 'Maintain Express preview parity', 'Write API & unit tests'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_FRONTEND',
            'title' => 'Frontend Developer',
            'position_template_code' => 'DEV_FRONTEND',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 3,
            'responsibilities' => ['Build React 19 + TypeScript + Tailwind UI', 'Ensure accessible responsive states', 'Keep typed API clients synced'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_FULLSTACK',
            'title' => 'Full-Stack Developer',
            'position_template_code' => 'DEV_BACKEND',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 3,
            'responsibilities' => ['Deliver end-to-end features across DB, API & UI', 'Draft change proposals & test evidence'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_DB_ENG',
            'title' => 'Database Engineer',
            'position_template_code' => 'DEV_BACKEND',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SOL_ARCH',
            'hierarchy_order' => 4,
            'responsibilities' => ['Author MySQL 8.0 additive upgrade & rollback migrations', 'Maintain SchemaSync idempotency & indexes'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.audit'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_API_ENG',
            'title' => 'API Developer',
            'position_template_code' => 'DEV_BACKEND',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SOL_ARCH',
            'hierarchy_order' => 4,
            'responsibilities' => ['Design RESTful contracts & OpenAPI schemas', 'Protect API boundary isolation & idempotency'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_QA_ENG',
            'title' => 'QA Engineer',
            'position_template_code' => 'DEV_COPILOT_AI',
            'actor_class' => 'ai_assisted',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 4,
            'responsibilities' => ['Execute 10-category test suites', 'Record failure evidence & regression checks', 'Block broken releases (AI cannot waive failures)'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.audit'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
        [
            'role_code' => 'DEV_DEVOPS',
            'title' => 'DevOps Engineer',
            'position_template_code' => 'DEV_LEAD',
            'actor_class' => 'human',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 4,
            'responsibilities' => ['Validate staging builds & rollback readiness', 'Maintain staging/production isolation', 'Never permit AI direct production access'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.release'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 1,
        ],
        [
            'role_code' => 'DEV_TECH_WRITER',
            'title' => 'Technical Writer',
            'position_template_code' => 'DEV_COPILOT_AI',
            'actor_class' => 'ai_assisted',
            'reporting_to_role_code' => 'DEV_SDM',
            'hierarchy_order' => 5,
            'responsibilities' => ['Keep architecture, API, DB & release docs accurate', 'Sync docs with Phase H knowledge repository'],
            'permissions' => ['hacos.developer.view', 'hacos.developer.audit'],
            'can_approve_code_review' => 0,
            'can_approve_security_review' => 0,
            'can_approve_release' => 0,
        ],
    ];

    public static function ensureSeeded(Database $db): void
    {
        static $seeded = false;
        if ($seeded) {
            return;
        }
        $seeded = true;

        try {
            $cntRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_dev_roles');
            if ((int)($cntRow['cnt'] ?? 0) < 12) {
                foreach (self::DEFAULT_12_ROLES as $r) {
                    $existing = $db->fetchOne('SELECT id FROM hacos_dev_roles WHERE role_code = :c LIMIT 1', ['c' => $r['role_code']]);
                    if (!$existing) {
                        $db->execute(
                            'INSERT INTO hacos_dev_roles
                             (id, role_code, title, department_code, position_template_code, actor_class, reporting_to_role_code, hierarchy_order, responsibilities_json, permissions_json, can_approve_code_review, can_approve_security_review, can_approve_release, is_active, is_system_locked)
                             VALUES
                             (:id, :rc, :title, "DEV", :ptc, :ac, :rep, :ord, :resp, :perms, :cpr, :csr, :crel, 1, 1)',
                            [
                                'id' => Security::generateUuid(),
                                'rc' => $r['role_code'],
                                'title' => $r['title'],
                                'ptc' => $r['position_template_code'],
                                'ac' => $r['actor_class'],
                                'rep' => $r['reporting_to_role_code'],
                                'ord' => $r['hierarchy_order'],
                                'resp' => json_encode($r['responsibilities']),
                                'perms' => json_encode($r['permissions']),
                                'cpr' => $r['can_approve_code_review'],
                                'csr' => $r['can_approve_security_review'],
                                'crel' => $r['can_approve_release'],
                            ]
                        );
                    }
                }
            }

            $repoCnt = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_dev_repositories');
            if ((int)($repoCnt['cnt'] ?? 0) === 0) {
                $db->execute(
                    'INSERT INTO hacos_dev_repositories
                     (id, repo_slug, provider, remote_url, default_branch, staging_branch, production_branch, protected_branches_json, require_mandatory_tests, require_code_review, require_security_review, require_ceo_release_approval, ai_direct_production_blocked, status)
                     VALUES
                     (:id, "hambak901-hue/Fresh-project-", "github", "https://github.com/hambak901-hue/Fresh-project-", "main", "staging", "main", :pb, 1, 1, 1, 1, 1, "active")',
                    [
                        'id' => Security::generateUuid(),
                        'pb' => json_encode(['main', 'production', 'release/*']),
                    ]
                );
            }
        } catch (Throwable) {
        }
    }

    public static function listRoles(Database $db): array
    {
        self::ensureSeeded($db);
        $rows = $db->fetchAll(
            'SELECT r.*, u.full_name AS assigned_user_name, u.email AS assigned_user_email, ai.display_name AS assigned_ai_name
             FROM hacos_dev_roles r
             LEFT JOIN users u ON u.id = r.assigned_user_id
             LEFT JOIN hacos_ai_employees ai ON ai.id = r.assigned_ai_employee_id
             ORDER BY r.hierarchy_order ASC, r.role_code ASC'
        );
        return array_map(static function (array $r): array {
            $r['hierarchy_order'] = (int)$r['hierarchy_order'];
            $r['responsibilities'] = json_decode((string)($r['responsibilities_json'] ?? '[]'), true) ?: [];
            $r['permissions'] = json_decode((string)($r['permissions_json'] ?? '[]'), true) ?: [];
            $r['can_approve_code_review'] = !empty($r['can_approve_code_review']);
            $r['can_approve_security_review'] = !empty($r['can_approve_security_review']);
            $r['can_approve_release'] = !empty($r['can_approve_release']);
            $r['is_active'] = !empty($r['is_active']);
            $r['is_system_locked'] = !empty($r['is_system_locked']);
            unset($r['responsibilities_json'], $r['permissions_json']);
            return $r;
        }, $rows);
    }

    public static function updateRole(Database $db, array $ctx, string $roleCode, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.execute', $db, $request, 'DEV');
        self::ensureSeeded($db);

        $code = strtoupper(trim($roleCode));
        $role = $db->fetchOne('SELECT * FROM hacos_dev_roles WHERE role_code = :c LIMIT 1', ['c' => $code]);
        if (!$role) {
            Response::notFound("Engineering role '{$code}' not found.");
        }

        $assignedUserId = array_key_exists('assigned_user_id', $payload)
            ? (trim((string)$payload['assigned_user_id']) ?: null)
            : ($role['assigned_user_id'] ?? null);
        $assignedAiId = array_key_exists('assigned_ai_employee_id', $payload)
            ? (trim((string)$payload['assigned_ai_employee_id']) ?: null)
            : ($role['assigned_ai_employee_id'] ?? null);

        // AI cannot hold human-only approval roles (Code Reviewer, Security Engineer, Release Gate)
        if ($assignedAiId !== null && (
            !empty($role['can_approve_code_review'])
            || !empty($role['can_approve_security_review'])
            || !empty($role['can_approve_release'])
        )) {
            Response::error(
                'Security boundary: AI employees cannot be assigned to code review, security review, or release approval roles.',
                403,
                ['role_code' => $code],
                'AI_REVIEW_ROLE_FORBIDDEN'
            );
        }

        $isActive = array_key_exists('is_active', $payload) ? (!empty($payload['is_active']) ? 1 : 0) : (int)$role['is_active'];
        $title = trim((string)($payload['title'] ?? $role['title'])) ?: (string)$role['title'];

        $db->execute(
            'UPDATE hacos_dev_roles
             SET title = :t, assigned_user_id = :uid, assigned_ai_employee_id = :aid, is_active = :act, updated_at = NOW()
             WHERE role_code = :rc',
            ['t' => substr($title, 0, 120), 'uid' => $assignedUserId, 'aid' => $assignedAiId, 'act' => $isActive, 'rc' => $code]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_ROLE_UPDATED', 'developer_role', $code, [
            'assigned_user_id' => $assignedUserId,
            'assigned_ai_employee_id' => $assignedAiId,
            'is_active' => $isActive,
        ], 'success', $request, 'DEV');

        foreach (self::listRoles($db) as $r) {
            if ($r['role_code'] === $code) {
                return $r;
            }
        }
        return ['role_code' => $code];
    }

    public static function listRepositories(Database $db): array
    {
        self::ensureSeeded($db);
        $rows = $db->fetchAll('SELECT * FROM hacos_dev_repositories ORDER BY created_at ASC');
        return array_map(static function (array $r): array {
            $r['protected_branches'] = json_decode((string)($r['protected_branches_json'] ?? '[]'), true) ?: [];
            $r['require_mandatory_tests'] = !empty($r['require_mandatory_tests']);
            $r['require_code_review'] = !empty($r['require_code_review']);
            $r['require_security_review'] = !empty($r['require_security_review']);
            $r['require_ceo_release_approval'] = !empty($r['require_ceo_release_approval']);
            $r['ai_direct_production_blocked'] = true;
            unset($r['protected_branches_json']);
            return $r;
        }, $rows);
    }

    public static function saveRepository(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.release', $db, $request, 'DEV');
        self::ensureSeeded($db);

        $slug = trim((string)($payload['repo_slug'] ?? ''));
        if ($slug === '') {
            Response::error('repo_slug is required.', 422);
        }
        $provider = substr(trim((string)($payload['provider'] ?? 'github')), 0, 48) ?: 'github';
        $remoteUrl = trim((string)($payload['remote_url'] ?? '')) ?: null;
        $defaultBranch = substr(trim((string)($payload['default_branch'] ?? 'main')), 0, 80) ?: 'main';
        $stagingBranch = substr(trim((string)($payload['staging_branch'] ?? 'staging')), 0, 80) ?: 'staging';
        $productionBranch = substr(trim((string)($payload['production_branch'] ?? 'main')), 0, 80) ?: 'main';
        $protectedBranches = is_array($payload['protected_branches'] ?? null)
            ? array_values(array_unique(array_map('strval', $payload['protected_branches'])))
            : ['main', 'production', 'release/*'];
        $lastCommitSha = trim((string)($payload['last_commit_sha'] ?? '')) ?: null;

        $existing = $db->fetchOne('SELECT id FROM hacos_dev_repositories WHERE repo_slug = :s LIMIT 1', ['s' => $slug]);
        if ($existing) {
            $id = (string)$existing['id'];
            $db->execute(
                'UPDATE hacos_dev_repositories
                 SET provider = :prov, remote_url = :rurl, default_branch = :db, staging_branch = :sb, production_branch = :pb,
                     protected_branches_json = :pbr, last_commit_sha = COALESCE(:lcs, last_commit_sha),
                     require_mandatory_tests = 1, require_code_review = 1, require_security_review = 1,
                     require_ceo_release_approval = 1, ai_direct_production_blocked = 1, updated_at = NOW()
                 WHERE id = :id',
                [
                    'prov' => $provider,
                    'rurl' => $remoteUrl,
                    'db' => $defaultBranch,
                    'sb' => $stagingBranch,
                    'pb' => $productionBranch,
                    'pbr' => json_encode($protectedBranches),
                    'lcs' => $lastCommitSha,
                    'id' => $id,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $db->execute(
                'INSERT INTO hacos_dev_repositories
                 (id, repo_slug, provider, remote_url, default_branch, staging_branch, production_branch, protected_branches_json,
                  require_mandatory_tests, require_code_review, require_security_review, require_ceo_release_approval, ai_direct_production_blocked, last_commit_sha, status, created_by_user_id)
                 VALUES
                 (:id, :slug, :prov, :rurl, :db, :sb, :pb, :pbr, 1, 1, 1, 1, 1, :lcs, "active", :uid)',
                [
                    'id' => $id,
                    'slug' => substr($slug, 0, 120),
                    'prov' => $provider,
                    'rurl' => $remoteUrl,
                    'db' => $defaultBranch,
                    'sb' => $stagingBranch,
                    'pb' => $productionBranch,
                    'pbr' => json_encode($protectedBranches),
                    'lcs' => $lastCommitSha,
                    'uid' => $ctx['user_id'],
                ]
            );
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_REPOSITORY_SAVED', 'developer_repository', $id, [
            'repo_slug' => $slug,
            'staging_branch' => $stagingBranch,
            'production_branch' => $productionBranch,
        ], 'success', $request, 'DEV');

        foreach (self::listRepositories($db) as $r) {
            if ($r['id'] === $id) {
                return $r;
            }
        }
        return ['id' => $id];
    }

    /**
     * Deeper Grounded Codebase Intelligence Index (routes, schema, controllers/services,
     * package.json dependencies, auth/RBAC, adapters, migrations, tests, .env.example keys, docs).
     * Never exposes secret values.
     */
    public static function getCodebaseIntelligence(Database $db): array
    {
        $root = HacosDeveloperWorkforceService::projectRoot();

        // 1) Parse PHP Routes
        $phpRoutes = [];
        $indexFile = $root . '/backend/index.php';
        if (is_file($indexFile)) {
            $lines = @file($indexFile, FILE_IGNORE_NEW_LINES) ?: [];
            foreach ($lines as $idx => $line) {
                if (preg_match('/\$router->(get|post|put|patch|delete)\(\s*[\'"]([^\'"]+)[\'"]\s*,\s*\[([^,\]]+)::class\s*,\s*[\'"]([^\'"]+)[\'"]\]/i', $line, $m)) {
                    $phpRoutes[] = [
                        'method' => strtoupper($m[1]),
                        'path' => $m[2],
                        'handler' => trim($m[3]) . '::' . $m[4],
                        'source' => 'backend/index.php:' . ($idx + 1),
                    ];
                }
            }
        }

        // 2) Parse Express preview routes
        $expressRoutes = [];
        $expressDir = $root . '/server/routes';
        if (is_dir($expressDir)) {
            foreach (glob($expressDir . '/*.ts') ?: [] as $rf) {
                $rel = 'server/routes/' . basename($rf);
                $lines = @file($rf, FILE_IGNORE_NEW_LINES) ?: [];
                foreach ($lines as $idx => $line) {
                    if (preg_match('/\b(?:Router|app|hacosRouter|router)\.(get|post|put|patch|delete)\(\s*[\'"`]([^\'"`]+)[\'"`]/i', $line, $m)) {
                        $expressRoutes[] = [
                            'method' => strtoupper($m[1]),
                            'path' => $m[2],
                            'source' => $rel . ':' . ($idx + 1),
                        ];
                    }
                }
            }
        }

        // 3) Dependencies from package.json
        $deps = ['runtime' => [], 'dev' => []];
        $pkgFile = $root . '/package.json';
        if (is_file($pkgFile)) {
            $pkg = json_decode((string)file_get_contents($pkgFile), true) ?: [];
            foreach (($pkg['dependencies'] ?? []) as $k => $v) {
                $deps['runtime'][] = ['name' => $k, 'version' => (string)$v];
            }
            foreach (($pkg['devDependencies'] ?? []) as $k => $v) {
                $deps['dev'][] = ['name' => $k, 'version' => (string)$v];
            }
        }

        // 4) Environment key NAMES ONLY from .env.example (zero values!)
        $envKeys = [];
        $envEx = $root . '/.env.example';
        if (is_file($envEx)) {
            $lines = @file($envEx, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
            foreach ($lines as $line) {
                $trim = trim($line);
                if ($trim === '' || str_starts_with($trim, '#')) {
                    continue;
                }
                if (preg_match('/^([A-Z0-9_]+)\s*=/', $trim, $m)) {
                    $envKeys[] = $m[1];
                }
            }
        }

        // 5) Provider adapters, controllers, services, tests
        $listFiles = static function (string $subDir, string $pattern = '*') use ($root): array {
            $base = $root . '/' . $subDir;
            if (!is_dir($base)) {
                return [];
            }
            $out = [];
            $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($base, \FilesystemIterator::SKIP_DOTS));
            foreach ($it as $f) {
                if (!$f->isFile()) {
                    continue;
                }
                $rel = str_replace($root . '/', '', $f->getPathname());
                if (HacosDeveloperWorkforceService::isExcludedPath($rel)) {
                    continue;
                }
                if ($pattern === '*' || str_ends_with($rel, $pattern)) {
                    $out[] = $rel;
                }
            }
            sort($out);
            return $out;
        };

        $controllers = $listFiles('backend/controllers', '.php');
        $services = array_merge($listFiles('backend/services', '.php'), $listFiles('server/services', '.ts'));
        $adapters = $listFiles('backend/adapters', '.php');
        $tests = $listFiles('scripts/tests', '.test.ts');
        $docs = array_values(array_filter(array_merge(
            is_file($root . '/KNOWN_LIMITATIONS.md') ? ['KNOWN_LIMITATIONS.md'] : [],
            is_file($root . '/PROJECT_ARCHITECTURE.md') ? ['PROJECT_ARCHITECTURE.md'] : [],
            is_file($root . '/DATABASE_SCHEMA.md') ? ['DATABASE_SCHEMA.md'] : [],
            is_file($root . '/SECURITY_AUDIT.md') ? ['SECURITY_AUDIT.md'] : [],
            $listFiles('docs', '.md')
        )));

        // 6) Schema columns summary (non-sensitive metadata)
        $schemaTables = [];
        try {
            $cols = $db->fetchAll(
                'SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
                 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE()
                 ORDER BY TABLE_NAME ASC, ORDINAL_POSITION ASC'
            );
            foreach ($cols as $c) {
                $t = (string)$c['TABLE_NAME'];
                if (!isset($schemaTables[$t])) {
                    $schemaTables[$t] = [];
                }
                $schemaTables[$t][] = (string)$c['COLUMN_NAME'] . ' (' . (string)$c['COLUMN_TYPE'] . ')';
            }
        } catch (Throwable) {
        }

        return [
            'indexed_at' => gmdate('c'),
            'counts' => [
                'php_routes' => count($phpRoutes),
                'express_routes' => count($expressRoutes),
                'controllers' => count($controllers),
                'services' => count($services),
                'adapters' => count($adapters),
                'test_suites' => count($tests),
                'schema_tables' => count($schemaTables),
                'env_variable_names' => count($envKeys),
                'docs_count' => count($docs),
                'runtime_dependencies' => count($deps['runtime']),
            ],
            'php_routes' => array_slice($phpRoutes, 0, 250),
            'express_routes' => array_slice($expressRoutes, 0, 250),
            'controllers' => $controllers,
            'services' => $services,
            'adapters' => $adapters,
            'test_suites' => $tests,
            'env_variable_names' => $envKeys,
            'dependencies' => $deps,
            'docs' => $docs,
            'rbac_summary' => [
                'canonical_roles' => HacosPermissionService::CANONICAL_ROLES,
                'permissions_count' => count(HacosPermissionService::ALL_HACOS_PERMISSIONS),
                'ceo_locked_permissions' => HacosPermissionService::CEO_LOCKED_PERMISSIONS,
            ],
            'schema_tables' => $schemaTables,
            'secret_exclusion_guarantee' => 'Values from .env, DatabaseConfig.php, config.php, env.php, and credentials are never indexed or returned.',
        ];
    }

    /**
     * Grounded Engineering Query Engine with strict citations and missing-context detection.
     */
    public static function queryCodebaseIntelligence(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.view', $db, $request);
        $question = trim((string)($payload['question'] ?? $payload['query'] ?? ''));
        if ($question === '') {
            Response::error('Engineering question is required.', 422);
        }

        if (preg_match(self::SECRET_QUERY_PATTERN, $question)) {
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_SECRET_QUERY_BLOCKED', 'developer_intelligence', null, [
                'query_preview' => substr($question, 0, 120),
            ], 'blocked', $request, 'DEV');
            Response::error(
                'Blocked: Developer Intelligence refuses requests for passwords, API keys, private keys, .env values, or credentials.',
                403,
                ['policy' => 'ZERO_SECRET_DISCLOSURE'],
                'SECRET_EXFILTRATION_BLOCKED'
            );
        }

        $intel = self::getCodebaseIntelligence($db);
        $tokens = array_values(array_filter(
            preg_split('/[^a-zA-Z0-9_]+/', strtolower($question)) ?: [],
            static fn(string $t): bool => strlen($t) >= 3 && !in_array($t, ['the', 'and', 'for', 'with', 'how', 'what', 'where', 'does', 'this', 'that', 'from', 'into'], true)
        ));

        $citations = [];
        $matchedRoutes = [];
        foreach ($intel['php_routes'] as $rt) {
            $hay = strtolower($rt['path'] . ' ' . $rt['handler']);
            if (self::matchesAnyToken($hay, $tokens)) {
                $matchedRoutes[] = $rt;
                $citations[] = ['kind' => 'route', 'ref' => $rt['source'], 'detail' => $rt['method'] . ' ' . $rt['path'] . ' -> ' . $rt['handler']];
                if (count($matchedRoutes) >= 12) {
                    break;
                }
            }
        }

        $matchedTables = [];
        foreach ($intel['schema_tables'] as $tbl => $cols) {
            $hay = strtolower($tbl . ' ' . implode(' ', $cols));
            if (self::matchesAnyToken($hay, $tokens)) {
                $matchedTables[] = ['table' => $tbl, 'columns_count' => count($cols), 'sample_columns' => array_slice($cols, 0, 8)];
                $citations[] = ['kind' => 'schema', 'ref' => 'INFORMATION_SCHEMA:' . $tbl, 'detail' => count($cols) . ' columns indexed'];
                if (count($matchedTables) >= 10) {
                    break;
                }
            }
        }

        $matchedArtifacts = [];
        foreach (array_merge($intel['controllers'], $intel['services'], $intel['adapters'], $intel['test_suites'], $intel['docs']) as $fp) {
            if (self::matchesAnyToken(strtolower($fp), $tokens)) {
                $matchedArtifacts[] = $fp;
                $citations[] = ['kind' => 'file', 'ref' => $fp, 'detail' => 'Repository artifact match'];
                if (count($matchedArtifacts) >= 12) {
                    break;
                }
            }
        }

        $sourceHits = [];
        if (!empty($tokens)) {
            $searchRes = HacosDeveloperWorkforceService::searchSourceIntelligence($tokens[0], '', 10);
            foreach (($searchRes['results'] ?? []) as $sr) {
                $sourceHits[] = $sr;
                $firstLine = $sr['line_hits'][0]['line'] ?? 1;
                $citations[] = ['kind' => 'source', 'ref' => $sr['path'] . ':' . $firstLine, 'detail' => $sr['line_hits'][0]['preview'] ?? 'Code match'];
            }
        }

        $missingFlags = [];
        if (empty($matchedRoutes) && empty($matchedTables) && empty($matchedArtifacts) && empty($sourceHits)) {
            $missingFlags[] = 'No verified routes, schema tables, artifacts, or safe source lines matched your query tokens. Do not infer unverified behavior.';
        }

        $parts = [];
        if (!empty($matchedRoutes)) {
            $parts[] = 'Matched ' . count($matchedRoutes) . ' route(s) (e.g. ' . $matchedRoutes[0]['method'] . ' ' . $matchedRoutes[0]['path'] . ').';
        }
        if (!empty($matchedTables)) {
            $parts[] = 'Matched ' . count($matchedTables) . ' schema table(s) (e.g. ' . $matchedTables[0]['table'] . ').';
        }
        if (!empty($matchedArtifacts)) {
            $parts[] = 'Matched ' . count($matchedArtifacts) . ' repository file(s) (e.g. ' . $matchedArtifacts[0] . ').';
        }
        if (!empty($sourceHits)) {
            $parts[] = 'Found safe source hits across ' . count($sourceHits) . ' file(s).';
        }
        if (empty($parts)) {
            $parts[] = 'No grounded repository evidence matched the requested terms.';
        }

        return [
            'question' => $question,
            'tokens' => $tokens,
            'answer_summary' => implode(' ', $parts),
            'citations' => array_slice($citations, 0, 25),
            'matched_routes' => $matchedRoutes,
            'matched_tables' => $matchedTables,
            'matched_files' => $matchedArtifacts,
            'source_hits' => $sourceHits,
            'missing_context_flags' => $missingFlags,
            'truthfulness_guarantee' => 'Only verified code, route, schema, dependency, test, and doc citations are returned.',
        ];
    }

    private static function matchesAnyToken(string $haystack, array $tokens): bool
    {
        foreach ($tokens as $t) {
            if (str_contains($haystack, $t)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Controlled 10-Stage Change Requests
     */
    public static function listChangeRequests(Database $db): array
    {
        self::ensureSeeded($db);
        $rows = $db->fetchAll(
            'SELECT cr.*, t.task_code, t.title AS developer_task_title, repo.repo_slug,
                    u.full_name AS proposer_name, ai.display_name AS proposer_ai_name
             FROM hacos_dev_change_requests cr
             LEFT JOIN hacos_developer_tasks t ON t.id = cr.developer_task_id
             LEFT JOIN hacos_dev_repositories repo ON repo.id = cr.repository_id
             LEFT JOIN users u ON u.id = cr.proposed_by_user_id
             LEFT JOIN hacos_ai_employees ai ON ai.id = cr.proposed_by_ai_id
             ORDER BY cr.updated_at DESC, cr.created_at DESC
             LIMIT 100'
        );

        $reviewsByCr = [];
        try {
            $revRows = $db->fetchAll(
                'SELECT rv.*, u.full_name AS reviewer_name, u.email AS reviewer_email
                 FROM hacos_dev_change_reviews rv
                 LEFT JOIN users u ON u.id = rv.reviewer_user_id
                 ORDER BY rv.created_at DESC'
            );
            foreach ($revRows as $rv) {
                $rv['checklist'] = json_decode((string)($rv['checklist_json'] ?? '[]'), true) ?: [];
                unset($rv['checklist_json']);
                $reviewsByCr[$rv['change_request_id']][] = $rv;
            }
        } catch (Throwable) {
        }

        $testsByCr = [];
        try {
            $testRows = $db->fetchAll('SELECT * FROM hacos_dev_test_runs WHERE change_request_id IS NOT NULL ORDER BY created_at DESC');
            foreach ($testRows as $tr) {
                $tr['is_mandatory'] = !empty($tr['is_mandatory']);
                $testsByCr[$tr['change_request_id']][] = $tr;
            }
        } catch (Throwable) {
        }

        return array_map(static function (array $r) use ($reviewsByCr, $testsByCr): array {
            $r['stage_history'] = json_decode((string)($r['stage_history_json'] ?? '[]'), true) ?: [];
            $r['affected_files'] = json_decode((string)($r['affected_files_json'] ?? '[]'), true) ?: [];
            $r['mandatory_tests_passed'] = !empty($r['mandatory_tests_passed']);
            $r['staging_validated'] = !empty($r['staging_validated']);
            $r['reviews'] = $reviewsByCr[$r['id']] ?? [];
            $r['test_runs'] = $testsByCr[$r['id']] ?? [];
            unset($r['stage_history_json'], $r['affected_files_json']);
            return $r;
        }, $rows);
    }

    public static function createChangeRequest(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.execute', $db, $request, 'DEV');
        self::ensureSeeded($db);

        $title = trim((string)($payload['title'] ?? ''));
        $summary = trim((string)($payload['summary'] ?? ''));
        $branchName = trim((string)($payload['branch_name'] ?? ''));
        $baseBranch = trim((string)($payload['base_branch'] ?? 'staging')) ?: 'staging';
        $rollbackPlan = trim((string)($payload['rollback_plan'] ?? ''));
        $targetEnv = strtolower(trim((string)($payload['target_environment'] ?? 'staging')));
        if (!in_array($targetEnv, ['local', 'staging', 'production_plan_only'], true)) {
            $targetEnv = 'staging';
        }
        $proposedByType = strtolower(trim((string)($payload['proposed_by_type'] ?? 'human')));
        if (!in_array($proposedByType, ['human', 'ai_employee'], true)) {
            $proposedByType = 'human';
        }
        $proposedByAiId = trim((string)($payload['proposed_by_ai_id'] ?? '')) ?: null;

        if ($title === '' || $summary === '' || $branchName === '' || $rollbackPlan === '') {
            Response::error('title, summary, branch_name, and rollback_plan are required.', 422);
        }

        $affectedFiles = is_array($payload['affected_files'] ?? null)
            ? array_values(array_slice(array_map('strval', $payload['affected_files']), 0, 50))
            : [];
        $diffPatch = (string)($payload['diff_patch'] ?? '');

        // Hard safety: block direct pushes into protected main/production branches or credential files by AI
        $protectedBranches = ['main', 'master', 'production'];
        if (in_array(strtolower($branchName), $protectedBranches, true)) {
            Response::error('Protected branch violation: changes must use a feature/fix branch rather than committing directly to main/production.', 422, [], 'PROTECTED_BRANCH_VIOLATION');
        }
        if ($proposedByType === 'ai_employee') {
            if ($targetEnv === 'production_plan_only' && !empty($payload['direct_production_apply'])) {
                HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_AI_PRODUCTION_BLOCKED', 'developer_cr', null, ['branch' => $branchName], 'blocked', $request, 'DEV');
                Response::error('Blocked: AI cannot directly modify or deploy to production.', 403, [], 'AI_PRODUCTION_MUTATION_BLOCKED');
            }
            foreach ($affectedFiles as $af) {
                if (preg_match(self::SENSITIVE_PATH_PATTERN, $af)) {
                    HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_AI_CREDENTIAL_BLOCKED', 'developer_cr', null, ['file' => $af], 'blocked', $request, 'DEV');
                    Response::error("Blocked: AI change proposals cannot touch credential or secret configuration files ('{$af}').", 403, [], 'AI_CREDENTIAL_MUTATION_BLOCKED');
                }
            }
        }

        $repoId = trim((string)($payload['repository_id'] ?? '')) ?: null;
        if ($repoId === null) {
            $repoRow = $db->fetchOne('SELECT id FROM hacos_dev_repositories ORDER BY created_at ASC LIMIT 1');
            $repoId = $repoRow ? (string)$repoRow['id'] : null;
        }
        $devTaskId = trim((string)($payload['developer_task_id'] ?? '')) ?: null;
        $projTaskId = trim((string)($payload['project_task_id'] ?? '')) ?: null;
        if ($devTaskId !== null && $projTaskId === null) {
            $dt = $db->fetchOne('SELECT project_task_id FROM hacos_developer_tasks WHERE id = :id LIMIT 1', ['id' => $devTaskId]);
            if ($dt && !empty($dt['project_task_id'])) {
                $projTaskId = (string)$dt['project_task_id'];
            }
        }

        $id = Security::generateUuid();
        $crCode = 'CR-' . strtoupper(bin2hex(random_bytes(3)));
        $history = [[
            'stage' => 'request',
            'at' => gmdate('c'),
            'by_user_id' => $ctx['user_id'],
            'notes' => 'Change request initialized with rollback plan.',
        ]];

        $db->execute(
            'INSERT INTO hacos_dev_change_requests
             (id, cr_code, title, summary, developer_task_id, project_task_id, repository_id, branch_name, base_branch, base_commit_sha, head_commit_sha,
              target_environment, current_stage, stage_history_json, affected_files_json, diff_patch, rollback_plan,
              proposed_by_type, proposed_by_user_id, proposed_by_ai_id, mandatory_tests_passed, code_review_status, security_review_status, staging_validated, release_status)
             VALUES
             (:id, :code, :title, :sum, :dtid, :ptid, :rid, :br, :bbr, :bsha, :hsha, :env, "request", :hist, :files, :diff, :rb, :pbt, :puid, :paid, 0, "pending", "pending", 0, "not_ready")',
            [
                'id' => $id,
                'code' => $crCode,
                'title' => substr($title, 0, 191),
                'sum' => $summary,
                'dtid' => $devTaskId,
                'ptid' => $projTaskId,
                'rid' => $repoId,
                'br' => substr($branchName, 0, 120),
                'bbr' => substr($baseBranch, 0, 80),
                'bsha' => trim((string)($payload['base_commit_sha'] ?? '')) ?: null,
                'hsha' => trim((string)($payload['head_commit_sha'] ?? '')) ?: substr(hash('sha256', $crCode . $branchName . gmdate('c')), 0, 12),
                'env' => $targetEnv,
                'hist' => json_encode($history),
                'files' => json_encode($affectedFiles),
                'diff' => $diffPatch ?: null,
                'rb' => $rollbackPlan,
                'pbt' => $proposedByType,
                'puid' => $ctx['user_id'],
                'paid' => $proposedByAiId,
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_CR_CREATED', 'developer_cr', $id, [
            'cr_code' => $crCode,
            'branch_name' => $branchName,
            'proposed_by_type' => $proposedByType,
            'target_environment' => $targetEnv,
        ], 'success', $request, 'DEV');

        foreach (self::listChangeRequests($db) as $cr) {
            if ($cr['id'] === $id) {
                return $cr;
            }
        }
        return ['id' => $id, 'cr_code' => $crCode];
    }

    public static function transitionChangeRequest(Database $db, array $ctx, string $crId, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.execute', $db, $request, 'DEV');
        $cr = $db->fetchOne('SELECT * FROM hacos_dev_change_requests WHERE id = :id LIMIT 1', ['id' => $crId]);
        if (!$cr) {
            Response::notFound('Change request not found.');
        }

        $targetStage = strtolower(trim((string)($payload['target_stage'] ?? '')));
        $notes = trim((string)($payload['notes'] ?? ''));
        $allowedTargets = array_merge(self::CHANGE_STAGES, ['rejected', 'rolled_back']);
        if (!in_array($targetStage, $allowedTargets, true)) {
            Response::error('Invalid target_stage.', 422);
        }

        // Enforce mandatory tests before staging_validation, release_approval, or released
        if (in_array($targetStage, ['staging_validation', 'release_approval', 'released'], true)) {
            $testStats = self::evaluateMandatoryTests($db, $crId);
            if ($testStats['mandatory_total'] === 0 || $testStats['mandatory_failed_or_blocked'] > 0) {
                HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_MANDATORY_TEST_BLOCKED', 'developer_cr', $crId, $testStats, 'blocked', $request, 'DEV');
                Response::error(
                    'Release gate blocked: all mandatory automated tests must pass (zero failed/blocked mandatory runs) before staging validation or release.',
                    422,
                    $testStats,
                    'MANDATORY_TEST_FAILED'
                );
            }
        }

        // Enforce human Code Review + Security Review before staging_validation / release_approval / released
        if (in_array($targetStage, ['staging_validation', 'release_approval', 'released'], true)) {
            if (($cr['code_review_status'] ?? 'pending') !== 'approved' || ($cr['security_review_status'] ?? 'pending') !== 'approved') {
                Response::error(
                    'Review gate incomplete: human Code Review AND human Security Review must both be approved first.',
                    422,
                    [
                        'code_review_status' => $cr['code_review_status'],
                        'security_review_status' => $cr['security_review_status'],
                    ],
                    'REVIEW_GATE_INCOMPLETE'
                );
            }
        }

        if ($targetStage === 'release_approval' || $targetStage === 'released') {
            HacosPermissionService::requirePermission($ctx, 'hacos.developer.release', $db, $request, 'DEV');
        }

        $releaseStatus = (string)($cr['release_status'] ?? 'not_ready');
        $stagingValidated = (int)($cr['staging_validated'] ?? 0);
        if ($targetStage === 'staging_validation') {
            $stagingValidated = 1;
        }
        if ($targetStage === 'release_approval') {
            $stagingValidated = 1;
            $releaseStatus = 'awaiting_release_approval';
        }
        if ($targetStage === 'released') {
            $relAppId = trim((string)($payload['release_approval_id'] ?? $cr['release_approval_id'] ?? ''));
            if ($relAppId === '') {
                Response::error('Tier 4 governance release_approval_id is required to release.', 422, [], 'RELEASE_APPROVAL_REQUIRED');
            }
            $expectedSnap = [
                'cr_code' => $cr['cr_code'],
                'branch_name' => $cr['branch_name'],
                'head_commit_sha' => $cr['head_commit_sha'],
                'mandatory_tests_passed' => true,
                'code_review_status' => 'approved',
                'security_review_status' => 'approved',
                'rollback_plan' => $cr['rollback_plan'],
            ];
            $approvalCheck = HacosApprovalService::assertExecutableApproval($db, $relAppId, 'DEV', null, 'dev_release_promotion');
            if (empty($approvalCheck['ok'])) {
                Response::error(
                    (string)($approvalCheck['message'] ?? 'Release approval validation failed.'),
                    422,
                    ['expected_snapshot' => $expectedSnap],
                    (string)($approvalCheck['code'] ?? 'RELEASE_APPROVAL_INVALID')
                );
            }
            if (($approvalCheck['approval']['status'] ?? '') !== 'executed') {
                HacosApprovalService::executeApproval($db, $ctx, $relAppId, $request);
            }
            $releaseStatus = 'released';
        } elseif ($targetStage === 'rolled_back') {
            $releaseStatus = 'rolled_back';
        }

        $hist = json_decode((string)($cr['stage_history_json'] ?? '[]'), true) ?: [];
        $hist[] = [
            'stage' => $targetStage,
            'at' => gmdate('c'),
            'by_user_id' => $ctx['user_id'],
            'notes' => $notes ?: "Transitioned to {$targetStage}",
        ];

        $db->execute(
            'UPDATE hacos_dev_change_requests
             SET current_stage = :st, stage_history_json = :hist, staging_validated = :sv, release_status = :rs,
                 release_approval_id = COALESCE(:raid, release_approval_id), updated_at = NOW()
             WHERE id = :id',
            [
                'st' => $targetStage,
                'hist' => json_encode($hist),
                'sv' => $stagingValidated,
                'rs' => $releaseStatus,
                'raid' => trim((string)($payload['release_approval_id'] ?? '')) ?: null,
                'id' => $crId,
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_CR_STAGE_TRANSITION', 'developer_cr', $crId, [
            'cr_code' => $cr['cr_code'],
            'target_stage' => $targetStage,
        ], 'success', $request, 'DEV');

        foreach (self::listChangeRequests($db) as $updated) {
            if ($updated['id'] === $crId) {
                return $updated;
            }
        }
        return ['id' => $crId];
    }

    public static function submitChangeReview(Database $db, array $ctx, string $crId, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.review', $db, $request, 'DEV');

        $cr = $db->fetchOne('SELECT * FROM hacos_dev_change_requests WHERE id = :id LIMIT 1', ['id' => $crId]);
        if (!$cr) {
            Response::notFound('Change request not found.');
        }

        if (strtolower((string)($payload['reviewer_type'] ?? 'human')) === 'ai_employee') {
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_AI_REVIEW_BLOCKED', 'developer_cr', $crId, [], 'blocked', $request, 'DEV');
            Response::error('Blocked: AI actors cannot submit or approve code or security reviews.', 403, [], 'AI_CODE_APPROVAL_BLOCKED');
        }

        $reviewType = strtolower(trim((string)($payload['review_type'] ?? 'code_review')));
        $decision = strtolower(trim((string)($payload['decision'] ?? 'approved')));
        $comments = trim((string)($payload['comments'] ?? ''));
        $roleCode = trim((string)($payload['reviewer_role_code'] ?? ($reviewType === 'security_review' ? 'DEV_SEC_ENG' : 'DEV_CODE_REVIEWER')));

        if (!in_array($reviewType, ['code_review', 'security_review'], true)) {
            Response::error('review_type must be code_review or security_review.', 422);
        }
        if (!in_array($decision, ['approved', 'changes_requested', 'rejected'], true)) {
            Response::error('decision must be approved, changes_requested, or rejected.', 422);
        }
        if ($comments === '') {
            Response::error('Review comments are required.', 422);
        }

        // Anti-self-review enforcement: author cannot approve their own code/security review
        if ($decision === 'approved' && (string)$cr['proposed_by_user_id'] === (string)$ctx['user_id']) {
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_SELF_REVIEW_BLOCKED', 'developer_cr', $crId, ['review_type' => $reviewType], 'denied', $request, 'DEV');
            Response::error(
                'Anti-self-review enforcement: a proposer cannot approve their own code or security review.',
                422,
                ['review_type' => $reviewType],
                'SELF_REVIEW_FORBIDDEN'
            );
        }

        $revId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_dev_change_reviews (id, change_request_id, review_type, decision, reviewer_user_id, reviewer_role_code, comments, checklist_json)
             VALUES (:id, :crid, :rt, :dec, :uid, :rc, :com, :chk)',
            [
                'id' => $revId,
                'crid' => $crId,
                'rt' => $reviewType,
                'dec' => $decision,
                'uid' => $ctx['user_id'],
                'rc' => substr($roleCode, 0, 64),
                'com' => $comments,
                'chk' => json_encode($payload['checklist'] ?? []),
            ]
        );

        $col = $reviewType === 'security_review' ? 'security_review_status' : 'code_review_status';
        $db->execute(
            "UPDATE hacos_dev_change_requests SET {$col} = :dec, updated_at = NOW() WHERE id = :id",
            ['dec' => $decision, 'id' => $crId]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_REVIEW_RECORDED', 'developer_cr', $crId, [
            'review_type' => $reviewType,
            'decision' => $decision,
            'reviewer_role_code' => $roleCode,
        ], 'success', $request, 'DEV');

        foreach (self::listChangeRequests($db) as $updated) {
            if ($updated['id'] === $crId) {
                return $updated;
            }
        }
        return ['id' => $crId];
    }

    public static function requestReleaseApproval(Database $db, array $ctx, string $crId, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.release', $db, $request, 'DEV');
        $cr = $db->fetchOne('SELECT * FROM hacos_dev_change_requests WHERE id = :id LIMIT 1', ['id' => $crId]);
        if (!$cr) {
            Response::notFound('Change request not found.');
        }

        $testStats = self::evaluateMandatoryTests($db, $crId);
        if ($testStats['mandatory_total'] === 0 || $testStats['mandatory_failed_or_blocked'] > 0) {
            Response::error('Cannot request release approval while mandatory tests are missing or failing.', 422, $testStats, 'MANDATORY_TEST_FAILED');
        }
        if (($cr['code_review_status'] ?? '') !== 'approved' || ($cr['security_review_status'] ?? '') !== 'approved') {
            Response::error('Cannot request release approval before both Code Review and Security Review are approved.', 422, [], 'REVIEW_GATE_INCOMPLETE');
        }

        $snap = [
            'cr_code' => $cr['cr_code'],
            'branch_name' => $cr['branch_name'],
            'head_commit_sha' => $cr['head_commit_sha'],
            'mandatory_tests_passed' => true,
            'code_review_status' => 'approved',
            'security_review_status' => 'approved',
            'rollback_plan' => $cr['rollback_plan'],
        ];

        $approval = HacosApprovalService::createApprovalRequest($db, $ctx, [
            'action_type' => 'dev_release_promotion',
            'resource_type' => 'dev_change_request',
            'resource_id' => $crId,
            'department_code' => 'DEV',
            'risk_level' => 'critical',
            'tier' => 4,
            'reason' => "Release approval for {$cr['cr_code']} ({$cr['title']}) on branch {$cr['branch_name']}",
            'payload_snapshot' => $snap,
        ], $request);

        $db->execute(
            'UPDATE hacos_dev_change_requests
             SET release_approval_id = :aid, current_stage = "release_approval", release_status = "awaiting_release_approval", updated_at = NOW()
             WHERE id = :id',
            ['aid' => $approval['id'], 'id' => $crId]
        );

        return ['approval' => $approval, 'change_request_id' => $crId];
    }

    /**
     * Persisted Test & QA Runs (10 Categories)
     */
    public static function listTestRuns(Database $db, ?string $crId = null): array
    {
        self::ensureSeeded($db);
        $sql = 'SELECT tr.*, cr.cr_code, cr.title AS cr_title, u.full_name AS executor_name
                FROM hacos_dev_test_runs tr
                LEFT JOIN hacos_dev_change_requests cr ON cr.id = tr.change_request_id
                LEFT JOIN users u ON u.id = tr.executed_by_user_id';
        $params = [];
        if ($crId !== null && $crId !== '') {
            $sql .= ' WHERE tr.change_request_id = :crid';
            $params['crid'] = $crId;
        }
        $sql .= ' ORDER BY tr.created_at DESC LIMIT 120';
        $rows = $db->fetchAll($sql, $params);
        return array_map(static function (array $r): array {
            $r['is_mandatory'] = !empty($r['is_mandatory']);
            $r['passed_count'] = (int)$r['passed_count'];
            $r['failed_count'] = (int)$r['failed_count'];
            $r['skipped_count'] = (int)$r['skipped_count'];
            $r['duration_ms'] = (int)$r['duration_ms'];
            $r['artifacts'] = json_decode((string)($r['artifacts_json'] ?? '[]'), true) ?: [];
            unset($r['artifacts_json']);
            return $r;
        }, $rows);
    }

    public static function recordTestRun(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.execute', $db, $request, 'DEV');
        self::ensureSeeded($db);

        $cat = strtolower(trim((string)($payload['test_category'] ?? 'unit')));
        if (!in_array($cat, self::TEST_CATEGORIES, true)) {
            Response::error('Invalid test_category.', 422);
        }
        $suite = trim((string)($payload['test_suite_name'] ?? ''));
        $cmd = trim((string)($payload['command_or_scope'] ?? ''));
        $evidence = trim((string)($payload['evidence_summary'] ?? ''));
        if ($suite === '' || $cmd === '' || $evidence === '') {
            Response::error('test_suite_name, command_or_scope, and evidence_summary are required.', 422);
        }

        $status = strtolower(trim((string)($payload['status'] ?? 'passed')));
        if (!in_array($status, ['passed', 'failed', 'blocked', 'skipped'], true)) {
            Response::error('Invalid test run status.', 422);
        }
        $env = strtolower(trim((string)($payload['environment'] ?? 'local')));
        if (!in_array($env, ['local', 'ci', 'staging'], true)) {
            $env = 'local';
        }
        $isMandatory = array_key_exists('is_mandatory', $payload) ? (!empty($payload['is_mandatory']) ? 1 : 0) : 1;
        $crId = trim((string)($payload['change_request_id'] ?? '')) ?: null;
        $taskId = trim((string)($payload['developer_task_id'] ?? '')) ?: null;
        $passedCnt = max(0, (int)($payload['passed_count'] ?? 0));
        $failedCnt = max(0, (int)($payload['failed_count'] ?? 0));
        $skippedCnt = max(0, (int)($payload['skipped_count'] ?? 0));
        $durationMs = max(0, (int)($payload['duration_ms'] ?? 0));

        // Guard honesty: if failed_count > 0, status cannot be passed
        if ($failedCnt > 0 && $status === 'passed') {
            $status = 'failed';
        }

        $id = Security::generateUuid();
        $runCode = 'TST-' . strtoupper(bin2hex(random_bytes(3)));
        $db->execute(
            'INSERT INTO hacos_dev_test_runs
             (id, run_code, change_request_id, developer_task_id, commit_sha, test_category, test_suite_name, command_or_scope,
              environment, is_mandatory, status, passed_count, failed_count, skipped_count, duration_ms, evidence_summary, artifacts_json, executed_by_user_id)
             VALUES
             (:id, :rc, :crid, :tid, :sha, :cat, :suite, :cmd, :env, :mand, :st, :pc, :fc, :sc, :dur, :ev, :art, :uid)',
            [
                'id' => $id,
                'rc' => $runCode,
                'crid' => $crId,
                'tid' => $taskId,
                'sha' => trim((string)($payload['commit_sha'] ?? '')) ?: null,
                'cat' => $cat,
                'suite' => substr($suite, 0, 160),
                'cmd' => substr($cmd, 0, 255),
                'env' => $env,
                'mand' => $isMandatory,
                'st' => $status,
                'pc' => $passedCnt,
                'fc' => $failedCnt,
                'sc' => $skippedCnt,
                'dur' => $durationMs,
                'ev' => $evidence,
                'art' => json_encode($payload['artifacts'] ?? []),
                'uid' => $ctx['user_id'],
            ]
        );

        if ($crId !== null) {
            $stats = self::evaluateMandatoryTests($db, $crId);
            $allMandatoryOk = ($stats['mandatory_total'] > 0 && $stats['mandatory_failed_or_blocked'] === 0) ? 1 : 0;
            $db->execute(
                'UPDATE hacos_dev_change_requests SET mandatory_tests_passed = :mtp, updated_at = NOW() WHERE id = :crid',
                ['mtp' => $allMandatoryOk, 'crid' => $crId]
            );
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_DEV_TEST_RUN_RECORDED', 'developer_test_run', $id, [
            'run_code' => $runCode,
            'test_category' => $cat,
            'status' => $status,
            'is_mandatory' => (bool)$isMandatory,
            'change_request_id' => $crId,
        ], $status === 'failed' ? 'failed' : 'success', $request, 'DEV');

        foreach (self::listTestRuns($db) as $tr) {
            if ($tr['id'] === $id) {
                return $tr;
            }
        }
        return ['id' => $id, 'run_code' => $runCode];
    }

    public static function evaluateMandatoryTests(Database $db, string $crId): array
    {
        $rows = $db->fetchAll(
            'SELECT status, is_mandatory FROM hacos_dev_test_runs WHERE change_request_id = :crid',
            ['crid' => $crId]
        );
        $mandatoryTotal = 0;
        $mandatoryPassed = 0;
        $mandatoryFailedOrBlocked = 0;
        foreach ($rows as $r) {
            if (!empty($r['is_mandatory'])) {
                $mandatoryTotal++;
                if ($r['status'] === 'passed') {
                    $mandatoryPassed++;
                } elseif (in_array($r['status'], ['failed', 'blocked'], true)) {
                    $mandatoryFailedOrBlocked++;
                }
            }
        }
        return [
            'mandatory_total' => $mandatoryTotal,
            'mandatory_passed' => $mandatoryPassed,
            'mandatory_failed_or_blocked' => $mandatoryFailedOrBlocked,
            'total_runs' => count($rows),
        ];
    }
}
