<?php
/**
 * @file PublicApiGatewayController.php
 * HACOS Phase Q — Inbound Public API Gateway Consumer & Admin Governance Controller.
 *
 * Consumer routes under `/api/v1/public/*` NEVER call Auth::requireAuth() (human session JWTs)
 * and rely strictly on `HacosPublicApiService::dispatchPublicRequest()` consumer API keys.
 * Admin governance routes under `/api/v1/hacos/public-gateway/*` enforce HACOS RBAC.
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
use HambakTech\Services\Hacos\HacosPublicApiService;

class PublicApiGatewayController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function bootAdmin(Request $request): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'commercial_admin', $request, false);
        return $ctx;
    }

    // ---- CONSUMER GATEWAY ENTRYPOINTS (/api/v1/public/*) ----

    public function publicHealth(Request $request): void
    {
        $health = HacosPublicApiService::getPublicHealth($this->db, $request);
        Response::json($health['body'], 200, $health['headers']);
    }

    public function handlePublicDispatch(Request $request): void
    {
        HacosPublicApiService::dispatchPublicRequest($this->db, $request);
    }

    // ---- ADMIN GOVERNANCE ENDPOINTS (/api/v1/hacos/public-gateway/*) ----

    public function adminOverview(Request $request): void
    {
        $ctx = $this->bootAdmin($request);
        $data = HacosPublicApiService::getAdminOverview($this->db, $ctx, $request);
        Response::success($data, 'Public API Gateway administration workspace loaded');
    }

    public function savePublicApp(Request $request, array $params = []): void
    {
        $ctx = $this->bootAdmin($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $app = HacosPublicApiService::savePublicApp($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['app' => $app], $id ? 'Public API application updated' : 'Public API application created', $id ? 200 : 201);
    }

    public function updateEndpoint(Request $request, array $params): void
    {
        $ctx = $this->bootAdmin($request);
        $endpointKey = trim((string)($params['key'] ?? ''));
        $ep = HacosPublicApiService::updateEndpointConfig($this->db, $ctx, $endpointKey, $request->getBody(), $request);
        Response::success(['endpoint' => $ep], 'Public API endpoint configuration updated');
    }

    public function issueOrRotateKey(Request $request, array $params): void
    {
        $ctx = $this->bootAdmin($request);
        $accountId = trim((string)($params['id'] ?? ''));
        $res = HacosPublicApiService::issueOrRotateKey($this->db, $ctx, $accountId, $request->getBody(), $request);
        Response::success($res, 'Public API consumer key issued', 201);
    }
}
