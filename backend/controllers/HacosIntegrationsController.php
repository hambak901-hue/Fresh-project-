<?php
/**
 * @file HacosIntegrationsController.php
 * HACOS Phase L — Business Integration Adapters Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosBusinessIntegrationService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosIntegrationsController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'business_integrations', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(HacosBusinessIntegrationService::getOverview($this->db, $ctx, $request), 'Business integration adapters overview loaded');
    }

    public function toggleAdapter(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $key = trim((string)($params['key'] ?? ''));
        $adapter = HacosBusinessIntegrationService::toggleAdapter($this->db, $ctx, $key, $request->getBody(), $request);
        Response::success(['adapter' => $adapter], 'Adapter configuration updated');
    }

    public function captureSnapshot(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $key = trim((string)($params['key'] ?? ''));
        $snap = HacosBusinessIntegrationService::captureSnapshot($this->db, $ctx, $key, $request);
        Response::success(['snapshot' => $snap], 'Live domain snapshot captured', 201);
    }

    public function proposeAction(Request $request): void
    {
        $ctx = $this->boot($request);
        $proposal = HacosBusinessIntegrationService::proposeAction($this->db, $ctx, $request->getBody(), $request);
        Response::success(['proposal' => $proposal], 'Approval-gated business action proposed', 201);
    }
}
