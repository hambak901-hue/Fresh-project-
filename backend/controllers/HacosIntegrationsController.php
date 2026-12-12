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
use HambakTech\Services\Hacos\HacosOutboundProviderService;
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

    // ---- PHASE P: OUTBOUND EXTERNAL PROVIDER INTEGRATIONS ----

    public function outboundOverview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(HacosOutboundProviderService::getOverview($this->db, $ctx, $request), 'Outbound provider integrations overview loaded');
    }

    public function saveOutboundProvider(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $key = isset($params['key']) ? trim((string)$params['key']) : null;
        $res = HacosOutboundProviderService::saveProvider($this->db, $ctx, $request->getBody(), $request, $key);
        $code = !empty($res['approval_required']) || $key === null ? 201 : 200;
        Response::success($res, !empty($res['approval_required']) ? 'Governance approval required before production/ceiling change' : 'Outbound provider saved', $code);
    }

    public function rotateOutboundCredentials(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $key = trim((string)($params['key'] ?? ''));
        $provider = HacosOutboundProviderService::rotateCredentials($this->db, $ctx, $key, $request->getBody(), $request);
        Response::success(['provider' => $provider], 'Outbound provider credentials rotated');
    }

    public function revokeOutboundCredentials(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $key = trim((string)($params['key'] ?? ''));
        $provider = HacosOutboundProviderService::revokeCredentials($this->db, $ctx, $key, $request->getBody(), $request);
        Response::success(['provider' => $provider], 'Outbound provider credentials revoked and paused');
    }

    public function testOutboundProviderHealth(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $key = trim((string)($params['key'] ?? ''));
        $res = HacosOutboundProviderService::testProviderHealth($this->db, $ctx, $key, $request);
        Response::success($res, 'Outbound provider health probe completed');
    }

    public function resetOutboundCircuit(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $key = trim((string)($params['key'] ?? ''));
        $provider = HacosOutboundProviderService::resetCircuitBreaker($this->db, $ctx, $key, $request);
        Response::success(['provider' => $provider], 'Outbound provider circuit breaker reset');
    }

    public function saveOutboundRoute(Request $request): void
    {
        $ctx = $this->boot($request);
        $route = HacosOutboundProviderService::saveRoute($this->db, $ctx, $request->getBody(), $request);
        Response::success(['route' => $route], 'Service-to-provider route saved');
    }

    public function executeOutbound(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosOutboundProviderService::executeOutbound($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Outbound provider dispatch processed');
    }
}
