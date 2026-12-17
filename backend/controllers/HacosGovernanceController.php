<?php
/**
 * @file HacosGovernanceController.php
 * HACOS Phase E — Human/CEO Approvals, AI Budgets, Usage Logs & Performance Analytics Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosApprovalService;
use HambakTech\Services\Hacos\HacosBudgetUsageService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosGovernanceController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function boot(Request $request, string $subsection): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, $subsection, $request, false);
        return $ctx;
    }

    // ---- APPROVAL WORKFLOWS ----

    public function listApprovals(Request $request): void
    {
        $ctx = $this->boot($request, 'approvals');
        $data = HacosApprovalService::listApprovals($this->db, $ctx, $request, [
            'status' => $request->query('status', ''),
            'department' => $request->query('department', ''),
            'tier' => $request->query('tier', ''),
            'page' => $request->query('page', 1),
            'limit' => $request->query('limit', 25),
        ]);
        Response::success($data, 'Governance approvals loaded');
    }

    public function createApproval(Request $request): void
    {
        $ctx = $this->boot($request, 'approvals');
        $approval = HacosApprovalService::createApprovalRequest($this->db, $ctx, $request->getBody(), $request, null);
        Response::success(['approval' => $approval], 'Approval request submitted', 201);
    }

    public function decideApproval(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'approvals');
        $id = trim((string)($params['id'] ?? ''));
        $approval = HacosApprovalService::decideApproval($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['approval' => $approval], 'Approval decision recorded');
    }

    public function cancelApproval(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'approvals');
        $id = trim((string)($params['id'] ?? ''));
        $approval = HacosApprovalService::cancelApproval($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['approval' => $approval], 'Approval request cancelled');
    }

    public function executeApproval(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'approvals');
        $id = trim((string)($params['id'] ?? ''));
        $approval = HacosApprovalService::executeApproval($this->db, $ctx, $id, $request);
        Response::success(['approval' => $approval], 'Approved workflow executed');
    }

    public function approvalHistory(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'approvals');
        $id = trim((string)($params['id'] ?? ''));
        $data = HacosApprovalService::getApprovalHistory($this->db, $ctx, $id, $request);
        Response::success($data, 'Approval audit history loaded');
    }

    public function clarifyApproval(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'approvals');
        $id = trim((string)($params['id'] ?? ''));
        $approval = HacosApprovalService::requestClarification($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['approval' => $approval], 'Clarification question sent to requester');
    }

    public function respondApprovalClarification(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'approvals');
        $id = trim((string)($params['id'] ?? ''));
        $approval = HacosApprovalService::respondClarification($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['approval' => $approval], 'Clarification answer recorded');
    }

    public function interpretApprovalDecision(Request $request): void
    {
        $ctx = $this->boot($request, 'approvals');
        $result = HacosApprovalService::interpretNaturalLanguageDecision($this->db, $ctx, $request->getBody(), $request);
        Response::success($result, !empty($result['executed']) ? 'Executive approval decision processed' : 'Approval interpretation ready');
    }

    // ---- BUDGETS, USAGE LEDGER & PERFORMANCE ANALYTICS ----

    public function listBudgets(Request $request): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $budgets = HacosBudgetUsageService::listBudgets($this->db, $ctx, $request, [
            'scope_type' => $request->query('scope_type', ''),
            'period_type' => $request->query('period_type', ''),
        ]);
        Response::success(['budgets' => $budgets], 'AI budgets loaded');
    }

    public function saveBudget(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $budget = HacosBudgetUsageService::saveBudget($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['budget' => $budget], $id ? 'Budget updated' : 'Budget created', $id ? 200 : 201);
    }

    public function requestBudgetIncrease(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $id = trim((string)($params['id'] ?? ''));
        $approval = HacosBudgetUsageService::requestBudgetIncrease($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['approval' => $approval], 'Exceptional budget increase approval submitted', 201);
    }

    public function listBudgetAlerts(Request $request): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $alerts = HacosBudgetUsageService::listBudgetAlerts($this->db, $ctx, $request, [
            'status' => $request->query('status', ''),
            'alert_type' => $request->query('alert_type', ''),
            'limit' => $request->query('limit', 50),
        ]);
        Response::success(['alerts' => $alerts], 'Budget alerts loaded');
    }

    public function acknowledgeBudgetAlert(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $id = trim((string)($params['id'] ?? ''));
        $alert = HacosBudgetUsageService::acknowledgeBudgetAlert($this->db, $ctx, $id, $request);
        Response::success(['alert' => $alert], 'Budget alert acknowledged');
    }

    public function listUsageLogs(Request $request): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $data = HacosBudgetUsageService::listUsageLogs($this->db, $ctx, $request, [
            'department' => $request->query('department', ''),
            'ai_employee_id' => $request->query('ai_employee_id', ''),
            'provider_id' => $request->query('provider_id', ''),
            'model_id' => $request->query('model_id', ''),
            'status' => $request->query('status', ''),
            'date_from' => $request->query('date_from', ''),
            'date_to' => $request->query('date_to', ''),
            'page' => $request->query('page', 1),
            'limit' => $request->query('limit', 30),
        ]);
        Response::success($data, 'AI usage ledger loaded');
    }

    public function reconcileUsageCost(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $id = trim((string)($params['id'] ?? ''));
        $log = HacosBudgetUsageService::reconcileActualUsageCost($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['usage_log' => $log], 'Usage actual cost reconciled');
    }

    public function performanceMetrics(Request $request): void
    {
        $ctx = $this->boot($request, 'budgets_usage');
        $data = HacosBudgetUsageService::getPerformanceMetrics($this->db, $ctx, $request, [
            'department' => $request->query('department', ''),
            'ai_employee_id' => $request->query('ai_employee_id', ''),
            'provider_id' => $request->query('provider_id', ''),
            'model_id' => $request->query('model_id', ''),
            'date_from' => $request->query('date_from', ''),
            'date_to' => $request->query('date_to', ''),
        ]);
        Response::success($data, 'AI performance analytics loaded');
    }
}
