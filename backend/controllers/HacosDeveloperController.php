<?php
/**
 * @file HacosDeveloperController.php
 * HACOS Phase O — Software Development Department REST Controller (`/api/v1/hacos/developer/*`)
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosDeveloperWorkforceService;
use HambakTech\Services\Hacos\HacosEngineeringService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosDeveloperController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function authorize(Request $request, string $permission): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'developer_workforce', $request, false);
        HacosPermissionService::requirePermission($ctx, $permission, $this->db, $request);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $this->authorize($request, 'hacos.developer.view');

        $systemKnowledge = HacosDeveloperWorkforceService::getSystemKnowledge($this->db);
        $projectKnowledge = HacosDeveloperWorkforceService::getProjectKnowledge($this->db);
        $environments = HacosDeveloperWorkforceService::getEnvironmentArchitecture($this->db);
        $tasks = HacosDeveloperWorkforceService::listTasks($this->db);
        $escalations = HacosDeveloperWorkforceService::listEscalations($this->db);
        $audits = HacosDeveloperWorkforceService::listAuditSnapshots($this->db, 10);

        $roles = HacosEngineeringService::listRoles($this->db);
        $repositories = HacosEngineeringService::listRepositories($this->db);
        $changeRequests = HacosEngineeringService::listChangeRequests($this->db);
        $testRuns = HacosEngineeringService::listTestRuns($this->db);
        $intelligence = HacosEngineeringService::getCodebaseIntelligence($this->db);

        $openDefects = count(array_filter($tasks, fn($t) => ($t['task_category'] ?? '') === 'bug_report' && !in_array($t['status'] ?? '', ['verified', 'closed'], true)));
        $pendingCodeReviews = count(array_filter($changeRequests, fn($cr) => ($cr['code_review_status'] ?? '') === 'pending' && !in_array($cr['current_stage'] ?? '', ['released', 'rejected', 'rolled_back'], true)));
        $pendingSecReviews = count(array_filter($changeRequests, fn($cr) => ($cr['security_review_status'] ?? '') === 'pending' && !in_array($cr['current_stage'] ?? '', ['released', 'rejected', 'rolled_back'], true)));
        $failingMandatoryTests = count(array_filter($testRuns, fn($tr) => !empty($tr['is_mandatory']) && in_array($tr['status'] ?? '', ['failed', 'blocked'], true)));
        $releaseReadyCount = count(array_filter($changeRequests, fn($cr) => !empty($cr['mandatory_tests_passed']) && ($cr['code_review_status'] ?? '') === 'approved' && ($cr['security_review_status'] ?? '') === 'approved' && ($cr['current_stage'] ?? '') !== 'released'));

        Response::success([
            'system_knowledge' => $systemKnowledge,
            'project_knowledge' => $projectKnowledge,
            'environments' => $environments,
            'workflow_steps' => HacosDeveloperWorkforceService::WORKFLOW_16_STEPS,
            'escalation_rules' => HacosDeveloperWorkforceService::ESCALATION_RULES,
            'tasks' => $tasks,
            'escalations' => $escalations,
            'audit_snapshots' => $audits,
            'roles' => $roles,
            'repositories' => $repositories,
            'change_requests' => $changeRequests,
            'test_runs' => $testRuns,
            'codebase_intelligence' => $intelligence,
            'task_categories' => HacosEngineeringService::TASK_CATEGORIES,
            'test_categories' => HacosEngineeringService::TEST_CATEGORIES,
            'change_stages' => HacosEngineeringService::CHANGE_STAGES,
            'dashboard_metrics' => [
                'open_tasks' => count(array_filter($tasks, fn($t) => in_array($t['status'] ?? '', ['open', 'in_progress', 'blocked'], true))),
                'open_defects' => $openDefects,
                'pending_code_reviews' => $pendingCodeReviews,
                'pending_security_reviews' => $pendingSecReviews,
                'failing_mandatory_tests' => $failingMandatoryTests,
                'total_test_runs' => count($testRuns),
                'open_escalations' => count(array_filter($escalations, fn($e) => in_array($e['status'] ?? '', ['open', 'acknowledged'], true))),
                'release_ready_count' => $releaseReadyCount,
                'roles_count' => count($roles),
                'repositories_count' => count($repositories),
            ],
        ], 'HACOS Software Development Department loaded');
    }

    public function sourceSearch(Request $request): void
    {
        $this->authorize($request, 'hacos.developer.view');

        $query = (string)$request->query('q', '');
        $root = (string)$request->query('root', '');
        $limit = (int)$request->query('limit', 40);

        $data = HacosDeveloperWorkforceService::searchSourceIntelligence($query, $root, $limit);
        Response::success($data, 'Source code intelligence results loaded');
    }

    public function intelligence(Request $request): void
    {
        $this->authorize($request, 'hacos.developer.view');
        $intel = HacosEngineeringService::getCodebaseIntelligence($this->db);
        Response::success(['intelligence' => $intel], 'Grounded codebase intelligence loaded');
    }

    public function queryIntelligence(Request $request): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.view');
        $res = HacosEngineeringService::queryCodebaseIntelligence($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Grounded codebase query answered');
    }

    public function listRoles(Request $request): void
    {
        $this->authorize($request, 'hacos.developer.view');
        $roles = HacosEngineeringService::listRoles($this->db);
        Response::success(['roles' => $roles], 'Engineering roles loaded');
    }

    public function updateRole(Request $request, array $params): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.execute');
        $code = trim((string)($params['code'] ?? ''));
        $role = HacosEngineeringService::updateRole($this->db, $ctx, $code, $request->getBody(), $request);
        Response::success(['role' => $role], 'Engineering role updated');
    }

    public function listRepositories(Request $request): void
    {
        $this->authorize($request, 'hacos.developer.view');
        $repos = HacosEngineeringService::listRepositories($this->db);
        Response::success(['repositories' => $repos], 'Repositories loaded');
    }

    public function saveRepository(Request $request): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.release');
        $repo = HacosEngineeringService::saveRepository($this->db, $ctx, $request->getBody(), $request);
        Response::success(['repository' => $repo], 'Repository policy saved');
    }

    public function createTask(Request $request): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.execute');
        $task = HacosDeveloperWorkforceService::createTask($this->db, $ctx, $request->getBody(), $request);
        Response::success(['task' => $task], 'Developer workflow task created', 201);
    }

    public function advanceTaskStep(Request $request, array $params): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.execute');
        $taskId = trim((string)($params['id'] ?? ''));
        $task = HacosDeveloperWorkforceService::advanceTaskStep($this->db, $ctx, $taskId, $request->getBody(), $request);
        Response::success(['task' => $task], 'Developer workflow step updated');
    }

    public function listChangeRequests(Request $request): void
    {
        $this->authorize($request, 'hacos.developer.view');
        $items = HacosEngineeringService::listChangeRequests($this->db);
        Response::success(['change_requests' => $items], 'Change requests loaded');
    }

    public function createChangeRequest(Request $request): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.execute');
        $cr = HacosEngineeringService::createChangeRequest($this->db, $ctx, $request->getBody(), $request);
        Response::success(['change_request' => $cr], 'Controlled change request created', 201);
    }

    public function transitionChangeRequest(Request $request, array $params): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.execute');
        $crId = trim((string)($params['id'] ?? ''));
        $cr = HacosEngineeringService::transitionChangeRequest($this->db, $ctx, $crId, $request->getBody(), $request);
        Response::success(['change_request' => $cr], 'Change request stage transitioned');
    }

    public function submitChangeReview(Request $request, array $params): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.review');
        $crId = trim((string)($params['id'] ?? ''));
        $cr = HacosEngineeringService::submitChangeReview($this->db, $ctx, $crId, $request->getBody(), $request);
        Response::success(['change_request' => $cr], 'Engineering review recorded');
    }

    public function requestReleaseApproval(Request $request, array $params): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.release');
        $crId = trim((string)($params['id'] ?? ''));
        $res = HacosEngineeringService::requestReleaseApproval($this->db, $ctx, $crId, $request);
        Response::success($res, 'Tier 4 release approval requested', 201);
    }

    public function listTestRuns(Request $request): void
    {
        $this->authorize($request, 'hacos.developer.view');
        $crId = trim((string)$request->query('change_request_id', '')) ?: null;
        $runs = HacosEngineeringService::listTestRuns($this->db, $crId);
        Response::success(['test_runs' => $runs], 'Test & QA runs loaded');
    }

    public function recordTestRun(Request $request): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.execute');
        $run = HacosEngineeringService::recordTestRun($this->db, $ctx, $request->getBody(), $request);
        Response::success(['test_run' => $run], 'Test & QA run recorded', 201);
    }

    public function createEscalation(Request $request): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.escalate');
        $esc = HacosDeveloperWorkforceService::createEscalation($this->db, $ctx, $request->getBody(), $request);
        Response::success(['escalation' => $esc], 'Technical escalation logged', 201);
    }

    public function updateEscalation(Request $request, array $params): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.escalate');
        $escId = trim((string)($params['id'] ?? ''));
        $esc = HacosDeveloperWorkforceService::updateEscalationStatus($this->db, $ctx, $escId, $request->getBody(), $request);
        Response::success(['escalation' => $esc], 'Escalation status updated');
    }

    public function runAudit(Request $request): void
    {
        $ctx = $this->authorize($request, 'hacos.developer.audit');
        $snapshot = HacosDeveloperWorkforceService::runKnowledgeQualityAudit($this->db, $ctx, $request);
        Response::success(['snapshot' => $snapshot], 'Automated knowledge & codebase audit completed');
    }
}
