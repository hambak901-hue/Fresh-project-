<?php
/**
 * @file HacosSecurityComplianceController.php
 * HACOS Phase U — Security, Privacy & Compliance REST Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;
use HambakTech\Services\Hacos\HacosSecurityComplianceService;

class HacosSecurityComplianceController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'security_compliance', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(
            HacosSecurityComplianceService::getOverview($this->db, $ctx, $request),
            'Security, privacy & compliance posture loaded'
        );
    }

    public function sanitizeScan(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosSecurityComplianceService::runSanitizeScan($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Security/DLP payload scan completed');
    }

    public function savePrivacyFlow(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $flow = HacosSecurityComplianceService::savePrivacyFlow($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['privacy_flow' => $flow], 'Privacy data flow saved', $id ? 200 : 201);
    }

    public function saveComplianceEvidence(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $evd = HacosSecurityComplianceService::saveComplianceEvidence($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['compliance_evidence' => $evd], 'Compliance evidence saved', $id ? 200 : 201);
    }

    public function createAccessReview(Request $request): void
    {
        $ctx = $this->boot($request);
        $rev = HacosSecurityComplianceService::createAccessReview($this->db, $ctx, $request->getBody(), $request);
        Response::success(['access_review' => $rev], 'Access review recorded', 201);
    }

    public function dsarExport(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosSecurityComplianceService::exportDsarSubject($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Secret-stripped DSAR export generated', 201);
    }

    public function createRetentionRequest(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosSecurityComplianceService::createRetentionRequest($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Governance retention request queued for approval', 201);
    }

    public function resolveSecurityEvent(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $ev = HacosSecurityComplianceService::resolveSecurityEvent($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['security_event' => $ev], 'Security event updated');
    }

    public function verifyAuditLedger(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosSecurityComplianceService::verifyAuditLedgerReport($this->db, $ctx, $request);
        Response::success($res, 'Audit ledger verification completed (read-only)');
    }

    public function runAuditSelfTest(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosSecurityComplianceService::runSyntheticAuditSelfTest($this->db, $ctx, $request);
        Response::success($res, 'Isolated synthetic audit tamper self-test completed');
    }

    public function verifyControls(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosSecurityComplianceService::runControlVerificationSuite($this->db, $ctx, $request);
        Response::success($res, 'Evidence-based security control verification completed');
    }
}
