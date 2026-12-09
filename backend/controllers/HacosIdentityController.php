<?php
/**
 * @file HacosIdentityController.php
 * HACOS Phase D — Identity, CEO Governance, Role & Permission Control, Session Security Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosIdentityService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosIdentityController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * GET /api/v1/hacos/identity/directory
     */
    public function directory(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $this->db, $request);

        $data = HacosIdentityService::getDirectory($this->db, $ctx, $request, [
            'q' => $request->query('q', ''),
            'department' => $request->query('department', ''),
            'country' => $request->query('country', ''),
            'role' => $request->query('role', ''),
        ]);

        Response::success($data, 'HACOS identity and access directory loaded');
    }

    /**
     * GET /api/v1/hacos/identity/users/:id
     */
    public function inspectUser(Request $request, array $params): void
    {
        $ctx = $this->resolveIdentityContext($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $this->db, $request);

        $targetUserId = trim((string)($params['id'] ?? ''));
        $data = HacosIdentityService::inspectUserIdentity($this->db, $ctx, $targetUserId, $request);
        Response::success($data, 'Employee effective access profile loaded');
    }

    /**
     * POST /api/v1/hacos/identity/ceo/appoint (Primary SuperAdmin CEO-only)
     */
    public function appointCeo(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $appointment = HacosIdentityService::appointCeo($this->db, $ctx, $request->getBody(), $request);
        Response::success(['appointment' => $appointment], 'CEO appointment recorded and target sessions rotated', 201);
    }

    /**
     * DELETE /api/v1/hacos/identity/ceo/:id (Primary SuperAdmin CEO-only)
     */
    public function revokeCeo(Request $request, array $params): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $id = trim((string)($params['id'] ?? ''));
        HacosIdentityService::revokeCeoAppointment($this->db, $ctx, $id, $request);
        Response::success(['revoked_id' => $id], 'CEO appointment revoked and sessions terminated');
    }

    /**
     * POST /api/v1/hacos/identity/roles
     */
    public function assignRole(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $assignment = HacosIdentityService::assignRole($this->db, $ctx, $request->getBody(), $request);
        Response::success(['assignment' => $assignment], 'Scoped governance role assigned', 201);
    }

    /**
     * DELETE /api/v1/hacos/identity/roles/:id
     */
    public function revokeRole(Request $request, array $params): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $id = trim((string)($params['id'] ?? ''));
        HacosIdentityService::revokeRole($this->db, $ctx, $id, $request);
        Response::success(['revoked_id' => $id], 'Scoped role assignment revoked');
    }

    /**
     * POST /api/v1/hacos/identity/permissions
     */
    public function setPermissionOverride(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $override = HacosIdentityService::setPermissionOverride($this->db, $ctx, $request->getBody(), $request);
        Response::success(['override' => $override], 'Permission override saved and active sessions rotated', 201);
    }

    /**
     * DELETE /api/v1/hacos/identity/permissions/:id
     */
    public function revokePermissionOverride(Request $request, array $params): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $id = trim((string)($params['id'] ?? ''));
        HacosIdentityService::revokePermissionOverride($this->db, $ctx, $id, $request);
        Response::success(['revoked_id' => $id], 'Permission override revoked');
    }

    /**
     * POST /api/v1/hacos/identity/ai-identities (CEO-only non-login registry boundary)
     */
    public function registerAiIdentity(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $ai = HacosIdentityService::registerAiIdentity($this->db, $ctx, $request->getBody(), $request);
        Response::success(['ai_identity' => $ai], 'Non-interactive AI identity placeholder registered (login permanently blocked)', 201);
    }

    /**
     * GET /api/v1/hacos/identity/sessions
     */
    public function sessions(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $data = HacosIdentityService::listSessions($this->db, $ctx, $request, [
            'user_id' => $request->query('user_id', ''),
        ]);
        Response::success($data, 'Active console sessions and policies loaded');
    }

    /**
     * DELETE /api/v1/hacos/identity/sessions/:id
     */
    public function revokeSession(Request $request, array $params): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $id = trim((string)($params['id'] ?? ''));
        HacosIdentityService::revokeSession($this->db, $ctx, $id, $request);
        Response::success(['revoked_session_id' => $id], 'Console session revoked immediately');
    }

    /**
     * POST /api/v1/hacos/identity/users/:id/revoke-sessions
     */
    public function revokeUserSessions(Request $request, array $params): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $id = trim((string)($params['id'] ?? ''));
        HacosIdentityService::revokeUserSessions($this->db, $ctx, $id, $request);
        Response::success(['user_id' => $id], 'All active sessions revoked and token version rotated');
    }

    /**
     * PUT /api/v1/hacos/identity/session-policy (CEO-only)
     */
    public function updateSessionPolicy(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        $policy = HacosIdentityService::updateSessionPolicy($this->db, $ctx, $request->getBody(), $request);
        Response::success(['policy' => $policy], 'HACOS session security policy updated');
    }

    /**
     * GET /api/v1/hacos/identity/history
     */
    public function history(Request $request): void
    {
        $ctx = $this->resolveIdentityContext($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $this->db, $request);

        $limit = max(1, min(200, (int)$request->query('limit', 80)));
        $userId = trim((string)$request->query('user_id', ''));
        $events = HacosIdentityService::listPermissionHistory(
            $this->db,
            $ctx,
            $limit,
            $userId !== '' ? $userId : null
        );

        Response::success(['history' => $events], 'Immutable identity and permission change history loaded');
    }

    /**
     * @return array<string, mixed>
     */
    private function resolveIdentityContext(Request $request): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'identity', $request, false);
        return $ctx;
    }
}
