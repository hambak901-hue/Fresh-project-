<?php
/**
 * @file HacosScaleMultiTenantController.php
 * HACOS Phase Y — Scale, Multi-Tenant, Multi-Country, Multi-Currency & Mobile Readiness REST Controller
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
use HambakTech\Services\Hacos\HacosScaleMultiTenantService;

class HacosScaleMultiTenantController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'scale_multitenancy', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(
            HacosScaleMultiTenantService::getOverview($this->db, $ctx, $request),
            'Multi-tenant & scale readiness overview loaded'
        );
    }

    public function saveTenant(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $tenant = HacosScaleMultiTenantService::saveTenant($this->db, $ctx, $request->getBody(), $id, $request);
        Response::success(['tenant' => $tenant], $id ? 'Tenant updated' : 'Tenant created', $id ? 200 : 201);
    }

    public function assignMembership(Request $request): void
    {
        $ctx = $this->boot($request);
        $membership = HacosScaleMultiTenantService::assignTenantMembership($this->db, $ctx, $request->getBody(), $request);
        Response::success(['membership' => $membership], 'Tenant membership saved', 201);
    }

    public function saveCountry(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $code = isset($params['code']) ? trim((string)$params['code']) : null;
        $country = HacosScaleMultiTenantService::saveCountry($this->db, $ctx, $request->getBody(), $code, $request);
        Response::success(['country' => $country], $code ? 'Country config updated' : 'Country config created', $code ? 200 : 201);
    }

    public function savePricing(Request $request): void
    {
        $ctx = $this->boot($request);
        $pricing = HacosScaleMultiTenantService::saveTenantCountryPricing($this->db, $ctx, $request->getBody(), $request);
        Response::success(['pricing' => $pricing], 'Tenant country pricing version saved', 201);
    }

    public function saveContract(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request);
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $contract = HacosScaleMultiTenantService::saveIntegrationContract($this->db, $ctx, $request->getBody(), $id, $request);
        Response::success(['contract' => $contract], $id ? 'Integration contract updated' : 'Integration contract created', $id ? 200 : 201);
    }

    public function mobileBootstrap(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $payload = HacosScaleMultiTenantService::getMobileBootstrap($this->db, $user, $request);
        Response::success($payload, 'Mobile v1 bootstrap resolved');
    }

    public function registerMobileDevice(Request $request): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $device = HacosScaleMultiTenantService::registerMobileDevice($this->db, $user, $request->getBody(), $request);
        Response::success(['device' => $device], 'Mobile device registered', 201);
    }

    public function revokeMobileDevice(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $id = trim((string)($params['id'] ?? ''));
        $device = HacosScaleMultiTenantService::revokeMobileDevice($this->db, $user, $id, $request);
        Response::success(['device' => $device], 'Mobile device revoked');
    }
}
