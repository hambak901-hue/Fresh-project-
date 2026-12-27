<?php
/**
 * @file HacosProviderDocIntakeController.php
 * REST controller for CEO-submitted Provider & API Documentation Intake.
 * Strictly RBAC-guarded; matches HacosKnowledgeController conventions.
 * Production activation & staging approval require CEO / Super Admin authority.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;
use HambakTech\Services\Hacos\HacosProviderDocIntakeService;
use Throwable;

class HacosProviderDocIntakeController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    /**
     * @return array<string, mixed>
     */
    private function boot(Request $request): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        return HacosPermissionService::resolveActorContext($this->db, $user, $request);
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.view', $this->db, $request);
        Response::success(HacosProviderDocIntakeService::getOverview($this->db), 'Provider doc intake overview loaded');
    }

    public function listIntakes(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.view', $this->db, $request);
        $status = trim((string)($request->query('status', ''))) ?: null;
        $limit = (int)$request->query('limit', 50);
        Response::success(
            ['intakes' => HacosProviderDocIntakeService::listIntakes($this->db, $status, $limit)],
            'Provider documentation intakes loaded'
        );
    }

    public function createIntake(Request $request): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $this->db, $request);
        try {
            $payload = $request->getBody() ?: [];
            $apiRoot = defined('HAMBAKTECH_ROOT') ? HAMBAKTECH_ROOT : dirname(__DIR__);
            $res = HacosProviderDocIntakeService::submitIntake($this->db, $ctx, $payload, $request, $apiRoot);
            $status = !empty($res['duplicate_document']) ? 200 : 201;
            Response::success($res, 'Provider documentation processed deterministically', $status);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Response::error('Provider documentation intake failed: ' . mb_substr($e->getMessage(), 0, 180), 500);
        }
    }

    public function getDetail(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.view', $this->db, $request);
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosProviderDocIntakeService::getIntakeDetail($this->db, $id);
        if (!$detail) {
            Response::notFound('Provider documentation intake not found.');
        }
        Response::success(['intake' => $detail], 'Provider documentation intake detail loaded');
    }

    public function createDevTask(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.developer.execute', $this->db, $request, 'DEV');
        $id = trim((string)($params['id'] ?? ''));
        try {
            Response::success(HacosProviderDocIntakeService::assignDevTask($this->db, $id, $ctx), 'DEV integration task processed');
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }
    }

    public function approve(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $role = strtolower((string)($ctx['user']['role'] ?? ''));
        if (empty($ctx['is_ceo']) && !in_array($role, ['superadmin', 'super_admin'], true)) {
            Response::error('Only the CEO / Super Admin can approve provider integration staging.', 403);
        }
        $id = trim((string)($params['id'] ?? ''));
        try {
            $body = $request->getBody() ?: [];
            $decision = strtolower(trim((string)($body['decision'] ?? 'approve')));
            $notes = trim((string)($body['notes'] ?? ''));
            Response::success(
                HacosProviderDocIntakeService::approveForStaging($this->db, $id, $ctx, $decision, $notes),
                'CEO staging approval decision recorded'
            );
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }
    }

    public function publishKb(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.knowledge.manage', $this->db, $request);
        $id = trim((string)($params['id'] ?? ''));
        try {
            Response::success(
                HacosProviderDocIntakeService::publishSummaryToKnowledgeBase($this->db, $id, $ctx),
                'Provider intake summary published to Knowledge Base for approval'
            );
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 404);
        }
    }
}
