<?php
/**
 * @file HacosApiOpsController.php
 * Controller for HACOS Phase 5A — Developer Pricing, Outbound Webhooks,
 * AI-Operated API Operations Dashboard & Developer Support Incidents.
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\HacosApiOpsService;
use HambakTech\Services\Hacos\HacosDeveloperPricingService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;
use HambakTech\Services\Hacos\HacosWebhookService;

class HacosApiOpsController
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
        return HacosPermissionService::resolveActorContext($this->db, $user, $request);
    }

    // ---- ADMIN: AI API OPERATIONS & INCIDENTS ----

    public function dashboardOverview(Request $request): void
    {
        $ctx = $this->bootAdmin($request);
        $data = HacosApiOpsService::getDashboardOverview($this->db, $ctx, $request);
        Response::success($data, 'AI API Operations dashboard loaded');
    }

    public function runScan(Request $request): void
    {
        $ctx = $this->bootAdmin($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.command_centre.manage', $this->db, $request);
        $res = HacosApiOpsService::runAutomatedErrorScan($this->db, $ctx, $request);
        Response::success($res, 'Automated API error scan completed');
    }

    public function getIncident(Request $request, array $params): void
    {
        $ctx = $this->bootAdmin($request);
        HacosPermissionService::requirePermission($ctx, 'hacos.command_centre.view', $this->db, $request);
        $inc = HacosApiOpsService::getIncidentWithEvents($this->db, (string)($params['id'] ?? ''));
        if (!$inc) {
            Response::notFound('API incident not found.');
        }
        Response::success(['incident' => $inc], 'API incident loaded');
    }

    public function executeRepair(Request $request, array $params): void
    {
        $ctx = $this->bootAdmin($request);
        $res = HacosApiOpsService::executeControlledRepair($this->db, $ctx, (string)($params['id'] ?? ''), $request->getBody(), $request);
        if (!empty($res['blocked'])) {
            Response::json(['success' => false, ...$res], 403);
        }
        Response::success($res, (string)($res['message'] ?? 'Repair completed'));
    }

    // ---- ADMIN: SEPARATE DEVELOPER API PRICING ----

    public function listDeveloperPricing(Request $request): void
    {
        $ctx = $this->bootAdmin($request);
        $data = HacosDeveloperPricingService::listAdminPricing($this->db, $ctx, $request);
        Response::success($data, 'Developer API pricing loaded');
    }

    public function updateDeveloperPricing(Request $request, array $params): void
    {
        $ctx = $this->bootAdmin($request);
        $row = HacosDeveloperPricingService::updateDeveloperPricing($this->db, $ctx, (string)($params['id'] ?? ''), $request->getBody(), $request);
        Response::success(['pricing' => $row], 'Developer API pricing updated');
    }

    // ---- DEVELOPER PORTAL: WEBHOOKS & TENANT-ISOLATED INCIDENTS ----

    public function listMyWebhooks(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $hooks = HacosWebhookService::listWebhooksForUser($this->db, (string)$user['id']);
        $deliveries = HacosWebhookService::listDeliveriesForUser($this->db, (string)$user['id'], 40);
        Response::success(['webhooks' => $hooks, 'deliveries' => $deliveries, 'valid_events' => HacosWebhookService::VALID_EVENTS], 'Developer webhooks loaded');
    }

    public function createMyWebhook(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $res = HacosWebhookService::createWebhook($this->db, (string)$user['id'], $request->getBody());
        if ($res['status'] >= 400) {
            Response::error((string)$res['error'], (int)$res['status'], null, $res['code'] ?? null);
        }
        Response::success($res['data'], 'Webhook registered', 201);
    }

    public function updateMyWebhook(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $body = $request->getBody();
        $res = HacosWebhookService::updateWebhookStatus($this->db, (string)$user['id'], (string)($params['id'] ?? ''), (string)($body['status'] ?? 'paused'));
        if ($res['status'] >= 400) {
            Response::error((string)$res['error'], (int)$res['status']);
        }
        Response::success($res['data'], 'Webhook updated');
    }

    public function retryMyWebhookDelivery(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $res = HacosWebhookService::retryDelivery($this->db, (string)($params['id'] ?? ''), (string)$user['id']);
        if (empty($res['ok'])) {
            Response::error((string)($res['error'] ?? 'Webhook retry failed.'), (int)($res['status'] ?? 502));
        }
        Response::success($res, 'Webhook delivery retried');
    }

    public function submitMyIncident(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $res = HacosApiOpsService::submitDeveloperSupportIncident($this->db, (string)$user['id'], $request->getBody());
        if ($res['status'] >= 400) {
            Response::error((string)$res['error'], (int)$res['status']);
        }
        Response::success($res['data'], 'Developer support incident logged', 201);
    }

    public function listMyIncidents(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $incidents = HacosApiOpsService::listIncidentsForDeveloper($this->db, (string)$user['id']);
        Response::success(['incidents' => $incidents], 'Developer incidents loaded');
    }
}
