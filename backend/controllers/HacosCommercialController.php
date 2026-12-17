<?php
/**
 * @file HacosCommercialController.php
 * HACOS Phase F/G — Commercial AI Administration, Catalogue Sync, Cost Snapshots,
 * Staff Model Assignment Workflow, Commercial Pricing & Customer API Safeguard REST Controller.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosCommercialService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;

class HacosCommercialController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'commercial_admin', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        $data = HacosCommercialService::getOverview($this->db, $ctx, $request);
        Response::success($data, 'HACOS commercial administration workspace loaded');
    }

    public function updateAuthorizations(Request $request): void
    {
        $ctx = $this->boot($request);
        $gate = HacosCommercialService::updateAuthorizations($this->db, $ctx, $request->getBody(), $request);
        $prereqs = HacosCommercialService::evaluateCommercialPrerequisites($this->db, $gate);
        Response::success([
            'authorizations' => $gate,
            'prerequisites' => $prereqs,
        ], 'Commercial authorization safeguard policy updated');
    }

    public function syncProviderCatalogue(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $providerId = trim((string)($params['id'] ?? ''));
        $res = HacosCommercialService::syncProviderCatalogue($this->db, $ctx, $providerId, $request->getBody(), $request);
        Response::success($res, $res['message'] ?? 'Provider catalogue sync completed');
    }

    public function discoverProviderModels(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $providerId = trim((string)($params['id'] ?? ''));
        $res = HacosCommercialService::discoverProviderModels($this->db, $ctx, $providerId, $request->getBody(), $request);
        Response::success($res, $res['message'] ?? 'Provider models discovered');
    }

    public function listModelCostSnapshots(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $modelId = trim((string)($params['id'] ?? ''));
        $res = HacosCommercialService::listModelCostSnapshots($this->db, $ctx, $modelId, $request);
        Response::success($res, 'Provider cost snapshot history loaded');
    }

    public function recordCostSnapshot(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $modelId = trim((string)($params['id'] ?? ''));
        $snap = HacosCommercialService::recordCostSnapshot($this->db, $ctx, $modelId, $request->getBody(), $request);
        Response::success(['snapshot' => $snap], 'Provider cost snapshot recorded', 201);
    }

    public function saveStaffAssignment(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $assignment = HacosCommercialService::saveStaffAssignment($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['assignment' => $assignment], $id ? 'Staff model assignment updated' : 'Staff model assignment created', $id ? 200 : 201);
    }

    public function saveService(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $service = HacosCommercialService::saveCommercialService($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['service' => $service], $id ? 'Commercial service updated' : 'Commercial service created', $id ? 200 : 201);
    }

    public function saveCustomerOverride(Request $request): void
    {
        $ctx = $this->boot($request);
        $override = HacosCommercialService::saveCustomerOverride($this->db, $ctx, $request->getBody(), $request);
        Response::success(['override' => $override], 'Customer pricing override saved');
    }

    public function saveApiAccount(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $account = HacosCommercialService::saveApiAccount($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['api_account' => $account], $id ? 'Customer API account updated' : 'Customer API account provisioned', $id ? 200 : 201);
    }

    public function issueApiKey(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $accountId = trim((string)($params['id'] ?? ''));
        $res = HacosCommercialService::issueApiKey($this->db, $ctx, $accountId, $request->getBody(), $request);
        Response::success($res, 'Hashed customer API key issued', 201);
    }

    public function revokeApiKey(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $keyId = trim((string)($params['id'] ?? ''));
        $res = HacosCommercialService::revokeApiKey($this->db, $ctx, $keyId, $request);
        Response::success($res, 'Customer API key revoked');
    }

    public function executeUsage(Request $request): void
    {
        $ctx = $this->boot($request);
        $res = HacosCommercialService::executeCustomerUsage($this->db, $ctx, $request->getBody(), $request);
        Response::success($res, 'Commercial API usage evaluated');
    }
}
