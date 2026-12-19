<?php
/**
 * @file HacosCredentialAccessController.php
 * HACOS Phase AC-3 — CEO-Controlled Credential Access, Temporary Grants & MR CRIS Authority API.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosCredentialAccessService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;
use HambakTech\Services\Hacos\HacosSecretReferenceService;

class HacosCredentialAccessController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /** GET /api/v1/hacos/identity/credentials/overview */
    public function overview(Request $request): void
    {
        $ctx = $this->resolveContext($request);
        $data = HacosCredentialAccessService::getOverview($this->db, $ctx, $request);
        Response::success($data, 'Credential access governance overview loaded');
    }

    /** GET /api/v1/hacos/identity/credentials/references */
    public function references(Request $request): void
    {
        $ctx = $this->resolveContext($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $this->db, $request);
        $category = $request->query('category', '');
        $refs = HacosSecretReferenceService::getCatalogMetadata($category !== '' ? $category : null);
        Response::success(['references' => $refs], 'Secret reference metadata loaded (values withheld)');
    }

    /** POST /api/v1/hacos/identity/credentials/requests */
    public function createRequest(Request $request): void
    {
        $ctx = $this->resolveContext($request);
        $created = HacosCredentialAccessService::createRequest($this->db, $ctx, $request->getBody(), $request);
        Response::success(['request' => $created], 'Credential access request submitted for CEO review', 201);
    }

    /** POST /api/v1/hacos/identity/credentials/requests/:id/decide (CEO-only) */
    public function decideRequest(Request $request, array $params): void
    {
        $ctx = $this->resolveContext($request);
        $id = trim((string)($params['id'] ?? ''));
        $result = HacosCredentialAccessService::decideRequest($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($result, 'CEO decision recorded for credential access request');
    }

    /** POST /api/v1/hacos/identity/credentials/grants (CEO-only) */
    public function assignGrant(Request $request): void
    {
        $ctx = $this->resolveContext($request);
        $grant = HacosCredentialAccessService::assignGrant($this->db, $ctx, $request->getBody(), $request);
        Response::success(['grant' => $grant], 'Temporary scoped credential grant assigned', 201);
    }

    /** POST /api/v1/hacos/identity/credentials/grants/:id/revoke (CEO-only) */
    public function revokeGrant(Request $request, array $params): void
    {
        $ctx = $this->resolveContext($request);
        $id = trim((string)($params['id'] ?? ''));
        $grant = HacosCredentialAccessService::revokeGrant($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['grant' => $grant], 'Credential grant revoked immediately');
    }

    /** POST /api/v1/hacos/identity/credentials/execute */
    public function execute(Request $request): void
    {
        $ctx = $this->resolveContext($request);
        $result = HacosCredentialAccessService::executeApprovedOperation($this->db, $ctx, $request->getBody(), $request);
        Response::success($result, 'Approved credential-backed operation completed (no raw secrets returned)');
    }

    /** GET /api/v1/hacos/identity/credentials/history */
    public function history(Request $request): void
    {
        $ctx = $this->resolveContext($request);
        $limit = max(1, min(300, (int)$request->query('limit', 120)));
        $rows = HacosCredentialAccessService::listHistory($this->db, $ctx, $request, $limit);
        Response::success(['history' => $rows], 'Secret-free credential usage history loaded');
    }

    /** @return array<string, mixed> */
    private function resolveContext(Request $request): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'identity', $request, false);
        return $ctx;
    }
}
