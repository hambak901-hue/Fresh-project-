<?php
/**
 * @file HacosOrgController.php
 * HACOS Phase E — Organisation Management REST Controller (`/api/v1/hacos/org/*`)
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosOrgService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosOrgController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'organization', $request, false);
        return $ctx;
    }

    public function createDepartment(Request $request): void
    {
        $ctx = $this->boot($request);
        $dept = HacosOrgService::createDepartment($this->db, $ctx, $request->getBody(), $request);
        Response::success(['department' => $dept], 'Department created', 201);
    }

    public function updateDepartmentFull(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $code = strtoupper(trim((string)($params['code'] ?? '')));
        $dept = HacosOrgService::updateDepartmentFull($this->db, $ctx, $code, $request->getBody(), $request);
        Response::success(['department' => $dept], "Department {$code} updated");
    }

    public function listPositions(Request $request): void
    {
        $ctx = $this->boot($request);
        $positions = HacosOrgService::listPositions($this->db, $ctx, $request, [
            'department' => $request->query('department', ''),
            'status' => $request->query('status', ''),
        ]);
        Response::success(['positions' => $positions], 'Positions loaded');
    }

    public function savePosition(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $pos = HacosOrgService::savePosition($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['position' => $pos], $id ? 'Position updated' : 'Position created', $id ? 200 : 201);
    }

    public function listHumanEmployees(Request $request): void
    {
        $ctx = $this->boot($request);
        $data = HacosOrgService::listHumanEmployees($this->db, $ctx, $request, [
            'q' => $request->query('q', ''),
            'department' => $request->query('department', ''),
            'status' => $request->query('status', ''),
            'page' => $request->query('page', 1),
            'limit' => $request->query('limit', 25),
        ]);
        Response::success($data, 'Human employees loaded');
    }

    public function saveHumanEmployee(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $emp = HacosOrgService::saveHumanEmployee($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['employee' => $emp], $id ? 'Human employee updated' : 'Human employee created', $id ? 200 : 201);
    }

    public function updateHumanEmployeeStatus(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $emp = HacosOrgService::updateHumanEmployeeStatus($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['employee' => $emp], 'Employee employment status updated');
    }

    public function transferEmployee(Request $request): void
    {
        $ctx = $this->boot($request);
        $tr = HacosOrgService::transferEmployee($this->db, $ctx, $request->getBody(), $request);
        Response::success(['transfer' => $tr], 'Employee transferred', 201);
    }

    public function orgChart(Request $request): void
    {
        $ctx = $this->boot($request);
        $chart = HacosOrgService::getOrgChart($this->db, $ctx, $request);
        Response::success($chart, 'Organization hierarchy loaded');
    }

    public function workforceStatus(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.organization.view', $this->db, $request);
        $status = \HambakTech\Services\Hacos\HacosWorkforceProvisioningService::getStatus($this->db);
        Response::success($status, 'Workforce status loaded');
    }

    public function provisionWorkforce(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.ai_employees.manage', $this->db, $request);
        $summary = \HambakTech\Services\Hacos\HacosWorkforceProvisioningService::provisionAll(
            $this->db,
            $ctx['user_id'] ?? null,
            $request,
            $ctx['user'] ?? null
        );
        Response::success(['summary' => $summary], 'Complete 13-department AI workforce provisioned idempotently');
    }
}
