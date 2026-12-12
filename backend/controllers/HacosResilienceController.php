<?php
/**
 * @file HacosResilienceController.php
 * HACOS Phase V — Performance, Reliability & Resilience REST Controller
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
use HambakTech\Services\Hacos\HacosResilienceService;

class HacosResilienceController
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
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, 'performance_resilience', $request, false);
        return $ctx;
    }

    public function overview(Request $request): void
    {
        $ctx = $this->boot($request);
        Response::success(
            HacosResilienceService::getOverview($this->db, $ctx, $request),
            'Performance & resilience telemetry loaded'
        );
    }

    public function updatePolicies(Request $request): void
    {
        $ctx = $this->boot($request);
        $policies = HacosResilienceService::updatePolicies($this->db, $ctx, $request->getBody(), $request);
        Response::success(['policies' => $policies], 'Resilience policies updated');
    }

    public function transitionCircuitBreaker(Request $request, array $params): void
    {
        $ctx = $this->boot($request);
        $providerId = trim((string)($params['providerId'] ?? ''));
        $provider = HacosResilienceService::transitionCircuitBreaker($this->db, $ctx, $providerId, $request->getBody(), $request);
        Response::success(['circuit_breaker' => $provider], 'Circuit breaker state transitioned');
    }

    public function runDrill(Request $request): void
    {
        $ctx = $this->boot($request);
        $drill = HacosResilienceService::runResilienceDrill($this->db, $ctx, $request->getBody(), $request);
        Response::success(['drill' => $drill], 'Resilience drill executed', 201);
    }

    public function recordBenchmark(Request $request): void
    {
        $ctx = $this->boot($request);
        $benchmark = HacosResilienceService::recordBenchmark($this->db, $ctx, $request->getBody(), $request);
        Response::success(['benchmark' => $benchmark], 'Performance benchmark recorded', 201);
    }
}
