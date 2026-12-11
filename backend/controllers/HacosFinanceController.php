<?php
/**
 * @file HacosFinanceController.php
 * HACOS Phase N — Finance & Reconciliation Governance Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFinanceService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosFinanceController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'finance_recon', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(HacosFinanceService::getOverview($this->db, $ctx, $request), 'Finance & reconciliation governance overview loaded');
    }

    public function runReconciliation(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosFinanceService::runReconciliation($this->db, $ctx, $request);
        Response::success($res, 'Authoritative financial reconciliation completed');
    }

    public function linkTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosFinanceService::linkDiscrepancyToTask($this->db, $ctx, $id, $request);
        Response::success($res, 'Discrepancy linked to Finance task');
    }

    public function proposeCorrection(Request $request): void
    {
        $ctx = $this->boot($request);
        $prop = HacosFinanceService::createCorrectionProposal($this->db, $ctx, $request->getBody(), $request);
        Response::success(['proposal' => $prop], 'Finance correction proposal submitted to governance approvals', 201);
    }

    public function generateBrief(Request $request): void
    {
        $ctx = $this->boot($request);
        $brief = HacosFinanceService::generateAuditBrief($this->db, $ctx, $request->getBody(), $request);
        Response::success(['brief' => $brief], 'Finance audit brief generated', 201);
    }
}
