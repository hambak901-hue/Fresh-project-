<?php
/**
 * @file HacosOperationsController.php
 * HACOS Phase X — Production Operations & Continuous Improvement REST Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosOperationsService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosOperationsController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'operations_ops', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(
            HacosOperationsService::getOverview($this->db, $ctx, $request),
            'Operations & continuous improvement overview loaded'
        );
    }

    public function saveIncident(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $incident = HacosOperationsService::saveIncident($this->db, $ctx, $request->getBody(), $id, $request);
        Response::success(['incident' => $incident], $id ? 'Incident updated' : 'Incident created', $id ? 200 : 201);
    }

    public function createPostmortem(Request $request): void
    {
        $ctx = $this->boot($request);
        $pm = HacosOperationsService::createPostmortem($this->db, $ctx, $request->getBody(), $request);
        Response::success(['postmortem' => $pm], 'Postmortem published', 201);
    }

    public function createChange(Request $request): void
    {
        $ctx = $this->boot($request);
        $change = HacosOperationsService::createChangeRecord($this->db, $ctx, $request->getBody(), $request);
        Response::success(['change' => $change], 'Change record created', 201);
    }

    public function transitionChange(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $change = HacosOperationsService::transitionChangeRecord($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['change' => $change], 'Change record transitioned');
    }

    public function saveRelease(Request $request): void
    {
        $ctx = $this->boot($request);
        $release = HacosOperationsService::saveReleaseRecord($this->db, $ctx, $request->getBody(), $request);
        Response::success(['release' => $release], 'Release record saved', 201);
    }

    public function saveReview(Request $request): void
    {
        $ctx = $this->boot($request);
        $review = HacosOperationsService::saveOrCompletePeriodicReview($this->db, $ctx, $request->getBody(), null, $request);
        Response::success(['periodic_review' => $review], 'Periodic review scheduled', 201);
    }

    public function completeReview(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $id = trim((string)($params['id'] ?? ''));
        $review = HacosOperationsService::saveOrCompletePeriodicReview($this->db, $ctx, $request->getBody(), $id, $request);
        Response::success(['periodic_review' => $review], 'Periodic review completed');
    }
}
