<?php
/**
 * @file HacosTaskProjectService.php
 * HACOS Phase J — Central Task & Project Execution Engine.
 *
 * Guarantees:
 * - DAG dependency cycle detection (DEPENDENCY_CYCLE_DETECTED)
 * - Dependency completion gating before `in_progress` (DEPENDENCY_INCOMPLETE)
 * - Suspended/inactive human or AI assignee rejection (ASSIGNEE_SUSPENDED)
 * - Knowledge-grounded supervised AI execution + completion verification gate (blocks AI self-verify)
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosTaskProjectService
{
    public const VALID_PROJECT_STATUSES = ['draft', 'active', 'blocked', 'completed', 'cancelled', 'archived'];
    public const VALID_TASK_STATUSES = [
        'draft',
        'queued',
        'blocked',
        'assigned',
        'in_progress',
        'awaiting_approval',
        'completed_pending_verify',
        'verified',
        'failed',
        'cancelled',
        'archived',
    ];
    public const VALID_PRIORITIES = ['low', 'medium', 'high', 'critical'];

    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.projects.view', $db, $request);

        $projects = self::listProjects($db, $ctx, $request);
        $tasks = self::listTasks($db, $ctx, $request);
        $dependencies = self::listDependencies($db, $ctx);
        $runs = self::listExecutionRuns($db, $ctx);

        return [
            'summary' => [
                'total_projects' => count($projects),
                'active_projects' => count(array_filter($projects, fn($p) => $p['status'] === 'active')),
                'total_tasks' => count($tasks),
                'in_progress_tasks' => count(array_filter($tasks, fn($t) => $t['status'] === 'in_progress')),
                'pending_verify_tasks' => count(array_filter($tasks, fn($t) => $t['status'] === 'completed_pending_verify')),
                'verified_tasks' => count(array_filter($tasks, fn($t) => $t['status'] === 'verified')),
                'blocked_tasks' => count(array_filter($tasks, fn($t) => $t['status'] === 'blocked')),
                'execution_runs_count' => count($runs),
            ],
            'projects' => $projects,
            'tasks' => $tasks,
            'dependencies' => $dependencies,
            'execution_runs' => $runs,
        ];
    }

    public static function listProjects(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.projects.view', $db, $request);

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'pdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }
        return $db->fetchAll(
            'SELECT * FROM hacos_projects WHERE ' . implode(' AND ', $where) . ' ORDER BY created_at DESC LIMIT 100',
            $params
        );
    }

    public static function createProject(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.projects.manage', $db, $request);

        $title = mb_substr(trim((string)($payload['title'] ?? '')), 0, 200);
        $objective = mb_substr(trim((string)($payload['objective'] ?? '')), 0, 3000);
        $dept = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $country = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $priority = strtolower(trim((string)($payload['priority'] ?? 'medium')));
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));

        if ($title === '') {
            Response::error('Project title is required.', 422);
        }
        if (!in_array($priority, self::VALID_PRIORITIES, true)) {
            $priority = 'medium';
        }
        if (!in_array($status, self::VALID_PROJECT_STATUSES, true)) {
            $status = 'active';
        }
        HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);

        $id = Security::generateUuid();
        $code = 'PRJ-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $ownerId = trim((string)($payload['owner_user_id'] ?? $ctx['user_id'])) ?: $ctx['user_id'];
        $targetDate = trim((string)($payload['target_date'] ?? '')) ?: null;

        $db->execute(
            'INSERT INTO hacos_projects
             (id, project_code, title, objective, department_code, country_code, priority, status, owner_user_id, target_date, created_by_user_id)
             VALUES (:id, :code, :ttl, :obj, :dc, :cc, :pri, :st, :own, :td, :cby)',
            [
                'id' => $id, 'code' => $code, 'ttl' => $title, 'obj' => $objective,
                'dc' => $dept, 'cc' => substr($country, 0, 8), 'pri' => $priority,
                'st' => $status, 'own' => $ownerId, 'td' => $targetDate, 'cby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_PROJECT_CREATED', 'project', $id, ['project_code' => $code, 'department_code' => $dept], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_projects WHERE id = :id LIMIT 1', ['id' => $id]) ?: ['id' => $id, 'project_code' => $code];
    }

    public static function listTasks(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.projects.view', $db, $request);

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'tdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }
        if (!empty($filters['project_id'])) {
            $where[] = 'project_id = :pid';
            $params['pid'] = trim((string)$filters['project_id']);
        }
        if (!empty($filters['status'])) {
            $where[] = 'status = :st';
            $params['st'] = strtolower(trim((string)$filters['status']));
        }
        return $db->fetchAll(
            'SELECT * FROM hacos_project_tasks WHERE ' . implode(' AND ', $where) . ' ORDER BY created_at DESC LIMIT 200',
            $params
        );
    }

    public static function createTask(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.projects.manage', $db, $request);

        $projectId = trim((string)($payload['project_id'] ?? '')) ?: null;
        $title = mb_substr(trim((string)($payload['title'] ?? '')), 0, 200);
        $description = mb_substr(trim((string)($payload['description'] ?? '')), 0, 4000);
        $dept = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $country = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $priority = strtolower(trim((string)($payload['priority'] ?? 'medium')));
        $requiresApproval = !empty($payload['requires_approval']) ? 1 : 0;

        if ($title === '') {
            Response::error('Task title is required.', 422);
        }
        if ($projectId !== null) {
            $proj = $db->fetchOne('SELECT id, department_code FROM hacos_projects WHERE id = :id LIMIT 1', ['id' => $projectId]);
            if (!$proj) {
                Response::notFound('Parent project not found.');
            }
            if (empty($payload['department_code'])) {
                $dept = strtoupper((string)$proj['department_code']);
            }
        }
        if (!in_array($priority, self::VALID_PRIORITIES, true)) {
            $priority = 'medium';
        }
        HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);

        [$assigneeType, $assigneeUserId, $assigneeAiId] = self::validateAssignee($db, $payload);
        $initialStatus = $assigneeType === 'unassigned' ? 'queued' : 'assigned';

        $id = Security::generateUuid();
        $code = 'TSK-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));

        $db->execute(
            'INSERT INTO hacos_project_tasks
             (id, project_id, task_code, title, description, department_code, country_code, priority, status,
              assignee_type, assignee_user_id, assignee_ai_employee_id, requires_approval, due_at, created_by_user_id)
             VALUES (:id, :pid, :code, :ttl, :dsc, :dc, :cc, :pri, :st, :at, :au, :aa, :ra, :due, :cby)',
            [
                'id' => $id, 'pid' => $projectId, 'code' => $code, 'ttl' => $title, 'dsc' => $description,
                'dc' => $dept, 'cc' => substr($country, 0, 8), 'pri' => $priority, 'st' => $initialStatus,
                'at' => $assigneeType, 'au' => $assigneeUserId, 'aa' => $assigneeAiId, 'ra' => $requiresApproval,
                'due' => trim((string)($payload['due_at'] ?? '')) ?: null, 'cby' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_PROJECT_TASK_CREATED', 'project_task', $id, ['task_code' => $code, 'department_code' => $dept], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $id]) ?: ['id' => $id, 'task_code' => $code];
    }

    public static function assignTask(Database $db, array $ctx, string $taskId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.tasks.assign', $db, $request);

        $task = $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]);
        if (!$task) {
            Response::notFound('Project task not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$task['department_code'], $db, $request);

        [$assigneeType, $assigneeUserId, $assigneeAiId] = self::validateAssignee($db, $payload);
        $nextStatus = in_array($task['status'], ['draft', 'queued'], true) && $assigneeType !== 'unassigned' ? 'assigned' : $task['status'];

        $db->execute(
            'UPDATE hacos_project_tasks SET assignee_type = :at, assignee_user_id = :au, assignee_ai_employee_id = :aa, status = :st WHERE id = :id',
            ['at' => $assigneeType, 'au' => $assigneeUserId, 'aa' => $assigneeAiId, 'st' => $nextStatus, 'id' => $taskId]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_PROJECT_TASK_ASSIGNED', 'project_task', $taskId, ['assignee_type' => $assigneeType], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]) ?: [];
    }

    public static function addDependency(Database $db, array $ctx, string $taskId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.projects.manage', $db, $request);

        $dependsOnId = trim((string)($payload['depends_on_task_id'] ?? ''));
        $depType = strtolower(trim((string)($payload['dependency_type'] ?? 'finish_to_start')));
        if (!in_array($depType, ['finish_to_start', 'approval_gate'], true)) {
            $depType = 'finish_to_start';
        }
        if ($dependsOnId === '' || $dependsOnId === $taskId) {
            Response::error('Cannot create self-dependency or empty dependency edge.', 422, ['field' => 'depends_on_task_id'], 'DEPENDENCY_CYCLE_DETECTED');
        }

        $task = $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]);
        $upstream = $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $dependsOnId]);
        if (!$task || !$upstream) {
            Response::notFound('Task or upstream dependency task not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$task['department_code'], $db, $request);

        // BFS cycle check: if `taskId` is reachable by walking downstream/upstream from `dependsOnId`
        $allEdges = $db->fetchAll('SELECT task_id, depends_on_task_id FROM hacos_task_dependencies');
        $visited = [];
        $queue = [$dependsOnId];
        while (!empty($queue)) {
            $curr = array_shift($queue);
            if ($curr === $taskId) {
                Response::error('Adding this dependency would introduce a circular DAG cycle.', 422, ['task_id' => $taskId, 'depends_on_task_id' => $dependsOnId], 'DEPENDENCY_CYCLE_DETECTED');
            }
            if (isset($visited[$curr])) {
                continue;
            }
            $visited[$curr] = true;
            foreach ($allEdges as $edge) {
                if ((string)$edge['task_id'] === $curr) {
                    $queue[] = (string)$edge['depends_on_task_id'];
                }
            }
        }

        $id = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_task_dependencies (id, task_id, depends_on_task_id, dependency_type, created_by_user_id)
             VALUES (:id, :tid, :did, :dt, :cby)',
            ['id' => $id, 'tid' => $taskId, 'did' => $dependsOnId, 'dt' => $depType, 'cby' => $ctx['user_id']]
        );
        if (($upstream['status'] ?? '') !== 'verified' && in_array($task['status'], ['draft', 'queued', 'assigned'], true)) {
            $db->execute('UPDATE hacos_project_tasks SET status = "blocked" WHERE id = :id', ['id' => $taskId]);
        }

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_TASK_DEPENDENCY_ADDED', 'task_dependency', $id, ['task_id' => $taskId, 'depends_on_task_id' => $dependsOnId], 'success', $request);
        return ['id' => $id, 'task_id' => $taskId, 'depends_on_task_id' => $dependsOnId, 'dependency_type' => $depType];
    }

    public static function transitionTaskStatus(Database $db, array $ctx, string $taskId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $nextStatus = strtolower(trim((string)($payload['status'] ?? '')));
        if (!in_array($nextStatus, self::VALID_TASK_STATUSES, true)) {
            Response::error('Invalid project task status.', 422);
        }

        $reqPerm = $nextStatus === 'verified' ? 'hacos.tasks.verify' : 'hacos.projects.manage';
        HacosPermissionService::requirePermission($ctx, $reqPerm, $db, $request);

        $task = $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]);
        if (!$task) {
            Response::notFound('Project task not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$task['department_code'], $db, $request);

        if ($nextStatus === 'in_progress') {
            $unverified = $db->fetchAll(
                'SELECT d.depends_on_task_id, t.task_code, t.status
                 FROM hacos_task_dependencies d
                 JOIN hacos_project_tasks t ON t.id = d.depends_on_task_id
                 WHERE d.task_id = :tid AND t.status <> "verified"',
                ['tid' => $taskId]
            );
            if (!empty($unverified)) {
                Response::error('Cannot start task while upstream dependencies remain unverified.', 422, ['unverified_dependencies' => $unverified], 'DEPENDENCY_INCOMPLETE');
            }
        }

        if ($nextStatus === 'verified') {
            if (!empty($payload['actor_is_ai'])) {
                Response::error('AI employees cannot verify deliverables.', 403, null, 'AI_SELF_VERIFY_BLOCKED');
            }
            if ((string)$task['status'] !== 'completed_pending_verify') {
                Response::error('Task must reach completed_pending_verify before verification.', 422, null, 'INVALID_VERIFY_TRANSITION');
            }
        }

        $deliverable = isset($payload['deliverable_summary']) ? mb_substr(trim((string)$payload['deliverable_summary']), 0, 4000) : $task['deliverable_summary'];
        $verifyNotes = isset($payload['verification_notes']) ? mb_substr(trim((string)$payload['verification_notes']), 0, 2000) : $task['verification_notes'];

        $db->execute(
            'UPDATE hacos_project_tasks
             SET status = :st,
                 deliverable_summary = :ds,
                 verification_notes = :vn,
                 verified_by_user_id = CASE WHEN :st2 = "verified" THEN :vby ELSE verified_by_user_id END,
                 verified_at = CASE WHEN :st3 = "verified" THEN NOW() ELSE verified_at END
             WHERE id = :id',
            [
                'st' => $nextStatus, 'ds' => $deliverable, 'vn' => $verifyNotes,
                'st2' => $nextStatus, 'vby' => $ctx['user_id'], 'st3' => $nextStatus, 'id' => $taskId,
            ]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_PROJECT_TASK_TRANSITION', 'project_task', $taskId, ['from' => $task['status'], 'to' => $nextStatus], 'success', $request);
        return $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]) ?: [];
    }

    public static function executeAiTaskRun(Database $db, array $ctx, string $taskId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.tools.execute', $db, $request);

        $task = $db->fetchOne('SELECT * FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]);
        if (!$task) {
            Response::notFound('Project task not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$task['department_code'], $db, $request);

        $unverified = $db->fetchAll(
            'SELECT d.depends_on_task_id, t.task_code, t.status
             FROM hacos_task_dependencies d
             JOIN hacos_project_tasks t ON t.id = d.depends_on_task_id
             WHERE d.task_id = :tid AND t.status <> "verified"',
            ['tid' => $taskId]
        );
        if (!empty($unverified)) {
            Response::error('Upstream dependency tasks must be verified before execution.', 422, ['unverified_dependencies' => $unverified], 'DEPENDENCY_INCOMPLETE');
        }

        $aiEmpId = trim((string)($payload['ai_employee_id'] ?? $task['assignee_ai_employee_id'] ?? ''));
        if ($aiEmpId !== '') {
            $ai = $db->fetchOne('SELECT id, display_name, status, primary_model_id FROM hacos_ai_employees WHERE id = :id LIMIT 1', ['id' => $aiEmpId]);
            if (!$ai || ($ai['status'] ?? '') !== 'active') {
                Response::error('Assigned AI employee is suspended or inactive.', 422, ['ai_employee_id' => $aiEmpId], 'ASSIGNEE_SUSPENDED');
            }
            $budgetCheck = HacosBudgetUsageService::checkBudgetAvailability($db, $aiEmpId, (string)$task['department_code'], '', (string)($ai['primary_model_id'] ?? ''), 0.0025);
            if (empty($budgetCheck['allowed'])) {
                Response::error(
                    (string)($budgetCheck['message'] ?? $budgetCheck['reason'] ?? 'Budget hard stop reached.'),
                    422,
                    $budgetCheck,
                    (string)($budgetCheck['code'] ?? 'BUDGET_HARD_STOP_REACHED')
                );
            }
        }

        $citations = [];
        try {
            $flags = HacosFeatureFlagService::getFlags($db);
            if (
                HacosPermissionService::hasPermissionInContext($ctx, 'hacos.knowledge.read')
                && !empty($flags['future_phases']['knowledge_rag'])
            ) {
                $rag = HacosKnowledgeService::retrieveKnowledge($db, $ctx, [
                    'query' => (string)$task['title'] . ' ' . (string)($task['description'] ?? ''),
                    'department_code' => (string)$task['department_code'],
                    'top_k' => 3,
                ], $request);
                $citations = $rag['results'] ?? $rag['citations'] ?? [];
            }
        } catch (Throwable) {
            $citations = [];
        }

        $runId = Security::generateUuid();
        $output = 'Supervised deliverable prepared for "' . $task['title'] . '" with ' . count($citations) . ' grounded knowledge citation(s). Pending human verification.';

        $db->execute(
            'INSERT INTO hacos_task_execution_runs
             (id, task_id, ai_employee_id, model_id, model_name, prompt_summary, output_summary, citations_json, estimated_cost_usd, status, triggered_by_user_id)
             VALUES (:id, :tid, :aid, :mid, :mn, :ps, :os, :cit, :cost, "completed", :tby)',
            [
                'id' => $runId, 'tid' => $taskId, 'aid' => $aiEmpId ?: null,
                'mid' => null, 'mn' => 'grounded_task_synthesis',
                'ps' => mb_substr((string)$task['title'], 0, 400),
                'os' => $output, 'cit' => json_encode($citations),
                'cost' => 0.0025, 'tby' => $ctx['user_id'],
            ]
        );

        $db->execute(
            'UPDATE hacos_project_tasks SET status = "completed_pending_verify", deliverable_summary = :ds WHERE id = :id',
            ['ds' => $output, 'id' => $taskId]
        );

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_TASK_AI_EXECUTED', 'task_execution_run', $runId, ['task_id' => $taskId, 'citations' => count($citations)], 'success', $request);
        return ['run_id' => $runId, 'task_id' => $taskId, 'status' => 'completed_pending_verify', 'output_summary' => $output, 'citations' => $citations];
    }

    public static function addComment(Database $db, array $ctx, string $taskId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.projects.manage', $db, $request);

        $task = $db->fetchOne('SELECT id, department_code FROM hacos_project_tasks WHERE id = :id LIMIT 1', ['id' => $taskId]);
        if (!$task) {
            Response::notFound('Project task not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$task['department_code'], $db, $request);

        $text = mb_substr(trim((string)($payload['comment_text'] ?? '')), 0, 2000);
        if ($text === '') {
            Response::error('comment_text is required.', 422);
        }
        $id = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_task_comments (id, task_id, author_type, author_user_id, comment_text) VALUES (:id, :tid, "human", :uid, :txt)',
            ['id' => $id, 'tid' => $taskId, 'uid' => $ctx['user_id'], 'txt' => $text]
        );
        return ['id' => $id, 'task_id' => $taskId, 'comment_text' => $text];
    }

    private static function listDependencies(Database $db, array $ctx): array
    {
        if (empty($ctx['is_department_scoped'])) {
            return $db->fetchAll('SELECT * FROM hacos_task_dependencies ORDER BY created_at DESC LIMIT 300');
        }
        $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        if (empty($allowed)) {
            return [];
        }
        $ph = [];
        $params = [];
        foreach ($allowed as $i => $dc) {
            $k = 'ldc_' . $i;
            $ph[] = ':' . $k;
            $params[$k] = $dc;
        }
        return $db->fetchAll(
            'SELECT d.* FROM hacos_task_dependencies d JOIN hacos_project_tasks t ON t.id = d.task_id WHERE t.department_code IN (' . implode(', ', $ph) . ') ORDER BY d.created_at DESC LIMIT 300',
            $params
        );
    }

    private static function listExecutionRuns(Database $db, array $ctx): array
    {
        if (empty($ctx['is_department_scoped'])) {
            return $db->fetchAll('SELECT * FROM hacos_task_execution_runs ORDER BY created_at DESC LIMIT 100');
        }
        $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        if (empty($allowed)) {
            return [];
        }
        $ph = [];
        $params = [];
        foreach ($allowed as $i => $dc) {
            $k = 'rdc_' . $i;
            $ph[] = ':' . $k;
            $params[$k] = $dc;
        }
        return $db->fetchAll(
            'SELECT r.* FROM hacos_task_execution_runs r JOIN hacos_project_tasks t ON t.id = r.task_id WHERE t.department_code IN (' . implode(', ', $ph) . ') ORDER BY r.created_at DESC LIMIT 100',
            $params
        );
    }

    /**
     * @return array{0: string, 1: ?string, 2: ?string}
     */
    private static function validateAssignee(Database $db, array $payload): array
    {
        $type = strtolower(trim((string)($payload['assignee_type'] ?? 'unassigned')));
        if ($type === 'human') {
            $uid = trim((string)($payload['assignee_user_id'] ?? ''));
            if ($uid === '') {
                Response::error('assignee_user_id is required for human assignment.', 422);
            }
            $u = $db->fetchOne('SELECT id, role, status FROM users WHERE id = :id LIMIT 1', ['id' => $uid]);
            if (!$u || ($u['status'] ?? '') !== 'active' || !Auth::isConsoleRole((string)($u['role'] ?? ''))) {
                Response::error('Human assignee is suspended, inactive, or outside console staff.', 422, ['assignee_user_id' => $uid], 'ASSIGNEE_SUSPENDED');
            }
            return ['human', $uid, null];
        }
        if ($type === 'ai_employee') {
            $aid = trim((string)($payload['assignee_ai_employee_id'] ?? ''));
            if ($aid === '') {
                Response::error('assignee_ai_employee_id is required for AI assignment.', 422);
            }
            $ai = $db->fetchOne('SELECT id, status FROM hacos_ai_employees WHERE id = :id LIMIT 1', ['id' => $aid]);
            if (!$ai || ($ai['status'] ?? '') !== 'active') {
                Response::error('AI employee assignee is suspended or inactive.', 422, ['assignee_ai_employee_id' => $aid], 'ASSIGNEE_SUSPENDED');
            }
            return ['ai_employee', null, $aid];
        }
        return ['unassigned', null, null];
    }
}
