<?php
/**
 * @file AiProviderGateway.php
 * HACOS Phase F — Unified Multi-Provider AI Gateway & Runware Execution Pipeline.
 *
 * Enforces:
 *  1. Request validation & capability verification (zero unverified provider assumptions).
 *  2. Budget hard-stop enforcement BEFORE outbound API calls.
 *  3. Per-provider circuit breaker & RPM rate-limit checks.
 *  4. Server-side credential resolution (HKDF+AES-256-GCM DB secrets or server env fallback).
 *  5. Bounded retries (honoring Retry-After / retryable flags) & automatic model failover.
 *  6. Response normalization, async task tracking (Runware getResponse), and exact usage/cost metering.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use Hambak\Core\Encryption;
use HambakTech\Core\Database;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\Hacos\Adapters\AiAdapterRegistry;
use HambakTech\Services\PrivateAiStudio\NodePullQueueService;
use HambakTech\Services\PrivateAiStudio\PrivateAiStudioService;
use Throwable;

class AiProviderGateway
{
    public const VALID_CATEGORIES = ['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal'];
    private const CIRCUIT_COOLDOWN_SEC = 60;
    private const DEFAULT_FAILURE_THRESHOLD = 5;

    /**
     * Resolve effective primary & fallback model chain using explicit model, routing rules,
     * AI employee assignment, department policies, and category defaults.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function resolveModelChain(
        Database $db,
        ?array $aiEmployee,
        string $deptCode,
        string $category = 'text',
        string $countryCode = 'NG',
        ?string $explicitModelId = null,
        array $options = []
    ): array {
        $plan = self::buildRoutingPlan($db, $aiEmployee, array_merge($options, [
            'department_code' => $deptCode,
            'category' => $category,
            'country_code' => $countryCode,
            'model_id' => $explicitModelId,
        ]));
        return $plan['resolved_rows'];
    }

    /**
     * Inspect model routing outcome without executing provider calls (strips all secret fields).
     *
     * @return array<string, mixed>
     */
    public static function inspectRoutingPlan(Database $db, ?array $aiEmployee, array $request = []): array
    {
        $plan = self::buildRoutingPlan($db, $aiEmployee, $request);
        $safeRows = array_map(function (array $row): array {
            unset($row['api_key_encrypted']);
            return HacosAiProviderService::hydrateModelRow($row);
        }, $plan['resolved_rows']);

        return [
            'selected_model' => $safeRows[0] ?? null,
            'fallback_chain' => array_slice($safeRows, 1),
            'matched_rule_id' => $plan['matched_rule_id'],
            'matched_rule_code' => $plan['matched_rule_code'],
            'matched_assignment_id' => $plan['matched_assignment_id'] ?? null,
            'matched_assignment_scope' => $plan['matched_assignment_scope'] ?? null,
            'matched_source' => $plan['matched_source'],
            'routing_strategy' => $plan['routing_strategy'],
            'skipped_candidates' => $plan['skipped_candidates'],
        ];
    }

    /**
     * Core routing planner shared by live execution and dry-run routing simulation.
     *
     * @return array<string, mixed>
     */
    private static function buildRoutingPlan(Database $db, ?array $aiEmployee, array $request): array
    {
        $deptCode = strtoupper(trim((string)($request['department_code'] ?? ($aiEmployee['department_code'] ?? 'EXEC')))) ?: 'EXEC';
        $countryCode = strtoupper(trim((string)($request['country_code'] ?? ($aiEmployee['country_code'] ?? 'NG')))) ?: 'NG';
        $category = strtolower(trim((string)($request['category'] ?? $request['task_category'] ?? 'text'))) ?: 'text';
        $taskType = strtolower(trim((string)($request['task_type'] ?? '*'))) ?: '*';
        $explicitModelId = isset($request['model_id']) ? trim((string)$request['model_id']) : '';
        $aiEmpId = trim((string)($request['ai_employee_id'] ?? ($aiEmployee['id'] ?? '')));
        $userId = trim((string)($request['user_id'] ?? ''));
        $roleSlug = strtolower(trim((string)($request['role_slug'] ?? '')));

        $reqCaps = is_array($request['required_capabilities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($c) => strtolower(trim((string)$c)), $request['required_capabilities']))))
            : [];
        $reqInMods = is_array($request['required_input_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $request['required_input_modalities']))))
            : [];
        $reqOutMods = is_array($request['required_output_modalities'] ?? null)
            ? array_values(array_unique(array_filter(array_map(fn($m) => strtolower(trim((string)$m)), $request['required_output_modalities']))))
            : [];
        $requireToolCalling = !empty($request['require_tool_calling']) || !empty($request['tools']);
        $requireStructured = !empty($request['require_structured_output']) || !empty($request['response_format']);

        $matchedRule = null;
        $matchedAssignment = null;
        $matchedSource = 'none';
        $strategy = 'priority_order';
        $candidateIds = [];

        if ($explicitModelId !== '') {
            $candidateIds[] = $explicitModelId;
            $matchedSource = 'explicit_model';
        }

        // 1. Match active hacos_ai_routing_rules ordered by specificity and priority
        try {
            $rules = $db->fetchAll(
                'SELECT * FROM hacos_ai_routing_rules
                 WHERE status = "active"
                   AND task_category IN (:tc, "*")
                   AND department_code IN (:dc, "*")
                   AND country_code IN (:cc, "*")
                   AND task_type IN (:tt, "*")
                   AND (ai_employee_id IS NULL OR ai_employee_id = "" OR ai_employee_id = :eid)
                 ORDER BY
                   (CASE WHEN ai_employee_id = :eid2 AND ai_employee_id IS NOT NULL THEN 0 ELSE 1 END) ASC,
                   (CASE WHEN task_type = :tt2 THEN 0 ELSE 1 END) ASC,
                   (CASE WHEN department_code = :dc2 THEN 0 ELSE 1 END) ASC,
                   (CASE WHEN country_code = :cc2 THEN 0 ELSE 1 END) ASC,
                   priority ASC, created_at ASC
                 LIMIT 1',
                [
                    'tc' => $category, 'dc' => $deptCode, 'cc' => $countryCode, 'tt' => $taskType, 'eid' => $aiEmpId,
                    'eid2' => $aiEmpId, 'tt2' => $taskType, 'dc2' => $deptCode, 'cc2' => $countryCode,
                ]
            );
            if (!empty($rules)) {
                $matchedRule = $rules[0];
                $strategy = (string)($matchedRule['routing_strategy'] ?? 'priority_order');
                if ($matchedSource === 'none') {
                    $matchedSource = 'routing_rule';
                }
                if (!empty($matchedRule['primary_model_id'])) {
                    $candidateIds[] = (string)$matchedRule['primary_model_id'];
                }
                $ruleFallbacks = json_decode((string)($matchedRule['fallback_model_ids_json'] ?? '[]'), true) ?: [];
                foreach ($ruleFallbacks as $fid) {
                    if (is_string($fid) && $fid !== '') {
                        $candidateIds[] = $fid;
                    }
                }
                $ruleCaps = json_decode((string)($matchedRule['required_capabilities_json'] ?? '[]'), true) ?: [];
                $ruleIn = json_decode((string)($matchedRule['required_input_modalities_json'] ?? '[]'), true) ?: [];
                $ruleOut = json_decode((string)($matchedRule['required_output_modalities_json'] ?? '[]'), true) ?: [];
                $reqCaps = array_values(array_unique(array_merge($reqCaps, array_map('strtolower', $ruleCaps))));
                $reqInMods = array_values(array_unique(array_merge($reqInMods, array_map('strtolower', $ruleIn))));
                $reqOutMods = array_values(array_unique(array_merge($reqOutMods, array_map('strtolower', $ruleOut))));
                $requireToolCalling = $requireToolCalling || !empty($matchedRule['require_tool_calling']);
                $requireStructured = $requireStructured || !empty($matchedRule['require_structured_output']);
            }
        } catch (Throwable) {
        }

        // 1.5 Active CEO-controlled staff/role/AI-employee/department model assignments
        try {
            $assignments = $db->fetchAll(
                'SELECT * FROM hacos_staff_model_assignments
                 WHERE status = "active"
                   AND task_category IN (:tc, "*")
                   AND (
                     (assignment_scope = "human_user" AND user_id = :uid AND :uid2 != "")
                     OR (assignment_scope = "ai_employee" AND ai_employee_id = :aid AND :aid2 != "")
                     OR (assignment_scope = "role" AND role_slug = :rs AND :rs2 != "" AND department_code IN (:dc_r, "*"))
                     OR (assignment_scope = "department" AND department_code = :dc_d)
                   )
                 ORDER BY
                   CASE assignment_scope
                     WHEN "human_user" THEN 0
                     WHEN "ai_employee" THEN 1
                     WHEN "role" THEN 2
                     ELSE 3
                   END ASC,
                   CASE WHEN task_category = :tc2 THEN 0 ELSE 1 END ASC,
                   updated_at DESC
                 LIMIT 1',
                [
                    'tc' => $category,
                    'tc2' => $category,
                    'uid' => $userId,
                    'uid2' => $userId,
                    'aid' => $aiEmpId,
                    'aid2' => $aiEmpId,
                    'rs' => $roleSlug,
                    'rs2' => $roleSlug,
                    'dc_r' => $deptCode,
                    'dc_d' => $deptCode,
                ]
            );
            if (!empty($assignments)) {
                $matchedAssignment = $assignments[0];
                if ($matchedSource === 'none') {
                    $matchedSource = 'staff_assignment';
                }
                if (!empty($matchedAssignment['primary_model_id'])) {
                    $candidateIds[] = (string)$matchedAssignment['primary_model_id'];
                }
                $asnFallbacks = json_decode((string)($matchedAssignment['fallback_model_ids_json'] ?? '[]'), true) ?: [];
                foreach ($asnFallbacks as $fid) {
                    if (is_string($fid) && $fid !== '') {
                        $candidateIds[] = $fid;
                    }
                }
                $asnCaps = json_decode((string)($matchedAssignment['required_capabilities_json'] ?? '[]'), true) ?: [];
                $reqCaps = array_values(array_unique(array_merge($reqCaps, array_map('strtolower', $asnCaps))));
            }
        } catch (Throwable) {
        }

        // 2. AI employee assigned primary & fallback models
        if ($aiEmployee) {
            if (!empty($aiEmployee['primary_model_id'])) {
                if ($matchedSource === 'none') {
                    $matchedSource = 'ai_employee_assignment';
                }
                $candidateIds[] = (string)$aiEmployee['primary_model_id'];
            }
            if (!empty($aiEmployee['fallback_model_id'])) {
                if ($matchedSource === 'none') {
                    $matchedSource = 'ai_employee_assignment';
                }
                $candidateIds[] = (string)$aiEmployee['fallback_model_id'];
            }
        }

        // 3. Department model policy
        $policy = $db->fetchOne(
            'SELECT primary_model_id, fallback_model_id, allowed_model_ids_json
             FROM hacos_department_model_policies
             WHERE department_code = :dc AND task_category = :tc AND status = "active"
               AND country_code IN (:cc, "*")
             ORDER BY CASE WHEN country_code = :cc2 THEN 0 ELSE 1 END ASC
             LIMIT 1',
            ['dc' => $deptCode, 'tc' => $category, 'cc' => $countryCode, 'cc2' => $countryCode]
        );
        if ($policy) {
            if ($matchedSource === 'none') {
                $matchedSource = 'department_policy';
            }
            if (!empty($policy['primary_model_id'])) {
                $candidateIds[] = (string)$policy['primary_model_id'];
            }
            if (!empty($policy['fallback_model_id'])) {
                $candidateIds[] = (string)$policy['fallback_model_id'];
            }
            $allowedPol = json_decode((string)($policy['allowed_model_ids_json'] ?? '[]'), true) ?: [];
            foreach ($allowedPol as $amid) {
                if (is_string($amid) && $amid !== '') {
                    $candidateIds[] = $amid;
                }
            }
        }

        $candidateIds = array_values(array_unique(array_filter($candidateIds)));

        // If capability_match / lowest_cost / lowest_latency with no candidates yet, gather category models
        if (empty($candidateIds) || in_array($strategy, ['lowest_cost', 'lowest_latency', 'capability_match'], true)) {
            $catModels = $db->fetchAll(
                'SELECT id FROM hacos_ai_models WHERE category = :cat ORDER BY is_default_for_category DESC, created_at ASC',
                ['cat' => $category]
            );
            foreach ($catModels as $cm) {
                if (!empty($cm['id']) && !in_array((string)$cm['id'], $candidateIds, true)) {
                    $candidateIds[] = (string)$cm['id'];
                }
            }
            if ($matchedSource === 'none' && !empty($candidateIds)) {
                $matchedSource = 'category_default';
            }
        }

        $resolved = [];
        $skipped = [];

        foreach ($candidateIds as $mid) {
            $row = $db->fetchOne(
                'SELECT m.*, p.provider_code, p.display_name AS provider_name, p.vendor_type, p.base_url,
                        p.auth_mode, p.auth_header_name, p.api_key_encrypted, p.timeout_sec,
                        p.rpm_limit AS provider_rpm_limit, p.tpm_limit AS provider_tpm_limit, p.status AS provider_status,
                        c.circuit_state, c.open_until
                 FROM hacos_ai_models m
                 INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
                 LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                 WHERE m.id = :id LIMIT 1',
                ['id' => $mid]
            );
            if (!$row) {
                $skipped[] = ['model_id' => $mid, 'display_name' => $mid, 'reason' => 'MODEL_NOT_FOUND'];
                continue;
            }
            if (($row['status'] ?? '') !== 'active') {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'MODEL_STATUS_' . strtoupper((string)$row['status'])];
                continue;
            }
            if (!in_array((string)($row['availability_status'] ?? 'available'), ['available', 'degraded'], true)) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'MODEL_' . strtoupper((string)$row['availability_status'])];
                continue;
            }
            if (($row['provider_status'] ?? '') !== 'active') {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'PROVIDER_' . strtoupper((string)$row['provider_status'])];
                continue;
            }
            if (strtolower((string)($row['vendor_type'] ?? '')) === 'mock_sandbox' && \HambakTech\Services\Hacos\Adapters\MockAiAdapter::isProductionEnvironment()) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'SANDBOX_DISABLED_IN_PRODUCTION'];
                continue;
            }
            if (($row['circuit_state'] ?? '') === 'open' && !empty($row['open_until']) && strtotime((string)$row['open_until']) > time()) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'PROVIDER_CIRCUIT_OPEN'];
                continue;
            }

            $modelCaps = array_map('strtolower', json_decode((string)($row['capabilities_json'] ?? '[]'), true) ?: []);
            $modelIn = array_map('strtolower', json_decode((string)($row['input_modalities_json'] ?? '[]'), true) ?: []);
            $modelOut = array_map('strtolower', json_decode((string)($row['output_modalities_json'] ?? '[]'), true) ?: []);

            if (!empty($reqCaps) && count(array_diff($reqCaps, $modelCaps)) > 0) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'MISSING_REQUIRED_CAPABILITY'];
                continue;
            }
            if (!empty($reqInMods) && count(array_diff($reqInMods, $modelIn)) > 0) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'MISSING_INPUT_MODALITY'];
                continue;
            }
            if (!empty($reqOutMods) && count(array_diff($reqOutMods, $modelOut)) > 0) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'MISSING_OUTPUT_MODALITY'];
                continue;
            }
            if ($requireToolCalling && empty($row['supports_tool_calling'])) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'NO_TOOL_CALLING_SUPPORT'];
                continue;
            }
            if ($requireStructured && empty($row['supports_structured_output'])) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => 'NO_STRUCTURED_OUTPUT_SUPPORT'];
                continue;
            }

            $limitCheck = HacosBudgetUsageService::checkModelRequestLimits($db, $row);
            if (!$limitCheck['allowed']) {
                $skipped[] = ['model_id' => $mid, 'display_name' => (string)$row['display_name'], 'reason' => $limitCheck['code']];
                continue;
            }

            // Preserve provider RPM fallback for legacy checkCircuitAndRateLimit
            if (empty($row['rpm_limit']) && !empty($row['provider_rpm_limit'])) {
                $row['rpm_limit'] = (int)$row['provider_rpm_limit'];
            }
            $resolved[] = $row;
        }

        if (count($resolved) > 1 && $explicitModelId === '') {
            if ($strategy === 'lowest_cost') {
                usort($resolved, function (array $a, array $b): int {
                    $ca = self::estimateCostUsd($a, 1000, 1000, 1);
                    $cb = self::estimateCostUsd($b, 1000, 1000, 1);
                    return $ca <=> $cb;
                });
            } elseif ($strategy === 'lowest_latency') {
                usort($resolved, function (array $a, array $b): int {
                    $la = (int)($a['avg_latency_ms'] ?? 0) ?: 999999;
                    $lb = (int)($b['avg_latency_ms'] ?? 0) ?: 999999;
                    return $la <=> $lb;
                });
            }
        }

        return [
            'resolved_rows' => $resolved,
            'matched_rule_id' => $matchedRule ? (string)$matchedRule['id'] : null,
            'matched_rule_code' => $matchedRule ? (string)$matchedRule['rule_code'] : null,
            'matched_assignment_id' => $matchedAssignment ? (string)$matchedAssignment['id'] : null,
            'matched_assignment_scope' => $matchedAssignment ? (string)$matchedAssignment['assignment_scope'] : null,
            'matched_source' => $matchedSource,
            'routing_strategy' => $strategy,
            'skipped_candidates' => $skipped,
        ];
    }

    /**
     * Backward-compatible entry point for HacosAiEmployeeService::runControlledTask().
     *
     * @return array<string, mixed>
     */
    public static function invoke(Database $db, array $ctx, array $aiEmployee, string $promptSummary, array $options = []): array
    {
        $payload = [
            'ai_employee' => $aiEmployee,
            'ai_employee_id' => $aiEmployee['id'] ?? null,
            'department_code' => (string)($aiEmployee['department_code'] ?? 'EXEC'),
            'country_code' => (string)($aiEmployee['country_code'] ?? 'NG'),
            'category' => (string)($options['category'] ?? 'text'),
            'prompt' => $promptSummary,
            'max_tokens' => (int)($options['max_tokens'] ?? $aiEmployee['max_tokens_per_run'] ?? 1024),
            'run_id' => $options['run_id'] ?? null,
            'model_id' => $options['model_id'] ?? null,
        ];
        if (!empty($options['system_prompt'])) {
            $payload['system_prompt'] = (string)$options['system_prompt'];
        }
        if (!empty($options['messages']) && is_array($options['messages'])) {
            $payload['messages'] = $options['messages'];
        }
        if (!empty($options['task_type'])) {
            $payload['task_type'] = (string)$options['task_type'];
        }
        if (!empty($options['idempotency_key'])) {
            $payload['idempotency_key'] = (string)$options['idempotency_key'];
        }
        if (isset($options['temperature']) && is_numeric($options['temperature'])) {
            $payload['temperature'] = (float)$options['temperature'];
        }
        return self::execute($db, $ctx, $payload);
    }

    /**
     * Full normalized gateway execution pipeline across adapters, retries, circuit breakers, and cost tracking.
     *
     * @return array<string, mixed>
     */
    public static function execute(Database $db, array $ctx, array $request, ?callable $httpTransport = null): array
    {
        $aiEmployee = is_array($request['ai_employee'] ?? null) ? $request['ai_employee'] : null;
        $aiEmployeeId = (string)($request['ai_employee_id'] ?? ($aiEmployee['id'] ?? ''));
        $deptCode = strtoupper(trim((string)($request['department_code'] ?? ($aiEmployee['department_code'] ?? 'EXEC'))));
        $countryCode = strtoupper(trim((string)($request['country_code'] ?? ($aiEmployee['country_code'] ?? 'NG'))));
        $category = strtolower(trim((string)($request['category'] ?? 'text')));
        $requestId = AdminAuditService::resolveRequestReference();
        $runId = $request['run_id'] ?? null;
        $explicitModelId = isset($request['model_id']) ? trim((string)$request['model_id']) : null;
        $idempotencyKey = isset($request['idempotency_key']) ? trim((string)$request['idempotency_key']) : null;

        if (!in_array($category, self::VALID_CATEGORIES, true)) {
            return [
                'ok' => false,
                'error_code' => 'INVALID_CATEGORY',
                'message' => "Unsupported gateway category '{$category}'.",
                'estimated_cost_usd' => 0.0,
                'actual_cost_usd' => null,
            ];
        }

        $promptText = trim((string)($request['prompt'] ?? ''));
        if ($promptText === '' && !empty($request['messages']) && is_array($request['messages'])) {
            $promptText = trim(implode("\n", array_map(fn($m) => (string)($m['content'] ?? ''), $request['messages'])));
        }
        $isAgenticCall = !empty($request['tools']) || in_array((string)($request['task_type'] ?? ''), ['agent_specialist_step', 'cos_planning', 'cos_synthesis'], true);
        $maxPromptBytes = $isAgenticCall ? 96000 : 32000;
        if (strlen($promptText) > $maxPromptBytes) {
            return [
                'ok' => false,
                'error_code' => 'PROMPT_TOO_LARGE',
                'message' => 'Prompt exceeds maximum ' . number_format($maxPromptBytes) . '-byte gateway ceiling.',
                'estimated_cost_usd' => 0.0,
                'actual_cost_usd' => null,
            ];
        }

        if (!isset($request['user_id']) && !empty($ctx['user_id'])) {
            $request['user_id'] = (string)$ctx['user_id'];
        }
        if (!isset($request['role_slug']) && !empty($ctx['hacos_role'])) {
            $request['role_slug'] = (string)$ctx['hacos_role'];
        }

        $triggeredByUserId = isset($ctx['user_id']) && trim((string)$ctx['user_id']) !== ''
            ? trim((string)$ctx['user_id'])
            : (isset($request['user_id']) && trim((string)$request['user_id']) !== '' ? trim((string)$request['user_id']) : null);

        $plan = self::buildRoutingPlan($db, $aiEmployee, $request);
        $chain = $plan['resolved_rows'];
        if (empty($chain)) {
            $privateFallback = self::tryPrivateAiStudioFallback(
                $db,
                $category,
                $request,
                $promptText,
                $requestId,
                $runId,
                $aiEmployeeId,
                $triggeredByUserId,
                $deptCode,
                $countryCode,
                $plan,
                'NO_ACTIVE_MODEL_CONFIGURED'
            );
            if ($privateFallback !== null) {
                return $privateFallback;
            }
            HacosBudgetUsageService::recordUsageLog($db, [
                'request_id' => $requestId,
                'run_id' => $runId,
                'ai_employee_id' => $aiEmployeeId ?: null,
                'triggered_by_user_id' => $triggeredByUserId,
                'department_code' => $deptCode,
                'country_code' => $countryCode,
                'capability' => $category,
                'status' => 'failed',
                'error_code' => 'NO_ACTIVE_MODEL_CONFIGURED',
            ]);
            return [
                'ok' => false,
                'error_code' => 'NO_ACTIVE_MODEL_CONFIGURED',
                'message' => "No eligible active provider model matches the routing policy and capability constraints for '{$category}', and no online Private AI Studio runtime node is connected.",
                'skipped_candidates' => $plan['skipped_candidates'],
                'private_ai_studio_fallback' => 'no_online_node',
                'estimated_cost_usd' => 0.0,
                'actual_cost_usd' => null,
            ];
        }

        if ($aiEmployee) {
            $reqCheck = HacosBudgetUsageService::checkEmployeeRequestLimits($db, $aiEmployee);
            if (!$reqCheck['allowed']) {
                HacosBudgetUsageService::recordUsageLog($db, [
                    'request_id' => $requestId,
                    'run_id' => $runId,
                    'ai_employee_id' => $aiEmployeeId ?: null,
                    'triggered_by_user_id' => $triggeredByUserId,
                    'department_code' => $deptCode,
                    'country_code' => $countryCode,
                    'provider_id' => $chain[0]['provider_id'],
                    'model_id' => $chain[0]['id'],
                    'capability' => $category,
                    'status' => 'blocked',
                    'error_code' => $reqCheck['code'],
                ]);
                return [
                    'ok' => false,
                    'error_code' => $reqCheck['code'],
                    'message' => $reqCheck['message'],
                    'estimated_cost_usd' => 0.0,
                    'actual_cost_usd' => null,
                ];
            }
        }

        $selected = $chain[0];
        $estimatedInTokens = in_array($category, ['image', 'video', 'audio_tts'], true) ? 0 : max(32, (int)ceil(strlen($promptText) / 4));
        $estimatedOutTokens = in_array($category, ['image', 'video', 'audio_tts'], true)
            ? 0
            : max(64, min((int)($request['max_tokens'] ?? $aiEmployee['max_tokens_per_run'] ?? 1024), (int)($selected['max_output_tokens'] ?? 4096)));
        $mediaUnitsRequested = in_array($category, ['image', 'video', 'audio_tts'], true)
            ? max(1, (int)($request['number_results'] ?? 1))
            : 0;
        $estimatedCostUsd = self::estimateCostUsd($selected, $estimatedInTokens, $estimatedOutTokens, $mediaUnitsRequested);

        $budgetCheck = HacosBudgetUsageService::reserveBudgetAtomically(
            $db,
            $requestId,
            $idempotencyKey,
            $aiEmployeeId,
            $deptCode,
            (string)$selected['provider_id'],
            (string)$selected['id'],
            $estimatedCostUsd
        );
        if (!$budgetCheck['allowed']) {
            if (!empty($budgetCheck['idempotent_settled']) && !empty($budgetCheck['reservation']['request_id'])) {
                $cachedJob = $db->fetchOne(
                    'SELECT j.*, p.provider_code, p.vendor_type, m.display_name AS model_display_name
                     FROM hacos_ai_gateway_jobs j
                     LEFT JOIN hacos_ai_providers p ON p.id = j.provider_id
                     LEFT JOIN hacos_ai_models m ON m.id = j.model_id
                     WHERE j.request_id = :rid
                     ORDER BY j.created_at DESC LIMIT 1',
                    ['rid' => $budgetCheck['reservation']['request_id']]
                );
                if ($cachedJob) {
                    return [
                        'ok' => true,
                        'idempotent_replay' => true,
                        'request_id' => $cachedJob['request_id'],
                        'task_uuid' => $cachedJob['task_uuid'],
                        'status' => $cachedJob['status'],
                        'progress' => $cachedJob['status'] === 'completed' ? 100 : 50,
                        'provider_id' => $cachedJob['provider_id'],
                        'provider_code' => $cachedJob['provider_code'],
                        'vendor_type' => $cachedJob['vendor_type'],
                        'model_id' => $cachedJob['model_id'],
                        'model_display_name' => $cachedJob['model_display_name'],
                        'category' => $cachedJob['category'],
                        'failover_used' => false,
                        'retry_count' => (int)($cachedJob['retry_count'] ?? 0),
                        'output_text' => (string)($cachedJob['output_preview'] ?? ''),
                        'tool_calls' => [],
                        'media' => json_decode((string)($cachedJob['media_metadata_json'] ?? '[]'), true) ?: [],
                        'finish_reason' => (string)($cachedJob['finish_reason'] ?? 'stop'),
                        'input_tokens' => (int)($cachedJob['input_tokens'] ?? 0),
                        'output_tokens' => (int)($cachedJob['output_tokens'] ?? 0),
                        'tokens_used' => (int)($cachedJob['input_tokens'] ?? 0) + (int)($cachedJob['output_tokens'] ?? 0),
                        'media_units' => (int)($cachedJob['media_units'] ?? 0),
                        'estimated_cost_usd' => (float)($cachedJob['estimated_cost_usd'] ?? 0),
                        'actual_cost_usd' => $cachedJob['actual_cost_usd'] !== null ? (float)$cachedJob['actual_cost_usd'] : null,
                        'cost_basis' => (string)($cachedJob['cost_basis'] ?? 'estimated'),
                        'latency_ms' => (int)($cachedJob['latency_ms'] ?? 0),
                        'summary' => (string)($cachedJob['output_preview'] ?: 'Idempotent replay returned settled gateway response.'),
                    ];
                }
            }
            HacosBudgetUsageService::recordUsageLog($db, [
                'request_id' => $requestId,
                'run_id' => $runId,
                'ai_employee_id' => $aiEmployeeId ?: null,
                'triggered_by_user_id' => $triggeredByUserId,
                'department_code' => $deptCode,
                'country_code' => $countryCode,
                'provider_id' => $selected['provider_id'],
                'model_id' => $selected['id'],
                'capability' => $category,
                'input_tokens' => $estimatedInTokens,
                'output_tokens' => 0,
                'estimated_cost_usd' => $estimatedCostUsd,
                'status' => ($budgetCheck['code'] ?? '') === 'DUPLICATE_INFLIGHT_REQUEST' ? 'blocked' : 'budget_blocked',
                'error_code' => $budgetCheck['code'],
            ]);
            return [
                'ok' => false,
                'error_code' => $budgetCheck['code'],
                'message' => $budgetCheck['message'],
                'estimated_cost_usd' => $estimatedCostUsd,
                'actual_cost_usd' => null,
            ];
        }

        $reservationId = (string)($budgetCheck['reservation_id'] ?? '');
        $lastError = 'Provider execution could not be completed.';
        $lastErrorCode = 'PROVIDER_UNAVAILABLE';
        $failoverUsed = false;

        foreach ($chain as $idx => $model) {
            if ($idx > 0) {
                $failoverUsed = true;
                $candEstUsd = self::estimateCostUsd($model, $estimatedInTokens, $estimatedOutTokens, $mediaUnitsRequested);
                $realloc = HacosBudgetUsageService::reallocateReservationForFailover(
                    $db,
                    $reservationId,
                    $aiEmployeeId,
                    $deptCode,
                    (string)$model['provider_id'],
                    (string)$model['id'],
                    $candEstUsd
                );
                if (empty($realloc['allowed'])) {
                    $lastErrorCode = (string)($realloc['code'] ?? 'BUDGET_HARD_STOP_REACHED');
                    $lastError = (string)($realloc['message'] ?? 'Failover model blocked by budget ceiling.');
                    continue;
                }
            }
            $providerId = (string)$model['provider_id'];
            $vendorType = strtolower((string)($model['vendor_type'] ?? 'openai_compatible'));
            $adapter = AiAdapterRegistry::resolve($vendorType);

            $validation = $adapter->validateRequest($model, array_merge($request, ['category' => $category]));
            if ($validation !== null) {
                $lastErrorCode = $validation['code'];
                $lastError = $validation['message'];
                continue;
            }

            $gateCheck = self::inspectCircuitAndRateLimit($db, $providerId, (int)($model['rpm_limit'] ?? 60), (string)$model['provider_code']);
            if (empty($gateCheck['allowed'])) {
                $lastErrorCode = (string)($gateCheck['error_code'] ?? 'AI_CIRCUIT_OPEN');
                $lastError = (string)($gateCheck['message'] ?? "Provider {$model['provider_code']} circuit is open.");
                continue;
            }

            $secret = self::resolveProviderSecret($model);
            if (($model['auth_mode'] ?? 'bearer') !== 'none' && $vendorType !== 'mock_sandbox' && ($secret === null || $secret === '')) {
                $lastErrorCode = 'MISSING_CREDENTIALS';
                $lastError = "Provider {$model['provider_code']} credential missing or failed integrity decryption.";
                continue;
            }

            $maxRetries = max(0, min(2, (int)($request['max_retries'] ?? $aiEmployee['retry_limit'] ?? 1)));
            $attempt = 0;
            $result = null;

            while ($attempt <= $maxRetries) {
                $result = $adapter->execute($model, $model, array_merge($request, ['category' => $category]), $secret, $httpTransport);
                if (!empty($result['ok'])) {
                    break;
                }
                if (empty($result['retryable']) || $attempt >= $maxRetries) {
                    break;
                }
                $attempt++;
                $waitSec = max(0, min(2, (int)($result['retry_after_sec'] ?? 1)));
                if ($waitSec > 0 && $httpTransport === null) {
                    usleep($waitSec * 250000);
                }
            }

            if ($result && !empty($result['ok'])) {
                $resIn = (int)($result['input_tokens'] ?? 0);
                $resOut = (int)($result['output_tokens'] ?? 0);
                $cachedTokens = max(0, (int)($result['cached_tokens'] ?? 0));
                $inTokens = $resIn > 0 ? $resIn : $estimatedInTokens;
                $outTokens = $resOut > 0 ? $resOut : ($category === 'embedding' ? 0 : $estimatedOutTokens);
                $resMedia = (int)($result['media_units'] ?? 0);
                $mediaUnits = $resMedia > 0 ? $resMedia : $mediaUnitsRequested;
                $estUsd = self::estimateCostUsd($model, $inTokens, $outTokens, $mediaUnits);
                $actualUsd = isset($result['actual_cost_usd']) && $result['actual_cost_usd'] !== null
                    ? round((float)$result['actual_cost_usd'], 6)
                    : null;
                $hasKnownRate = ((float)($model['input_cost_usd'] ?? 0) > 0)
                    || ((float)($model['output_cost_usd'] ?? 0) > 0)
                    || ((float)($model['unit_cost_usd'] ?? 0) > 0)
                    || !empty($model['pricing_verified']);
                $costBasis = (string)($result['cost_basis'] ?? ($actualUsd !== null ? 'provider_reported' : ($hasKnownRate ? 'estimated' : 'unknown')));
                if ($actualUsd === null && !$hasKnownRate && $costBasis === 'estimated') {
                    $costBasis = 'unknown';
                }
                $latencyMs = (int)($result['latency_ms'] ?? 0);
                $latestSnap = self::resolveLatestCostSnapshot($db, (string)$model['id']);
                $costSnapshotId = $latestSnap ? (string)$latestSnap['id'] : null;
                $pricingVersion = $latestSnap ? (int)$latestSnap['version_number'] : (isset($model['pricing_version']) ? (int)$model['pricing_version'] : 1);
                $pricingBasis = $latestSnap ? (string)$latestSnap['pricing_basis'] : (string)($model['pricing_basis'] ?? ($model['pricing_unit'] ?? 'per_1m_tokens'));
                $pricingSource = $latestSnap ? (string)$latestSnap['pricing_source'] : (string)($model['pricing_source'] ?? 'manual_verified');
                $usageUnits = $mediaUnits > 0 ? (float)$mediaUnits : (float)($inTokens + $outTokens);
                $usageUnitType = $mediaUnits > 0
                    ? ($category === 'image' ? 'images' : ($category === 'video' ? 'seconds' : 'media_units'))
                    : ($category === 'embedding' ? 'embedding_tokens' : 'tokens');

                self::recordCircuitSuccess($db, $providerId, $latencyMs);
                self::recordModelHealthSuccess($db, (string)$model['id'], $latencyMs);
                self::persistGatewayJob($db, [
                    'request_id' => $requestId,
                    'task_uuid' => (string)($result['task_uuid'] ?? Security::generateUuid()),
                    'provider_id' => $providerId,
                    'model_id' => (string)$model['id'],
                    'cost_snapshot_id' => $costSnapshotId,
                    'pricing_version' => $pricingVersion,
                    'ai_employee_id' => $aiEmployeeId ?: null,
                    'department_code' => $deptCode,
                    'category' => $category,
                    'status' => ($result['status'] ?? 'completed') === 'processing' ? 'processing' : 'completed',
                    'retry_count' => $attempt,
                    'finish_reason' => (string)($result['finish_reason'] ?? 'stop'),
                    'input_tokens' => $inTokens,
                    'output_tokens' => $outTokens,
                    'media_units' => $mediaUnits,
                    'usage_units' => $usageUnits,
                    'usage_unit_type' => $usageUnitType,
                    'estimated_cost_usd' => $estUsd,
                    'actual_cost_usd' => $actualUsd,
                    'cost_basis' => $costBasis,
                    'pricing_source' => $pricingSource,
                    'latency_ms' => $latencyMs,
                    'http_status' => (int)($result['http_status'] ?? 200),
                    'output_preview' => mb_substr((string)($result['output_text'] ?? ''), 0, 1000),
                    'media_metadata' => $result['media'] ?? [],
                ]);

                HacosBudgetUsageService::recordUsageLog($db, [
                    'request_id' => $requestId,
                    'run_id' => $runId,
                    'ai_employee_id' => $aiEmployeeId ?: null,
                    'triggered_by_user_id' => $triggeredByUserId,
                    'department_code' => $deptCode,
                    'country_code' => $countryCode,
                    'provider_id' => $providerId,
                    'model_id' => $model['id'],
                    'cost_snapshot_id' => $costSnapshotId,
                    'pricing_version' => $pricingVersion,
                    'capability' => $category,
                    'input_tokens' => $inTokens,
                    'output_tokens' => $outTokens,
                    'cached_tokens' => $cachedTokens,
                    'media_units' => $mediaUnits,
                    'usage_units' => $usageUnits,
                    'usage_unit_type' => $usageUnitType,
                    'estimated_cost_usd' => $estUsd,
                    'actual_cost_usd' => $actualUsd,
                    'cost_basis' => $costBasis,
                    'pricing_basis' => $pricingBasis,
                    'pricing_source' => $pricingSource,
                    'fallback_used' => $failoverUsed,
                    'latency_ms' => $latencyMs,
                    'http_status' => (int)($result['http_status'] ?? 200),
                    'status' => 'success',
                ]);
                HacosBudgetUsageService::settleBudgetReservation($db, $reservationId, $estUsd, $actualUsd);

                return [
                    'ok' => true,
                    'request_id' => $requestId,
                    'task_uuid' => $result['task_uuid'] ?? null,
                    'status' => $result['status'] ?? 'completed',
                    'progress' => $result['progress'] ?? 100,
                    'provider_id' => $providerId,
                    'provider_code' => $model['provider_code'],
                    'vendor_type' => $vendorType,
                    'model_id' => $model['id'],
                    'model_display_name' => $model['display_name'],
                    'category' => $category,
                    'matched_rule_id' => $plan['matched_rule_id'],
                    'matched_assignment_id' => $plan['matched_assignment_id'] ?? null,
                    'matched_source' => $plan['matched_source'],
                    'failover_used' => $failoverUsed,
                    'retry_count' => $attempt,
                    'output_text' => (string)($result['output_text'] ?? ''),
                    'tool_calls' => $result['tool_calls'] ?? [],
                    'raw_assistant_message' => $result['raw_assistant_message'] ?? null,
                    'reasoning_tokens' => (int)($result['reasoning_tokens'] ?? 0),
                    'media' => $result['media'] ?? [],
                    'finish_reason' => (string)($result['finish_reason'] ?? 'stop'),
                    'input_tokens' => $inTokens,
                    'output_tokens' => $outTokens,
                    'cached_tokens' => $cachedTokens,
                    'tokens_used' => $inTokens + $outTokens,
                    'media_units' => $mediaUnits,
                    'usage_units' => $usageUnits,
                    'usage_unit_type' => $usageUnitType,
                    'cost_snapshot_id' => $costSnapshotId,
                    'pricing_version' => $pricingVersion,
                    'pricing_basis' => $pricingBasis,
                    'pricing_source' => $pricingSource,
                    'estimated_cost_usd' => $estUsd,
                    'actual_cost_usd' => $actualUsd,
                    'cost_basis' => $costBasis,
                    'latency_ms' => $latencyMs,
                    'summary' => (string)($result['output_text'] ?: sprintf(
                        'Completed %s via %s (%s) in %dms [retries=%d, %s $%.6f USD].',
                        $category,
                        $model['display_name'],
                        $model['provider_code'],
                        $latencyMs,
                        $attempt,
                        $costBasis,
                        $actualUsd ?? $estUsd
                    )),
                ];
            }

            $lastErrorCode = (string)($result['error_code'] ?? 'PROVIDER_UNAVAILABLE');
            $lastError = (string)($result['message'] ?? 'Provider execution failed.');
            self::recordCircuitFailure($db, $providerId, $lastErrorCode, $lastError, (int)($result['latency_ms'] ?? 0));
            self::recordModelHealthFailure($db, (string)$model['id'], $lastError, (int)($result['latency_ms'] ?? 0));
        }

        HacosBudgetUsageService::releaseBudgetReservation($db, $reservationId, 'released');

        $privateFallback = self::tryPrivateAiStudioFallback(
            $db,
            $category,
            $request,
            $promptText,
            $requestId,
            $runId,
            $aiEmployeeId,
            $triggeredByUserId,
            $deptCode,
            $countryCode,
            $plan,
            $lastErrorCode
        );
        if ($privateFallback !== null) {
            return $privateFallback;
        }

        HacosBudgetUsageService::recordUsageLog($db, [
            'request_id' => $requestId,
            'run_id' => $runId,
            'ai_employee_id' => $aiEmployeeId ?: null,
            'triggered_by_user_id' => $triggeredByUserId,
            'department_code' => $deptCode,
            'country_code' => $countryCode,
            'provider_id' => $selected['provider_id'],
            'model_id' => $selected['id'],
            'capability' => $category,
            'input_tokens' => $estimatedInTokens,
            'output_tokens' => 0,
            'cached_tokens' => 0,
            'fallback_used' => $failoverUsed,
            'estimated_cost_usd' => 0.0,
            'status' => 'failed',
            'error_code' => $lastErrorCode,
        ]);

        return [
            'ok' => false,
            'request_id' => $requestId,
            'error_code' => $lastErrorCode,
            'message' => $lastError,
            'failover_used' => $failoverUsed,
            'private_ai_studio_fallback' => $category === 'text' ? 'no_online_node' : 'unsupported_category',
            'estimated_cost_usd' => 0.0,
            'actual_cost_usd' => null,
        ];
    }

    /**
     * Route text inference to a real, online Private AI Studio node when external models
     * are unavailable, circuit-open, or unfunded. Never fabricates output if no node is online.
     *
     * @param array<string, mixed> $request
     * @param array<string, mixed> $plan
     * @return array<string, mixed>|null
     */
    private static function tryPrivateAiStudioFallback(
        Database $db,
        string $category,
        array $request,
        string $promptText,
        string $requestId,
        ?string $runId,
        string $aiEmployeeId,
        ?string $triggeredByUserId,
        string $deptCode,
        string $countryCode,
        array $plan,
        string $upstreamErrorCode
    ): ?array {
        if ($category !== 'text') {
            return null;
        }
        try {
            $settings = PrivateAiStudioService::getSettings($db);
            $privateOnly = !empty($settings['private_local_models_only']);
            $node = PrivateAiStudioService::findOnlinePrivateInferenceNode($db, $privateOnly);
            if ($node === null) {
                return null;
            }

            $messages = [];
            if (!empty($request['messages']) && is_array($request['messages'])) {
                $messages = $request['messages'];
            } else {
                if (!empty($request['system_prompt'])) {
                    $messages[] = ['role' => 'system', 'content' => (string)$request['system_prompt']];
                }
                if ($promptText !== '') {
                    $messages[] = ['role' => 'user', 'content' => $promptText];
                }
            }
            if (empty($messages)) {
                return null;
            }

            $maxTokens = max(64, min(4096, (int)($request['max_tokens'] ?? 1024)));
            $options = ['max_tokens' => $maxTokens];
            if (isset($request['temperature']) && is_numeric($request['temperature'])) {
                $options['temperature'] = (float)$request['temperature'];
            }

            if (($node['runtime_type'] ?? '') === 'llama_cpp_pull') {
                if (!NodePullQueueService::isNodeFreshlyOnline($node)) {
                    return null;
                }
                $queuedJob = NodePullQueueService::enqueueJob($db, [
                    'request_source' => 'hacos_bridge',
                    'node_id' => (string)$node['id'],
                    'model_name' => (string)($request['private_model_name'] ?? 'windows-local-gguf'),
                    'messages' => $messages,
                    'options' => $options,
                    'created_by_user_id' => $triggeredByUserId,
                ]);
                $done = NodePullQueueService::waitForJobCompletion($db, (string)$queuedJob['id'], 25);
                if (!$done || ($done['status'] ?? '') !== 'completed') {
                    return null;
                }
                $content = (string)($done['result_content'] ?? $done['streamed_content'] ?? '');
                $totalTokens = max(0, (int)($done['total_tokens'] ?? 0));
                $estInTokens = max(1, (int)($done['prompt_tokens'] ?? (int)ceil(strlen($promptText) / 4)));
                $outTokens = max(0, (int)($done['completion_tokens'] ?? (int)ceil(strlen($content) / 4)));
                $latencyMs = max(0, (int)($done['latency_ms'] ?? 0));
                $modelName = (string)($done['model_name'] ?? 'windows-local-gguf');
            } else {
                $adapter = PrivateAiStudioService::resolveAdapterForNode($node, null, $privateOnly);
                $health = $adapter->health();
                if (($health['status'] ?? 'offline') !== 'online') {
                    return null;
                }
                $discovered = is_array($health['loaded_models'] ?? null) ? $health['loaded_models'] : [];
                $modelName = (string)($request['private_model_name'] ?? ($discovered[0]['id'] ?? 'default'));

                $genRes = $adapter->generate([
                    'messages' => $messages,
                    'runtime_model_id' => $modelName,
                    'model_name' => $modelName,
                    'options' => $options,
                ]);
                if (empty($genRes['ok']) || !empty($genRes['is_mock'])) {
                    return null;
                }

                $content = (string)($genRes['content'] ?? '');
                $totalTokens = max(0, (int)($genRes['token_count'] ?? 0));
                $estInTokens = max(1, (int)ceil(strlen($promptText) / 4));
                $outTokens = $totalTokens > $estInTokens ? ($totalTokens - $estInTokens) : max(0, (int)ceil(strlen($content) / 4));
                $latencyMs = max(0, (int)($genRes['latency_ms'] ?? 0));
            }

            HacosBudgetUsageService::recordUsageLog($db, [
                'request_id' => $requestId,
                'run_id' => $runId,
                'ai_employee_id' => $aiEmployeeId ?: null,
                'triggered_by_user_id' => $triggeredByUserId,
                'department_code' => $deptCode,
                'country_code' => $countryCode,
                'capability' => $category,
                'input_tokens' => $estInTokens,
                'output_tokens' => $outTokens,
                'cached_tokens' => 0,
                'fallback_used' => true,
                'estimated_cost_usd' => 0.0,
                'actual_cost_usd' => 0.0,
                'cost_basis' => 'self_hosted',
                'pricing_source' => 'private_ai_studio',
                'latency_ms' => $latencyMs,
                'http_status' => 200,
                'status' => 'success',
            ]);

            return [
                'ok' => true,
                'request_id' => $requestId,
                'task_uuid' => Security::generateUuid(),
                'status' => 'completed',
                'progress' => 100,
                'provider_id' => 'private_ai_studio:' . (string)($node['id'] ?? 'node'),
                'provider_code' => 'PRIVATE_AI_STUDIO',
                'vendor_type' => 'private_ai_studio_fallback',
                'model_id' => $modelName,
                'model_display_name' => (string)($node['name'] ?? 'Private AI Node') . ' (' . $modelName . ')',
                'runtime_node_id' => (string)($node['id'] ?? ''),
                'runtime_type' => (string)($node['runtime_type'] ?? ''),
                'upstream_fallback_reason' => $upstreamErrorCode,
                'category' => $category,
                'matched_rule_id' => $plan['matched_rule_id'] ?? null,
                'matched_assignment_id' => $plan['matched_assignment_id'] ?? null,
                'matched_source' => 'private_ai_studio_fallback',
                'failover_used' => true,
                'retry_count' => 0,
                'output_text' => $content,
                'tool_calls' => [],
                'media' => [],
                'finish_reason' => 'stop',
                'input_tokens' => $estInTokens,
                'output_tokens' => $outTokens,
                'cached_tokens' => 0,
                'tokens_used' => $estInTokens + $outTokens,
                'media_units' => 0,
                'estimated_cost_usd' => 0.0,
                'actual_cost_usd' => 0.0,
                'cost_basis' => 'self_hosted',
                'latency_ms' => $latencyMs,
                'summary' => $content !== '' ? $content : sprintf(
                    'Completed via Private AI Studio fallback (%s / %s) in %dms after %s.',
                    (string)($node['name'] ?? 'node'),
                    $modelName,
                    $latencyMs,
                    $upstreamErrorCode
                ),
            ];
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Poll an async gateway task (e.g. Runware videoInference getResponse) and reconcile cost/media.
     *
     * @return array<string, mixed>
     */
    public static function pollTask(Database $db, array $ctx, string $taskUuid, ?callable $httpTransport = null): array
    {
        $job = $db->fetchOne('SELECT * FROM hacos_ai_gateway_jobs WHERE task_uuid = :tu LIMIT 1', ['tu' => $taskUuid]);
        if (!$job) {
            return ['ok' => false, 'error_code' => 'TASK_NOT_FOUND', 'message' => 'Gateway task_uuid not found.'];
        }
        $row = $db->fetchOne(
            'SELECT m.*, p.provider_code, p.vendor_type, p.base_url, p.auth_mode, p.auth_header_name, p.api_key_encrypted, p.timeout_sec
             FROM hacos_ai_models m
             INNER JOIN hacos_ai_providers p ON p.id = m.provider_id
             WHERE m.id = :mid AND p.id = :pid LIMIT 1',
            ['mid' => $job['model_id'], 'pid' => $job['provider_id']]
        );
        if (!$row) {
            return ['ok' => false, 'error_code' => 'PROVIDER_NOT_FOUND', 'message' => 'Associated provider/model no longer exists.'];
        }

        $adapter = AiAdapterRegistry::resolve((string)($row['vendor_type'] ?? 'runware'));
        $secret = self::resolveProviderSecret($row);
        $res = $adapter->pollTask($row, $row, $taskUuid, $secret, $httpTransport);

        if (!empty($res['ok'])) {
            $status = ($res['status'] ?? 'completed') === 'processing' ? 'processing' : 'completed';
            $actualUsd = isset($res['actual_cost_usd']) && $res['actual_cost_usd'] !== null
                ? round((float)$res['actual_cost_usd'], 6)
                : ($job['actual_cost_usd'] !== null ? (float)$job['actual_cost_usd'] : null);
            $estUsd = (float)($job['estimated_cost_usd'] ?? 0);
            $hasKnownRate = ((float)($row['input_cost_usd'] ?? 0) > 0)
                || ((float)($row['output_cost_usd'] ?? 0) > 0)
                || ((float)($row['unit_cost_usd'] ?? 0) > 0)
                || !empty($row['pricing_verified']);
            $costBasis = $actualUsd !== null
                ? (string)($res['cost_basis'] ?? 'provider_reported')
                : ($hasKnownRate ? 'estimated' : 'unknown');

            try {
                $db->execute(
                    'UPDATE hacos_ai_gateway_jobs
                     SET status = :st, actual_cost_usd = :act, cost_basis = :cb,
                         media_metadata_json = :mm, finish_reason = :fr, latency_ms = :lat
                     WHERE id = :id',
                    [
                        'st' => $status,
                        'act' => $actualUsd,
                        'cb' => $costBasis,
                        'mm' => json_encode($res['media'] ?? []),
                        'fr' => (string)($res['finish_reason'] ?? $status),
                        'lat' => (int)($res['latency_ms'] ?? 0),
                        'id' => $job['id'],
                    ]
                );
                if (!empty($job['request_id'])) {
                    $db->execute(
                        'UPDATE hacos_ai_usage_logs
                         SET actual_cost_usd = :act, cost_basis = :cb, latency_ms = :lat
                         WHERE request_id = :rid',
                        [
                            'act' => $actualUsd,
                            'cb' => $costBasis,
                            'lat' => (int)($res['latency_ms'] ?? 0),
                            'rid' => $job['request_id'],
                        ]
                    );
                    $resRow = $db->fetchOne(
                        'SELECT id FROM hacos_budget_reservations WHERE request_id = :rid LIMIT 1',
                        ['rid' => $job['request_id']]
                    );
                    if ($resRow && !empty($resRow['id'])) {
                        HacosBudgetUsageService::settleBudgetReservation($db, (string)$resRow['id'], $estUsd, $actualUsd);
                    }
                }
            } catch (Throwable) {
            }
        } elseif (empty($res['retryable']) && ($job['status'] ?? '') === 'processing') {
            try {
                $db->execute(
                    'UPDATE hacos_ai_gateway_jobs SET status = "failed", error_code = :ec, error_message = :em WHERE id = :id',
                    [
                        'ec' => substr((string)($res['error_code'] ?? 'POLL_FAILED'), 0, 64),
                        'em' => mb_substr((string)($res['message'] ?? 'Async polling failed'), 0, 250),
                        'id' => $job['id'],
                    ]
                );
            } catch (Throwable) {
            }
        }

        return $res;
    }

    public static function estimateCostUsd(array $model, int $inputTokens, int $outputTokens, int $mediaUnits = 0): float
    {
        $inRate = (float)($model['input_cost_usd'] ?? 0);
        $outRate = (float)($model['output_cost_usd'] ?? 0);
        $unitRate = (float)($model['unit_cost_usd'] ?? 0);
        $unit = (string)($model['pricing_unit'] ?? 'per_1m_tokens');
        $divisor = $unit === 'per_1k_tokens' ? 1000.0 : 1000000.0;
        $unitsMultiplier = max(0, $mediaUnits) ?: 1;
        $cost = (($inputTokens / $divisor) * $inRate) + (($outputTokens / $divisor) * $outRate) + ($unitRate * ($mediaUnits > 0 ? $unitsMultiplier : ($inRate == 0.0 && $outRate == 0.0 ? 1 : 0)));
        return round(max(0.0, $cost), 6);
    }

    public static function resolveProviderSecret(array $providerOrModel): ?string
    {
        if (!empty($providerOrModel['api_key_encrypted'])) {
            $dec = HacosAiProviderService::decryptProviderKey((string)$providerOrModel['api_key_encrypted']);
            if ($dec !== null && $dec !== '') {
                return $dec;
            }
        }
        $vendor = strtolower((string)($providerOrModel['vendor_type'] ?? ''));
        $envMap = [
            'runware' => 'RUNWARE_API_KEY',
            'google_gemini' => 'GEMINI_API_KEY',
            'openai_compatible' => 'OPENAI_API_KEY',
            'anthropic' => 'ANTHROPIC_API_KEY',
        ];
        if (isset($envMap[$vendor])) {
            $val = $_ENV[$envMap[$vendor]] ?? getenv($envMap[$vendor]) ?: '';
            return $val !== '' ? (string)$val : null;
        }
        return null;
    }

    /**
     * Inspect provider circuit breaker and local RPM window without masking the real root cause.
     *
     * @return array{allowed: bool, error_code?: string, message?: string, retry_after_sec?: int}
     */
    public static function inspectCircuitAndRateLimit(Database $db, string $providerId, int $rpmLimit, string $providerCode = 'AI_PROVIDER'): array
    {
        try {
            $circuit = $db->fetchOne('SELECT * FROM hacos_ai_provider_circuits WHERE provider_id = :pid LIMIT 1', ['pid' => $providerId]);
            if (!$circuit) {
                return ['allowed' => true];
            }
            $storedCode = strtoupper(trim((string)($circuit['last_error_code'] ?? '')));
            $storedMsg = trim((string)($circuit['last_error_message'] ?? ''));
            $msgLower = strtolower($storedMsg);
            // Re-classify legacy misclassified credit-exhaustion messages stored before the adapter fix.
            $isCreditMsg = (
                $storedCode === 'AI_INSUFFICIENT_CREDITS'
                || str_contains($msgLower, 'no credits remaining')
                || str_contains($msgLower, 'add credits')
                || str_contains($msgLower, 'insufficient credits')
                || str_contains($msgLower, 'exceeded your current quota')
                || str_contains($msgLower, 'credit balance')
            );
            $isLimitMsg = (
                $storedCode === 'AI_SPENDING_LIMIT_REACHED'
                || str_contains($msgLower, 'spending limit')
                || str_contains($msgLower, 'hard limit reached')
            );
            if (($circuit['circuit_state'] ?? 'closed') === 'open' && !empty($circuit['open_until'])) {
                $openUntilTs = strtotime((string)$circuit['open_until']);
                if ($openUntilTs !== false && $openUntilTs > time()) {
                    $waitSec = max(1, $openUntilTs - time());
                    if ($isCreditMsg) {
                        return [
                            'allowed' => false,
                            'error_code' => 'AI_INSUFFICIENT_CREDITS',
                            'message' => "Provider {$providerCode} has no remaining credits. " . ($storedMsg !== '' ? $storedMsg : 'Add prepaid credits to resume AI execution.'),
                            'retry_after_sec' => $waitSec,
                        ];
                    }
                    if ($isLimitMsg) {
                        return [
                            'allowed' => false,
                            'error_code' => 'AI_SPENDING_LIMIT_REACHED',
                            'message' => "Provider {$providerCode} reached its configured spending limit. " . $storedMsg,
                            'retry_after_sec' => $waitSec,
                        ];
                    }
                    if ($storedCode === 'AI_INVALID_PROJECT_CONFIG') {
                        return [
                            'allowed' => false,
                            'error_code' => 'AI_INVALID_PROJECT_CONFIG',
                            'message' => "Provider {$providerCode} project or organization configuration is invalid. " . $storedMsg,
                            'retry_after_sec' => $waitSec,
                        ];
                    }
                    if ($storedCode === 'AI_AUTH_ERROR') {
                        return [
                            'allowed' => false,
                            'error_code' => 'AI_AUTH_ERROR',
                            'message' => "Provider {$providerCode} authentication failed. " . $storedMsg,
                            'retry_after_sec' => $waitSec,
                        ];
                    }
                    if ($storedCode === 'AI_MODEL_NOT_FOUND') {
                        return [
                            'allowed' => false,
                            'error_code' => 'AI_MODEL_NOT_FOUND',
                            'message' => "Provider {$providerCode} reported the configured model is unavailable. " . $storedMsg,
                            'retry_after_sec' => $waitSec,
                        ];
                    }
                    return [
                        'allowed' => false,
                        'error_code' => 'AI_CIRCUIT_OPEN',
                        'message' => "Provider {$providerCode} circuit breaker is open ({$storedCode})" . ($storedMsg !== '' ? ": {$storedMsg}" : '.'),
                        'retry_after_sec' => $waitSec,
                    ];
                }
                $db->execute('UPDATE hacos_ai_provider_circuits SET circuit_state = "half_open" WHERE provider_id = :pid', ['pid' => $providerId]);
            }
            if (!empty($circuit['rpm_window_start']) && (time() - strtotime((string)$circuit['rpm_window_start'])) < 60) {
                if ((int)($circuit['rpm_window_count'] ?? 0) >= max(1, $rpmLimit)) {
                    return [
                        'allowed' => false,
                        'error_code' => 'AI_RATE_LIMITED',
                        'message' => "Provider {$providerCode} reached its local RPM limit ({$rpmLimit} req/min). Retry shortly.",
                        'retry_after_sec' => 15,
                    ];
                }
            }
        } catch (Throwable) {
            return ['allowed' => true];
        }
        return ['allowed' => true];
    }

    private static function checkCircuitAndRateLimit(Database $db, string $providerId, int $rpmLimit): bool
    {
        return !empty(self::inspectCircuitAndRateLimit($db, $providerId, $rpmLimit)['allowed']);
    }

    private static function recordCircuitSuccess(Database $db, string $providerId, int $latencyMs): void
    {
        try {
            $db->execute(
                'INSERT INTO hacos_ai_provider_circuits
                 (provider_id, circuit_state, consecutive_failures, open_until, last_latency_ms, total_requests, rpm_window_start, rpm_window_count)
                 VALUES (:pid, "closed", 0, NULL, :lat, 1, NOW(), 1)
                 ON DUPLICATE KEY UPDATE
                   circuit_state = "closed",
                   consecutive_failures = 0,
                   open_until = NULL,
                   last_latency_ms = :lat2,
                   total_requests = total_requests + 1,
                   rpm_window_count = IF(rpm_window_start IS NULL OR TIMESTAMPDIFF(SECOND, rpm_window_start, NOW()) >= 60, 1, rpm_window_count + 1),
                   rpm_window_start = IF(rpm_window_start IS NULL OR TIMESTAMPDIFF(SECOND, rpm_window_start, NOW()) >= 60, NOW(), rpm_window_start)',
                ['pid' => $providerId, 'lat' => $latencyMs, 'lat2' => $latencyMs]
            );
            $db->execute(
                'UPDATE hacos_ai_providers SET health_status = "healthy", last_health_check_at = NOW() WHERE id = :pid',
                ['pid' => $providerId]
            );
        } catch (Throwable) {
        }
    }

    private static function recordCircuitFailure(Database $db, string $providerId, string $errorCode, string $message, int $latencyMs): void
    {
        try {
            $existing = $db->fetchOne('SELECT consecutive_failures, failure_threshold FROM hacos_ai_provider_circuits WHERE provider_id = :pid LIMIT 1', ['pid' => $providerId]);
            $fails = (int)($existing['consecutive_failures'] ?? 0) + 1;
            $thresh = max(2, (int)($existing['failure_threshold'] ?? self::DEFAULT_FAILURE_THRESHOLD));
            $state = $fails >= $thresh ? 'open' : 'closed';
            $isBillingCode = in_array($errorCode, ['AI_INSUFFICIENT_CREDITS', 'AI_SPENDING_LIMIT_REACHED', 'AI_INVALID_PROJECT_CONFIG'], true);
            $cooldownSec = $isBillingCode ? 1800 : self::CIRCUIT_COOLDOWN_SEC;
            // Open circuit immediately on non-retryable billing/project failures to stop wasteful retry storms, then half-open probe after cooldown.
            if ($isBillingCode) {
                $state = 'open';
            }
            $openUntil = $state === 'open' ? gmdate('Y-m-d H:i:s', time() + $cooldownSec) : null;

            $db->execute(
                'INSERT INTO hacos_ai_provider_circuits
                 (provider_id, circuit_state, consecutive_failures, failure_threshold, open_until, last_error_code, last_error_message, last_latency_ms, total_requests, total_failures)
                 VALUES (:pid, :st, :cf, :ft, :ou, :ec, :em, :lat, 1, 1)
                 ON DUPLICATE KEY UPDATE
                   circuit_state = :st2,
                   consecutive_failures = consecutive_failures + 1,
                   open_until = :ou2,
                   last_error_code = :ec2,
                   last_error_message = :em2,
                   last_latency_ms = :lat2,
                   total_requests = total_requests + 1,
                   total_failures = total_failures + 1',
                [
                    'pid' => $providerId, 'st' => $state, 'cf' => $fails, 'ft' => $thresh, 'ou' => $openUntil,
                    'ec' => substr($errorCode, 0, 64), 'em' => mb_substr($message, 0, 250), 'lat' => $latencyMs,
                    'st2' => $state, 'ou2' => $openUntil, 'ec2' => substr($errorCode, 0, 64),
                    'em2' => mb_substr($message, 0, 250), 'lat2' => $latencyMs,
                ]
            );
            $health = $state === 'open' ? 'unhealthy' : 'degraded';
            $db->execute(
                'UPDATE hacos_ai_providers SET health_status = :hs, last_health_check_at = NOW(), last_health_message = :hm WHERE id = :pid',
                ['hs' => $health, 'hm' => mb_substr($message, 0, 250), 'pid' => $providerId]
            );
        } catch (Throwable) {
        }
    }

    private static function recordModelHealthSuccess(Database $db, string $modelId, int $latencyMs): void
    {
        try {
            $row = $db->fetchOne('SELECT avg_latency_ms FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
            $prev = (int)($row['avg_latency_ms'] ?? 0);
            $newAvg = $latencyMs > 0 ? ($prev > 0 ? (int)round(($prev + $latencyMs) / 2) : $latencyMs) : $prev;
            $db->execute(
                'UPDATE hacos_ai_models
                 SET health_status = "healthy",
                     last_health_check_at = NOW(),
                     last_health_message = "Gateway execution succeeded",
                     consecutive_failures = 0,
                     avg_latency_ms = :lat,
                     total_requests = total_requests + 1
                 WHERE id = :id',
                ['lat' => $newAvg, 'id' => $modelId]
            );
        } catch (Throwable) {
        }
    }

    private static function recordModelHealthFailure(Database $db, string $modelId, string $message, int $latencyMs): void
    {
        try {
            $row = $db->fetchOne('SELECT consecutive_failures FROM hacos_ai_models WHERE id = :id LIMIT 1', ['id' => $modelId]);
            $fails = (int)($row['consecutive_failures'] ?? 0) + 1;
            $health = $fails >= 3 ? 'unhealthy' : 'degraded';
            $db->execute(
                'UPDATE hacos_ai_models
                 SET health_status = :hs,
                     last_health_check_at = NOW(),
                     last_health_message = :hm,
                     consecutive_failures = consecutive_failures + 1,
                     total_requests = total_requests + 1,
                     total_failures = total_failures + 1,
                     avg_latency_ms = IF(:lat > 0 AND avg_latency_ms = 0, :lat2, avg_latency_ms)
                 WHERE id = :id',
                [
                    'hs' => $health,
                    'hm' => mb_substr($message, 0, 250),
                    'lat' => $latencyMs,
                    'lat2' => $latencyMs,
                    'id' => $modelId,
                ]
            );
        } catch (Throwable) {
        }
    }

    private static function resolveLatestCostSnapshot(Database $db, string $modelId): ?array
    {
        try {
            $row = $db->fetchOne(
                'SELECT id, version_number, pricing_basis, pricing_source
                 FROM hacos_provider_cost_snapshots
                 WHERE model_id = :mid
                 ORDER BY version_number DESC, created_at DESC
                 LIMIT 1',
                ['mid' => $modelId]
            );
            return $row ?: null;
        } catch (Throwable) {
            return null;
        }
    }

    private static function persistGatewayJob(Database $db, array $job): void
    {
        try {
            $db->execute(
                'INSERT INTO hacos_ai_gateway_jobs
                 (id, request_id, task_uuid, provider_id, model_id, cost_snapshot_id, pricing_version,
                  ai_employee_id, department_code, category, status,
                  retry_count, finish_reason, input_tokens, output_tokens, media_units, usage_units, usage_unit_type,
                  estimated_cost_usd, actual_cost_usd, cost_basis, pricing_source, latency_ms, http_status,
                  output_preview, media_metadata_json)
                 VALUES
                 (:id, :rid, :tu, :pid, :mid, :csid, :pver,
                  :eid, :dc, :cat, :st,
                  :rc, :fr, :itok, :otok, :munits, :uunits, :uutype,
                  :est, :act, :cb, :psrc, :lat, :http, :prev, :mm)',
                [
                    'id' => Security::generateUuid(),
                    'rid' => $job['request_id'],
                    'tu' => $job['task_uuid'],
                    'pid' => $job['provider_id'],
                    'mid' => $job['model_id'],
                    'csid' => $job['cost_snapshot_id'] ?? null,
                    'pver' => $job['pricing_version'] ?? null,
                    'eid' => $job['ai_employee_id'],
                    'dc' => $job['department_code'],
                    'cat' => $job['category'],
                    'st' => $job['status'],
                    'rc' => $job['retry_count'],
                    'fr' => $job['finish_reason'],
                    'itok' => $job['input_tokens'],
                    'otok' => $job['output_tokens'],
                    'munits' => $job['media_units'],
                    'uunits' => $job['usage_units'] ?? 0,
                    'uutype' => $job['usage_unit_type'] ?? 'tokens',
                    'est' => $job['estimated_cost_usd'],
                    'act' => $job['actual_cost_usd'],
                    'cb' => $job['cost_basis'],
                    'psrc' => $job['pricing_source'] ?? null,
                    'lat' => $job['latency_ms'],
                    'http' => $job['http_status'],
                    'prev' => $job['output_preview'],
                    'mm' => json_encode($job['media_metadata']),
                ]
            );
        } catch (Throwable) {
        }
    }
}
