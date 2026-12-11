<?php
/**
 * @file HacosDepartmentWorkflowController.php
 * HACOS Phase K — Department Workflows & 40 Canonical Position Templates Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosDepartmentWorkflowService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosDepartmentWorkflowController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function boot(Request $request): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'department_workflows', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(HacosDepartmentWorkflowService::getOverview($this->db, $ctx, $request), 'Department workflows overview loaded');
    }

    public function listTemplates(Request $request): void
    {
        $ctx = $this->boot($request);
        $dept = (string)$request->query('department', '');
        Response::success(['position_templates' => HacosDepartmentWorkflowService::listPositionTemplates($this->db, $ctx, $request, $dept)], 'Position templates loaded');
    }

    public function instantiateTemplate(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $code = trim((string)($params['code'] ?? ''));
        $res = HacosDepartmentWorkflowService::instantiateTemplate($this->db, $ctx, $code, $request->getBody(), $request);
        Response::success($res, 'Position template instantiated', 201);
    }

    public function createWorkflow(Request $request): void
    {
        $ctx = $this->boot($request);
        $wf = HacosDepartmentWorkflowService::createWorkflow($this->db, $ctx, $request->getBody(), $request);
        Response::success(['workflow' => $wf], 'Department workflow created', 201);
    }

    public function startRun(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $run = HacosDepartmentWorkflowService::startWorkflowRun($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['run' => $run], 'Workflow run launched', 201);
    }

    public function advanceRun(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $run = HacosDepartmentWorkflowService::advanceWorkflowRun($this->db, $ctx, $id, $request);
        Response::success(['run' => $run], 'Workflow run advanced');
    }
}
