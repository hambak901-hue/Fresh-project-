<?php
/**
 * @file HacosCustomerServiceController.php
 * HACOS Phase M — Customer Service Intelligence Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosCustomerServiceIntelligenceService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosCustomerServiceController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'customer_service', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(HacosCustomerServiceIntelligenceService::getOverview($this->db, $ctx, $request), 'Customer Service intelligence loaded');
    }

    public function ticketContext(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosCustomerServiceIntelligenceService::getTicketContext($this->db, $ctx, $id, $request);
        Response::success($res, 'Support ticket context loaded');
    }

    public function triage(Request $request): void
    {
        $ctx = $this->boot($request);
        $analysis = HacosCustomerServiceIntelligenceService::triageTicket($this->db, $ctx, $request->getBody(), $request);
        Response::success(['analysis' => $analysis], 'Ticket triaged with grounded KB citations', 201);
    }

    public function createDraft(Request $request): void
    {
        $ctx = $this->boot($request);
        $draft = HacosCustomerServiceIntelligenceService::createReplyDraft($this->db, $ctx, $request->getBody(), $request);
        Response::success(['reply_draft' => $draft], 'Human-review CS reply draft created', 201);
    }

    public function editDraft(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $draft = HacosCustomerServiceIntelligenceService::editReplyDraft($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['reply_draft' => $draft], 'CS reply draft updated');
    }

    public function approveDraft(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $draft = HacosCustomerServiceIntelligenceService::approveReplyDraft($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['reply_draft' => $draft], 'CS reply draft reviewed');
    }

    public function escalate(Request $request): void
    {
        $ctx = $this->boot($request);
        $esc = HacosCustomerServiceIntelligenceService::escalateTicket($this->db, $ctx, $request->getBody(), $request);
        Response::success(['escalation' => $esc], 'Ticket escalated with linked alert', 201);
    }

    public function updateEscalation(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $esc = HacosCustomerServiceIntelligenceService::updateEscalation($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['escalation' => $esc], 'CS escalation updated');
    }
}
