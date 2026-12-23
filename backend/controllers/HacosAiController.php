<?php
/**
 * @file HacosAiController.php
 * HACOS Phase E — AI Employees, Providers, Models, Model Policies & Tool Registry Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\Hacos\AiProviderGateway;
use HambakTech\Services\Hacos\Adapters\AiAdapterRegistry;
use HambakTech\Services\Hacos\HacosAiEmployeeService;
use HambakTech\Services\Hacos\HacosAiProviderService;
use HambakTech\Services\Hacos\HacosFeatureFlagService;
use HambakTech\Services\Hacos\HacosFoundationService;
use HambakTech\Services\Hacos\HacosPermissionService;
use HambakTech\Services\Hacos\HacosToolRegistryService;

class HacosAiController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    private function boot(Request $request, string $subsection): array
    {
        $user = Auth::requireAuth($request);
        HacosFoundationService::ensureInitialized($this->db);
        $ctx = HacosPermissionService::resolveActorContext($this->db, $user, $request);
        HacosFeatureFlagService::assertSubsectionEnabled($this->db, $ctx, $subsection, $request, false);
        return $ctx;
    }

    // ---- AI EMPLOYEES ----

    public function listAiEmployees(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_employees');
        $data = HacosAiEmployeeService::listAiEmployees($this->db, $ctx, $request, [
            'q' => $request->query('q', ''),
            'department' => $request->query('department', ''),
            'status' => $request->query('status', ''),
            'page' => $request->query('page', 1),
            'limit' => $request->query('limit', 25),
        ]);
        Response::success($data, 'AI employees loaded');
    }

    public function getAiEmployeeDetail(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_employees');
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosAiEmployeeService::getAiEmployeeDetail($this->db, $ctx, $id, $request);
        Response::success($detail, 'AI employee detail loaded');
    }

    public function saveAiEmployee(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request, 'ai_employees');
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $emp = HacosAiEmployeeService::saveAiEmployee($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['ai_employee' => $emp], $id ? 'AI employee updated' : 'AI employee created', $id ? 200 : 201);
    }

    public function transitionAiEmployeeStatus(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_employees');
        $id = trim((string)($params['id'] ?? ''));
        $emp = HacosAiEmployeeService::transitionStatus($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['ai_employee' => $emp], 'AI employee lifecycle status updated');
    }

    public function setAiPermission(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_employees');
        $id = trim((string)($params['id'] ?? ''));
        $perms = HacosAiEmployeeService::setAiPermission($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['permissions' => $perms], 'AI employee permissions updated');
    }

    public function listTaskRuns(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_employees');
        $runs = HacosAiEmployeeService::listTaskRuns($this->db, $ctx, $request, [
            'ai_employee_id' => $request->query('ai_employee_id', ''),
            'department' => $request->query('department', ''),
            'status' => $request->query('status', ''),
            'limit' => $request->query('limit', 30),
        ]);
        Response::success(['task_runs' => $runs], 'AI task runs loaded');
    }

    public function runControlledTask(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_employees');
        $id = trim((string)($params['id'] ?? ''));
        $run = HacosAiEmployeeService::runControlledTask($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['task_run' => $run], 'Controlled AI task run executed', 201);
    }

    // ---- PROVIDERS, MODELS & DEPARTMENT POLICIES ----

    public function listProviders(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $providers = HacosAiProviderService::listProviders($this->db, $ctx, $request);
        Response::success(['providers' => $providers], 'AI providers loaded');
    }

    public function saveProvider(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $provider = HacosAiProviderService::saveProvider($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['provider' => $provider], $id ? 'AI provider updated' : 'AI provider created', $id ? 200 : 201);
    }

    public function testProviderHealth(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosAiProviderService::testProviderHealth($this->db, $ctx, $id, $request);
        Response::success($res, 'AI provider health check completed');
    }

    public function syncProviderModels(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosAiProviderService::syncProviderModels($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success($res, (string)($res['message'] ?? 'Provider model sync completed'));
    }

    public function listModels(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $result = HacosAiProviderService::listModelsPaginated($this->db, $ctx, $request, [
            'category' => $request->query('category', ''),
            'provider_id' => $request->query('provider_id', ''),
            'q' => $request->query('q', ''),
            'page' => $request->query('page', 1),
            'limit' => $request->query('limit', 50),
        ]);
        Response::success($result, 'AI models loaded');
    }

    public function saveModel(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $model = HacosAiProviderService::saveModel($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['model' => $model], $id ? 'AI model updated' : 'AI model created', $id ? 200 : 201);
    }

    public function testModelHealth(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosAiProviderService::testModelHealth($this->db, $ctx, $id, $request);
        Response::success($res, 'AI model health check completed');
    }

    public function getModelDetail(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = trim((string)($params['id'] ?? ''));
        $detail = HacosAiProviderService::getModelDetail($this->db, $ctx, $id, $request);
        Response::success($detail, 'AI model detail loaded');
    }

    public function verifyModelCapabilities(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = trim((string)($params['id'] ?? ''));
        $model = HacosAiProviderService::verifyModelCapabilities($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['model' => $model], 'AI model capabilities verified');
    }

    public function listRoutingRules(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $rules = HacosAiProviderService::listRoutingRules($this->db, $ctx, $request);
        Response::success(['routing_rules' => $rules], 'AI routing rules loaded');
    }

    public function saveRoutingRule(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $rule = HacosAiProviderService::saveRoutingRule($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['routing_rule' => $rule], $id ? 'AI routing rule updated' : 'AI routing rule created', $id ? 200 : 201);
    }

    public function deleteRoutingRule(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $id = trim((string)($params['id'] ?? ''));
        $res = HacosAiProviderService::deleteRoutingRule($this->db, $ctx, $id, $request);
        Response::success($res, 'AI routing rule deleted');
    }

    public function simulateRouting(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $plan = HacosAiProviderService::simulateRouting($this->db, $ctx, $request->getBody(), $request);
        Response::success($plan, 'Routing simulation completed');
    }

    public function listModelPolicies(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $policies = HacosAiProviderService::listDepartmentPolicies($this->db, $ctx, $request);
        Response::success(['policies' => $policies], 'Department model policies loaded');
    }

    public function saveModelPolicy(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        $policy = HacosAiProviderService::saveDepartmentPolicy($this->db, $ctx, $request->getBody(), $request);
        Response::success(['policy' => $policy], 'Department model policy saved');
    }

    // ---- PHASE F: AI PROVIDER GATEWAY ----

    public function listGatewayAdapters(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $this->db, $request);
        Response::success(['adapters' => AiAdapterRegistry::listCapabilities()], 'AI gateway adapters loaded');
    }

    public function executeGateway(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        HacosPermissionService::requirePermission($ctx, 'hacos.providers.manage', $this->db, $request);
        $body = $request->getBody();
        $res = AiProviderGateway::execute($this->db, $ctx, $body);
        if (empty($res['ok'])) {
            Response::error((string)($res['message'] ?? 'Gateway execution failed'), 422, $res, (string)($res['error_code'] ?? 'GATEWAY_ERROR'));
        }
        Response::success($res, 'AI gateway execution completed');
    }

    public function pollGatewayTask(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $this->db, $request);
        $body = $request->getBody();
        $taskUuid = trim((string)($body['task_uuid'] ?? ''));
        $res = AiProviderGateway::pollTask($this->db, $ctx, $taskUuid);
        if (empty($res['ok'])) {
            Response::error((string)($res['message'] ?? 'Task poll failed'), 422, $res, (string)($res['error_code'] ?? 'POLL_ERROR'));
        }
        Response::success($res, 'AI gateway task polled');
    }

    public function listGatewayJobs(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_providers');
        HacosPermissionService::requirePermission($ctx, 'hacos.models.view', $this->db, $request);
        $limit = max(1, min(100, (int)$request->query('limit', 25)));
        $where = '1=1';
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                Response::success(['jobs' => []], 'Gateway jobs loaded');
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'gjdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where = 'j.department_code IN (' . implode(', ', $ph) . ')';
        }
        $jobs = $this->db->fetchAll(
            "SELECT j.id, j.request_id, j.task_uuid, j.provider_id, p.provider_code, p.vendor_type,
                    j.model_id, m.display_name AS model_name, j.cost_snapshot_id, j.pricing_version,
                    j.department_code, j.category, j.status,
                    j.retry_count, j.finish_reason, j.input_tokens, j.output_tokens, j.media_units,
                    j.usage_units, j.usage_unit_type,
                    j.estimated_cost_usd, j.actual_cost_usd, j.cost_basis, j.pricing_source, j.latency_ms, j.http_status,
                    j.error_code, j.error_message, j.created_at
             FROM hacos_ai_gateway_jobs j
             LEFT JOIN hacos_ai_providers p ON p.id = j.provider_id
             LEFT JOIN hacos_ai_models m ON m.id = j.model_id
             WHERE {$where}
             ORDER BY j.created_at DESC
             LIMIT {$limit}",
            $params
        );
        Response::success(['jobs' => $jobs], 'Gateway jobs loaded');
    }

    // ---- AI TOOL REGISTRY ----

    public function listTools(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_tools');
        $tools = HacosToolRegistryService::listTools($this->db, $ctx, $request);
        Response::success(['tools' => $tools], 'AI tools loaded');
    }

    public function saveTool(Request $request, array $params = []): void
    {
        $ctx = $this->boot($request, 'ai_tools');
        $id = isset($params['id']) ? trim((string)$params['id']) : null;
        $tool = HacosToolRegistryService::saveTool($this->db, $ctx, $request->getBody(), $request, $id ?: null);
        Response::success(['tool' => $tool], $id ? 'AI tool updated' : 'AI tool created', $id ? 200 : 201);
    }

    public function listEmployeeTools(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_tools');
        $id = trim((string)($params['id'] ?? ''));
        $tools = HacosToolRegistryService::listEmployeeTools($this->db, $ctx, $request, $id);
        Response::success(['assigned_tools' => $tools], 'Assigned AI tools loaded');
    }

    public function assignEmployeeTool(Request $request, array $params): void
    {
        $ctx = $this->boot($request, 'ai_tools');
        $id = trim((string)($params['id'] ?? ''));
        $tools = HacosToolRegistryService::assignToolToAiEmployee($this->db, $ctx, $id, $request->getBody(), $request);
        Response::success(['assigned_tools' => $tools], 'AI employee tool assignment updated');
    }

    public function listToolLogs(Request $request): void
    {
        $ctx = $this->boot($request, 'ai_tools');
        $logs = HacosToolRegistryService::listToolLogs($this->db, $ctx, $request, [
            'ai_employee_id' => $request->query('ai_employee_id', ''),
            'tool_key' => $request->query('tool_key', ''),
            'result_status' => $request->query('result_status', ''),
            'limit' => $request->query('limit', 50),
        ]);
        Response::success(['tool_logs' => $logs], 'AI tool execution logs loaded');
    }
}
