<?php
/**
 * @file HacosDeveloperController.php
 * HACOS Developer Workforce REST Controller (`/api/v1/hacos/developer/*`)
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosDeveloperWorkforceService;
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

        Response::success([
            'system_knowledge' => $systemKnowledge,
            'project_knowledge' => $projectKnowledge,
            'environments' => $environments,
            'workflow_steps' => HacosDeveloperWorkforceService::WORKFLOW_16_STEPS,
            'escalation_rules' => HacosDeveloperWorkforceService::ESCALATION_RULES,
            'tasks' => $tasks,
            'escalations' => $escalations,
            'audit_snapshots' => $audits,
        ], 'HACOS Developer Workforce loaded');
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
