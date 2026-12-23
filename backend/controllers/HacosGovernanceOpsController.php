<?php
/**
 * @file HacosGovernanceOpsController.php
 * API controller for Structured Audit Issues (Phase 2), Mandatory Task Handovers (Phase 4),
 * and Proactive Recommendations (Phase 6).
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosGovernanceOpsService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosGovernanceOpsController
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
        return HacosPermissionService::resolveActorContext($this->db, $user, $request);
    }

    public function listAuditIssues(Request $request): void
    {
        $ctx = $this->boot($request);
        $data = HacosGovernanceOpsService::listAuditIssues($this->db, $ctx, $request, [
            'audit_part' => $request->query('audit_part', ''),
            'severity' => $request->query('severity', ''),
            'status' => $request->query('status', ''),
            'department_code' => $request->query('department_code', ''),
            'q' => $request->query('q', ''),
        ]);
        Response::success($data, 'Audit issues loaded');
    }

    public function updateAuditIssueStatus(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $issue = HacosGovernanceOpsService::updateAuditIssueStatus($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['issue' => $issue], 'Audit issue updated');
    }

    public function listHandovers(Request $request): void
    {
        $ctx = $this->boot($request);
        $handovers = HacosGovernanceOpsService::listHandovers($this->db, $ctx, $request, [
            'department_code' => $request->query('department_code', ''),
            'status' => $request->query('status', ''),
        ]);
        Response::success(['handovers' => $handovers], 'Task handovers loaded');
    }

    public function submitHandover(Request $request): void
    {
        $ctx = $this->boot($request);
        $handover = HacosGovernanceOpsService::submitHandover($this->db, $ctx, $request->getBody(), $request);
        Response::success(['handover' => $handover], 'Task handover submitted', 201);
    }

    public function listRecommendations(Request $request): void
    {
        $ctx = $this->boot($request);
        $recs = HacosGovernanceOpsService::listRecommendations($this->db, $ctx, $request, [
            'status' => $request->query('status', ''),
        ]);
        Response::success(['recommendations' => $recs], 'Recommendations loaded');
    }

    public function decideRecommendation(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $rec = HacosGovernanceOpsService::decideRecommendation($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['recommendation' => $rec], 'Recommendation decision recorded');
    }
}
