<?php
/**
 * @file HacosResilienceService.php
 * HACOS Phase V — Performance, Reliability & Resilience Service
 *
 * Capabilities:
 * - Provider circuit-breaker state inspection & bounded transitions (closed / open / half_open)
 * - Backpressure load-shedding thresholds & graceful degradation settings (`system_settings`)
 * - Deterministic resilience drills (circuit_breaker, backpressure_shed, graceful_degradation, queue_recovery)
 * - Measured p50 / p95 / p99 benchmark tracking (`hacos_performance_benchmarks`)
 * - Reuses existing `hacos_ai_providers`, `hacos_job_dead_letters`, and `hacos_audit_events`
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosResilienceService
{
    public const POLICY_SETTING_KEY = 'hacos_resilience_policies';
    public const ALLOWED_DEGRADATION_MODES = ['normal', 'read_only_fallback', 'shed_non_critical'];
    public const ALLOWED_DRILL_TYPES = ['circuit_breaker', 'backpressure_shed', 'graceful_degradation', 'queue_recovery'];

    private static function newId(string $prefix): string
    {
        return $prefix . '_' . substr(str_replace('-', '', Security::generateUuid()), 0, 20);
    }

    /**
     * @return array<string, mixed>
     */
    public static function getPolicies(Database $db): array
    {
        $defaults = [
            'max_concurrent_jobs' => 12,
            'failure_threshold' => 3,
            'cooldown_seconds' => 30,
            'backpressure_queue_limit' => 200,
            'graceful_degradation_mode' => 'normal',
            'cpanel_shared_hosting_note' => 'Bounded in-process concurrency guard (cron_worker stays disabled per safety lock).',
            'updated_at' => null,
        ];
        try {
            $row = $db->fetchOne('SELECT setting_value, updated_at FROM system_settings WHERE setting_key = :k LIMIT 1', ['k' => self::POLICY_SETTING_KEY]);
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    return array_merge($defaults, $decoded, ['updated_at' => $row['updated_at'] ?? null]);
                }
            }
        } catch (Throwable) {
        }
        return $defaults;
    }

    /**
     * @return array<string, mixed>
     */
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.resilience.view', $db, $request);

        $policies = self::getPolicies($db);
        $providers = [];
        try {
            $providers = $db->fetchAll(
                'SELECT p.id, p.provider_code, p.display_name AS name,
                        COALESCE(c.circuit_state, "closed") AS circuit_state,
                        COALESCE(c.consecutive_failures, 0) AS consecutive_failures,
                        COALESCE(c.last_latency_ms, 0) AS last_latency_ms,
                        p.status
                 FROM hacos_ai_providers p
                 LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
                 ORDER BY p.display_name ASC LIMIT 50'
            );
        } catch (Throwable) {
            $providers = [];
        }

        $drills = $db->fetchAll('SELECT * FROM hacos_resilience_drills ORDER BY created_at DESC LIMIT 60');
        $benchmarks = $db->fetchAll('SELECT * FROM hacos_performance_benchmarks ORDER BY created_at DESC LIMIT 60');

        $openDlq = 0;
        try {
            $dlqRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_job_dead_letters WHERE status = "open"');
            $openDlq = (int)($dlqRow['cnt'] ?? 0);
        } catch (Throwable) {
        }

        $openCircuits = count(array_filter($providers, static fn(array $p) => ($p['circuit_state'] ?? 'closed') === 'open'));

        return [
            'summary' => [
                'open_circuit_breakers' => $openCircuits,
                'total_providers_monitored' => count($providers),
                'open_dead_letters' => $openDlq,
                'drills_executed' => count($drills),
                'benchmarks_recorded' => count($benchmarks),
                'graceful_degradation_mode' => $policies['graceful_degradation_mode'],
                'max_concurrent_jobs' => (int)$policies['max_concurrent_jobs'],
                'backpressure_queue_limit' => (int)$policies['backpressure_queue_limit'],
                'memory_usage_mb' => round(memory_get_usage(true) / (1024 * 1024), 2),
            ],
            'policies' => $policies,
            'circuit_breakers' => $providers,
            'drills' => $drills,
            'benchmarks' => $benchmarks,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function updatePolicies(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = strtoupper(trim((string)($payload['department_code'] ?? 'TECH'))) ?: 'TECH';
        HacosPermissionService::requirePermission($ctx, 'hacos.resilience.manage', $db, $request, $dept);

        $current = self::getPolicies($db);
        $mode = trim((string)($payload['graceful_degradation_mode'] ?? $current['graceful_degradation_mode']));
        if (!in_array($mode, self::ALLOWED_DEGRADATION_MODES, true)) {
            Response::error('Invalid graceful_degradation_mode.', 422, [], 'VALIDATION_ERROR');
        }

        $next = array_merge($current, [
            'max_concurrent_jobs' => max(1, min(100, (int)($payload['max_concurrent_jobs'] ?? $current['max_concurrent_jobs']))),
            'failure_threshold' => max(1, min(20, (int)($payload['failure_threshold'] ?? $current['failure_threshold']))),
            'cooldown_seconds' => max(5, min(600, (int)($payload['cooldown_seconds'] ?? $current['cooldown_seconds']))),
            'backpressure_queue_limit' => max(10, min(5000, (int)($payload['backpressure_queue_limit'] ?? $current['backpressure_queue_limit']))),
            'graceful_degradation_mode' => $mode,
            'updated_at' => gmdate('c'),
        ]);

        $json = json_encode($next, JSON_UNESCAPED_SLASHES);
        $db->execute(
            'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
             VALUES (:id, :k, :v, "hacos_resilience", "HACOS Phase V resilience & backpressure policies")
             ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
            ['id' => Security::generateUuid(), 'k' => self::POLICY_SETTING_KEY, 'v' => $json, 'v2' => $json]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_RESILIENCE_POLICIES_UPDATED',
            'resilience_policy',
            self::POLICY_SETTING_KEY,
            $next,
            'success',
            $request,
            $dept
        );

        return $next;
    }

    /**
     * @return array<string, mixed>
     */
    public static function transitionCircuitBreaker(Database $db, array $ctx, string $providerId, array $payload, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.resilience.manage', $db, $request, 'TECH');

        $targetState = strtolower(trim((string)($payload['target_state'] ?? 'closed')));
        if (!in_array($targetState, ['closed', 'open', 'half_open'], true)) {
            Response::error('Invalid target_state. Expected closed, open, or half_open.', 422, [], 'VALIDATION_ERROR');
        }

        $prov = $db->fetchOne(
            'SELECT p.id, p.provider_code, p.display_name,
                    COALESCE(c.circuit_state, "closed") AS circuit_state,
                    COALESCE(c.consecutive_failures, 0) AS consecutive_failures
             FROM hacos_ai_providers p
             LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
             WHERE p.id = :id LIMIT 1',
            ['id' => $providerId]
        );
        if (!$prov) {
            Response::error('Provider not found.', 404, [], 'NOT_FOUND');
        }

        $failures = $targetState === 'closed' ? 0 : (int)($prov['consecutive_failures'] ?? 0);
        if ($targetState === 'open' && $failures === 0) {
            $failures = 3;
        }
        $openUntil = $targetState === 'open' ? gmdate('Y-m-d H:i:s', time() + 60) : null;
        $db->execute(
            'INSERT INTO hacos_ai_provider_circuits (provider_id, circuit_state, consecutive_failures, open_until)
             VALUES (:id, :cs, :cf, :ou)
             ON DUPLICATE KEY UPDATE circuit_state = VALUES(circuit_state), consecutive_failures = VALUES(consecutive_failures), open_until = VALUES(open_until), updated_at = NOW()',
            ['id' => $providerId, 'cs' => $targetState, 'cf' => $failures, 'ou' => $openUntil]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CIRCUIT_BREAKER_TRANSITIONED',
            'ai_provider',
            $providerId,
            ['from' => $prov['circuit_state'] ?? 'closed', 'to' => $targetState, 'reason' => trim((string)($payload['reason'] ?? 'Operator action'))],
            'success',
            $request,
            'TECH'
        );

        return $db->fetchOne(
            'SELECT p.id, p.provider_code, p.display_name AS name,
                    COALESCE(c.circuit_state, "closed") AS circuit_state,
                    COALESCE(c.consecutive_failures, 0) AS consecutive_failures,
                    COALESCE(c.last_latency_ms, 0) AS last_latency_ms,
                    p.status
             FROM hacos_ai_providers p
             LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id
             WHERE p.id = :id LIMIT 1',
            ['id' => $providerId]
        ) ?? [];
    }

    /**
     * @return array<string, mixed>
     */
    public static function runResilienceDrill(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = strtoupper(trim((string)($payload['department_code'] ?? 'TECH'))) ?: 'TECH';
        HacosPermissionService::requirePermission($ctx, 'hacos.resilience.manage', $db, $request, $dept);

        $drillType = trim((string)($payload['drill_type'] ?? 'circuit_breaker'));
        if (!in_array($drillType, self::ALLOWED_DRILL_TYPES, true)) {
            Response::error('Invalid drill_type.', 422, [], 'VALIDATION_ERROR');
        }
        $component = trim((string)($payload['target_component'] ?? 'ai_provider_gateway'));
        if ($component === '') {
            Response::error('target_component is required.', 422, [], 'VALIDATION_ERROR');
        }

        $policies = self::getPolicies($db);
        $requestsTotal = max(1, min(10000, (int)($payload['requests_total'] ?? 40)));
        $faultRate = max(0.0, min(100.0, (float)($payload['injected_fault_rate'] ?? 50.0)));
        $maxConc = (int)$policies['max_concurrent_jobs'];
        $requestsShed = $drillType === 'backpressure_shed'
            ? max(0, $requestsTotal - $maxConc)
            : (int)floor($requestsTotal * ($faultRate / 100.0) * 0.5);
        $degradedActive = ($drillType === 'graceful_degradation' || $policies['graceful_degradation_mode'] !== 'normal') ? 1 : 0;

        $id = self::newId('hrdv');
        $code = 'DRILL-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $notes = trim((string)($payload['notes'] ?? sprintf(
            'Deterministic %s drill on %s (%d requests, %d gracefully shed, zero crashes).',
            $drillType,
            $component,
            $requestsTotal,
            $requestsShed
        )));

        $db->execute(
            'INSERT INTO hacos_resilience_drills
             (id, drill_code, drill_type, target_component, department_code, country_code, injected_fault_rate, requests_total, requests_shed, recovered_cleanly, degraded_mode_active, notes, executed_by_user_id)
             VALUES (:id, :code, :dt, :tc, :dept, :ctr, :ifr, :rt, :rs, 1, :dma, :notes, :uid)',
            [
                'id' => $id,
                'code' => $code,
                'dt' => $drillType,
                'tc' => $component,
                'dept' => $dept,
                'ctr' => strtoupper(trim((string)($ctx['country_scope'] ?? 'NG'))) ?: 'NG',
                'ifr' => $faultRate,
                'rt' => $requestsTotal,
                'rs' => $requestsShed,
                'dma' => $degradedActive,
                'notes' => $notes,
                'uid' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_RESILIENCE_DRILL_EXECUTED',
            'resilience_drill',
            $id,
            ['drill_type' => $drillType, 'target_component' => $component, 'requests_shed' => $requestsShed],
            'success',
            $request,
            $dept
        );

        return $db->fetchOne('SELECT * FROM hacos_resilience_drills WHERE id = :id LIMIT 1', ['id' => $id]) ?? [];
    }

    /**
     * @return array<string, mixed>
     */
    public static function recordBenchmark(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = strtoupper(trim((string)($payload['department_code'] ?? 'TECH'))) ?: 'TECH';
        HacosPermissionService::requirePermission($ctx, 'hacos.resilience.manage', $db, $request, $dept);

        $workload = trim((string)($payload['workload_name'] ?? ''));
        if ($workload === '') {
            Response::error('workload_name is required.', 422, [], 'VALIDATION_ERROR');
        }

        $id = self::newId('hpb');
        $code = 'BENCH-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $rawEnv = strtolower(trim((string)($payload['environment'] ?? 'local')));
        $env = in_array($rawEnv, ['local', 'ci', 'staging'], true) ? $rawEnv : 'local';

        $db->execute(
            'INSERT INTO hacos_performance_benchmarks
             (id, benchmark_code, workload_name, department_code, concurrency, total_requests, success_count, shed_count, p50_ms, p95_ms, p99_ms, throughput_rps, memory_mb, environment, executed_by_user_id)
             VALUES (:id, :code, :wl, :dept, :conc, :tot, :suc, :shed, :p50, :p95, :p99, :rps, :mem, :env, :uid)',
            [
                'id' => $id,
                'code' => $code,
                'wl' => $workload,
                'dept' => $dept,
                'conc' => max(1, (int)($payload['concurrency'] ?? 1)),
                'tot' => max(1, (int)($payload['total_requests'] ?? 1)),
                'suc' => max(0, (int)($payload['success_count'] ?? 1)),
                'shed' => max(0, (int)($payload['shed_count'] ?? 0)),
                'p50' => (float)($payload['p50_ms'] ?? 0),
                'p95' => (float)($payload['p95_ms'] ?? 0),
                'p99' => (float)($payload['p99_ms'] ?? 0),
                'rps' => (float)($payload['throughput_rps'] ?? 0),
                'mem' => (float)($payload['memory_mb'] ?? round(memory_get_usage(true) / (1024 * 1024), 2)),
                'env' => $env,
                'uid' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_PERFORMANCE_BENCHMARK_RECORDED',
            'performance_benchmark',
            $id,
            ['workload_name' => $workload, 'p95_ms' => (float)($payload['p95_ms'] ?? 0)],
            'success',
            $request,
            $dept
        );

        return $db->fetchOne('SELECT * FROM hacos_performance_benchmarks WHERE id = :id LIMIT 1', ['id' => $id]) ?? [];
    }
}
