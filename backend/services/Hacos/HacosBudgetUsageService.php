<?php
/**
 * @file HacosBudgetUsageService.php
 * HACOS Phase E — AI Budgets, Hard-Stop Enforcement, Usage Ledger & Performance Analytics.
 *
 * Guarantees:
 * - Tracks spend caps across global, department, ai_employee, provider, and model scopes.
 * - Clearly separates `estimated_cost_usd` from provider-reported/reconciled `actual_cost_usd`.
 * - Enforces warning thresholds + hard-stop blocks prior to provider invocation.
 * - Exceptional budget increases route through Tier-4 CEO approval workflows.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosBudgetUsageService
{
    public const VALID_SCOPES = ['global', 'department', 'ai_employee', 'provider', 'model'];
    public const VALID_PERIODS = ['daily', 'monthly'];
    public const VALID_STATUSES = ['active', 'paused', 'locked', 'archived'];

    /**
     * Check active budget ceilings across all applicable scopes BEFORE dispatching an AI request.
     *
     * @return array<string, mixed>
     */
    public static function checkBudgetAvailability(
        Database $db,
        string $aiEmployeeId,
        string $deptCode,
        string $providerId,
        string $modelId,
        float $estimatedCostUsd
    ): array {
        $todayKey = gmdate('Y-m-d');
        $monthKey = gmdate('Y-m');
        $cleanDept = strtoupper(trim($deptCode));
        $cleanEmpId = trim($aiEmployeeId);

        // 1. Check inline AI employee daily/monthly limits first
        if ($cleanEmpId !== '') {
            $ai = $db->fetchOne(
                'SELECT id, employee_code, department_code, budget_daily_usd, budget_monthly_usd, status FROM hacos_ai_employees WHERE id = :id LIMIT 1',
                ['id' => $cleanEmpId]
            );
            if ($ai) {
                $dailyCap = (float)($ai['budget_daily_usd'] ?? 0);
                $monthlyCap = (float)($ai['budget_monthly_usd'] ?? 0);
                $empSpend = $db->fetchOne(
                    'SELECT
                        COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS today_spend,
                        COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS month_spend
                     FROM hacos_ai_usage_logs
                     WHERE ai_employee_id = :eid AND status = "success"',
                    ['mk' => $monthKey, 'eid' => $cleanEmpId]
                );
                $empRes = $db->fetchOne(
                    'SELECT
                        COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN reserved_usd ELSE 0 END), 0) AS today_res,
                        COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN reserved_usd ELSE 0 END), 0) AS month_res
                     FROM hacos_budget_reservations
                     WHERE ai_employee_id = :eid AND status = "reserved"',
                    ['mk' => $monthKey, 'eid' => $cleanEmpId]
                );
                $todaySpent = (float)($empSpend['today_spend'] ?? 0) + (float)($empRes['today_res'] ?? 0);
                $monthSpent = (float)($empSpend['month_spend'] ?? 0) + (float)($empRes['month_res'] ?? 0);

                if ($dailyCap > 0 && ($todaySpent + $estimatedCostUsd) > $dailyCap) {
                    $msg = sprintf(
                        'AI Employee daily budget cap exceeded ($%.4f spent + $%.4f est > $%.4f limit).',
                        $todaySpent,
                        $estimatedCostUsd,
                        $dailyCap
                    );
                    self::recordBudgetAlert($db, [
                        'scope_type' => 'ai_employee',
                        'scope_id' => $cleanEmpId,
                        'ai_employee_id' => $cleanEmpId,
                        'department_code' => $cleanDept ?: (string)($ai['department_code'] ?? ''),
                        'alert_type' => 'employee_limit_exceeded',
                        'utilization_pct' => round((($todaySpent + $estimatedCostUsd) / $dailyCap) * 100.0, 2),
                        'limit_usd' => $dailyCap,
                        'spent_usd' => $todaySpent,
                        'message' => $msg,
                    ]);
                    return [
                        'allowed' => false,
                        'code' => 'AI_DAILY_BUDGET_EXCEEDED',
                        'message' => $msg,
                    ];
                }
                if ($monthlyCap > 0 && ($monthSpent + $estimatedCostUsd) > $monthlyCap) {
                    $msg = sprintf(
                        'AI Employee monthly budget cap exceeded ($%.4f spent + $%.4f est > $%.4f limit).',
                        $monthSpent,
                        $estimatedCostUsd,
                        $monthlyCap
                    );
                    self::recordBudgetAlert($db, [
                        'scope_type' => 'ai_employee',
                        'scope_id' => $cleanEmpId,
                        'ai_employee_id' => $cleanEmpId,
                        'department_code' => $cleanDept ?: (string)($ai['department_code'] ?? ''),
                        'alert_type' => 'employee_limit_exceeded',
                        'utilization_pct' => round((($monthSpent + $estimatedCostUsd) / $monthlyCap) * 100.0, 2),
                        'limit_usd' => $monthlyCap,
                        'spent_usd' => $monthSpent,
                        'message' => $msg,
                    ]);
                    return [
                        'allowed' => false,
                        'code' => 'AI_MONTHLY_BUDGET_EXCEEDED',
                        'message' => $msg,
                    ];
                }
            }
        }

        // 2. Check configured hacos_budgets across global, department, ai_employee, provider, model
        $budgets = $db->fetchAll(
            'SELECT * FROM hacos_budgets
             WHERE status IN ("active", "locked")
               AND (
                   (scope_type = "global" AND scope_id = "GLOBAL")
                   OR (scope_type = "department" AND scope_id = :dc)
                   OR (scope_type = "ai_employee" AND scope_id = :eid AND :eid2 != "")
                   OR (scope_type = "provider" AND scope_id = :pid AND :pid2 != "")
                   OR (scope_type = "model" AND scope_id = :mid AND :mid2 != "")
               )
               AND period_key IN (:pk_day, :pk_month)',
            [
                'dc' => $cleanDept,
                'eid' => $cleanEmpId,
                'eid2' => $cleanEmpId,
                'pid' => $providerId,
                'pid2' => $providerId,
                'mid' => $modelId,
                'mid2' => $modelId,
                'pk_day' => $todayKey,
                'pk_month' => $monthKey,
            ]
        );

        foreach ($budgets as $b) {
            if (($b['status'] ?? '') === 'locked') {
                return [
                    'allowed' => false,
                    'code' => 'BUDGET_SCOPE_LOCKED',
                    'message' => sprintf("Budget '%s' (%s:%s) is locked.", $b['budget_code'], $b['scope_type'], $b['scope_id']),
                ];
            }
            $limit = (float)($b['limit_usd'] ?? 0);
            $spent = max((float)($b['spent_estimated_usd'] ?? 0), (float)($b['spent_actual_usd'] ?? 0)) + (float)($b['reserved_usd'] ?? 0);
            $projected = $spent + $estimatedCostUsd;
            $utilPct = $limit > 0 ? round(($projected / $limit) * 100.0, 2) : 0.0;

            if ($limit > 0 && $projected > $limit && !empty($b['hard_stop_enabled'])) {
                $msg = sprintf(
                    "Hard stop enforced on budget '%s' (%s:%s): $%.4f + $%.4f exceeds $%.4f limit.",
                    $b['budget_code'],
                    $b['scope_type'],
                    $b['scope_id'],
                    $spent,
                    $estimatedCostUsd,
                    $limit
                );
                self::recordBudgetAlert($db, [
                    'budget_id' => (string)$b['id'],
                    'budget_code' => (string)$b['budget_code'],
                    'scope_type' => (string)$b['scope_type'],
                    'scope_id' => (string)$b['scope_id'],
                    'ai_employee_id' => $cleanEmpId !== '' ? $cleanEmpId : null,
                    'department_code' => $b['scope_type'] === 'department' ? (string)$b['scope_id'] : ($cleanDept ?: null),
                    'alert_type' => 'hard_stop_blocked',
                    'utilization_pct' => $utilPct,
                    'limit_usd' => $limit,
                    'spent_usd' => $spent,
                    'message' => $msg,
                ]);
                return [
                    'allowed' => false,
                    'code' => 'BUDGET_HARD_STOP_REACHED',
                    'message' => $msg,
                ];
            }

            // Threshold warning audit trigger (non-blocking)
            $warnPct = max(1, min(100, (int)($b['warning_threshold_pct'] ?? 80)));
            if ($limit > 0 && $utilPct >= $warnPct) {
                try {
                    $db->execute('UPDATE hacos_budgets SET last_warning_at = NOW() WHERE id = :id', ['id' => $b['id']]);
                } catch (Throwable) {
                }
                self::recordBudgetAlert($db, [
                    'budget_id' => (string)$b['id'],
                    'budget_code' => (string)$b['budget_code'],
                    'scope_type' => (string)$b['scope_type'],
                    'scope_id' => (string)$b['scope_id'],
                    'ai_employee_id' => $cleanEmpId !== '' ? $cleanEmpId : null,
                    'department_code' => $b['scope_type'] === 'department' ? (string)$b['scope_id'] : ($cleanDept ?: null),
                    'alert_type' => 'warning_threshold',
                    'utilization_pct' => $utilPct,
                    'limit_usd' => $limit,
                    'spent_usd' => $spent,
                    'message' => sprintf(
                        "Budget '%s' (%s:%s) reached %.1f%% utilization ($%.4f / $%.4f).",
                        $b['budget_code'],
                        $b['scope_type'],
                        $b['scope_id'],
                        $utilPct,
                        $projected,
                        $limit
                    ),
                ]);
            }
        }

        return ['allowed' => true, 'code' => 'OK', 'message' => 'Budget available'];
    }

    /**
     * Atomically lock applicable budget scopes & AI employee caps, validate hard stops,
     * enforce optional idempotency_key, and insert an in-flight reservation inside a transaction.
     *
     * @return array<string, mixed>
     */
    public static function reserveBudgetAtomically(
        Database $db,
        string $requestId,
        ?string $idempotencyKey,
        string $aiEmployeeId,
        string $deptCode,
        string $providerId,
        string $modelId,
        float $estimatedCostUsd
    ): array {
        $todayKey = gmdate('Y-m-d');
        $monthKey = gmdate('Y-m');
        $cleanDept = strtoupper(trim($deptCode)) ?: 'EXEC';
        $cleanEmpId = trim($aiEmployeeId);
        $cleanIdem = $idempotencyKey !== null && trim($idempotencyKey) !== '' ? substr(trim($idempotencyKey), 0, 120) : null;
        $reserveUsd = round(max(0.0, $estimatedCostUsd), 6);
        $pendingAlerts = [];

        $outcome = $db->withTransaction(function (Database $txDb) use (
            $requestId,
            $cleanIdem,
            $cleanEmpId,
            $cleanDept,
            $providerId,
            $modelId,
            $reserveUsd,
            $todayKey,
            $monthKey,
            &$pendingAlerts
        ): array {
            if ($cleanIdem !== null) {
                $existingRes = $txDb->fetchOne(
                    'SELECT * FROM hacos_budget_reservations WHERE idempotency_key = :ik LIMIT 1 FOR UPDATE',
                    ['ik' => $cleanIdem]
                );
                if ($existingRes) {
                    if (($existingRes['status'] ?? '') === 'settled') {
                        return [
                            'allowed' => false,
                            'idempotent_settled' => true,
                            'code' => 'IDEMPOTENT_ALREADY_SETTLED',
                            'message' => 'Request already completed for this idempotency_key.',
                            'reservation' => $existingRes,
                        ];
                    }
                    if (($existingRes['status'] ?? '') === 'reserved') {
                        return [
                            'allowed' => false,
                            'code' => 'DUPLICATE_INFLIGHT_REQUEST',
                            'message' => 'A matching request with this idempotency_key is already in progress.',
                        ];
                    }
                }
            }

            if ($cleanEmpId !== '') {
                $ai = $txDb->fetchOne(
                    'SELECT id, employee_code, department_code, budget_daily_usd, budget_monthly_usd FROM hacos_ai_employees WHERE id = :id LIMIT 1 FOR UPDATE',
                    ['id' => $cleanEmpId]
                );
                if ($ai) {
                    $dailyCap = (float)($ai['budget_daily_usd'] ?? 0);
                    $monthlyCap = (float)($ai['budget_monthly_usd'] ?? 0);
                    $empSpend = $txDb->fetchOne(
                        'SELECT
                            COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS today_spend,
                            COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS month_spend
                         FROM hacos_ai_usage_logs
                         WHERE ai_employee_id = :eid AND status = "success"',
                        ['mk' => $monthKey, 'eid' => $cleanEmpId]
                    );
                    $empRes = $txDb->fetchOne(
                        'SELECT
                            COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN reserved_usd ELSE 0 END), 0) AS today_res,
                            COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN reserved_usd ELSE 0 END), 0) AS month_res
                         FROM hacos_budget_reservations
                         WHERE ai_employee_id = :eid AND status = "reserved"',
                        ['mk' => $monthKey, 'eid' => $cleanEmpId]
                    );
                    $todaySpent = (float)($empSpend['today_spend'] ?? 0) + (float)($empRes['today_res'] ?? 0);
                    $monthSpent = (float)($empSpend['month_spend'] ?? 0) + (float)($empRes['month_res'] ?? 0);

                    if ($dailyCap > 0 && ($todaySpent + $reserveUsd) > $dailyCap) {
                        $msg = sprintf('AI Employee daily budget cap exceeded ($%.4f spent/reserved + $%.4f est > $%.4f limit).', $todaySpent, $reserveUsd, $dailyCap);
                        $pendingAlerts[] = [
                            'scope_type' => 'ai_employee',
                            'scope_id' => $cleanEmpId,
                            'ai_employee_id' => $cleanEmpId,
                            'department_code' => $cleanDept ?: (string)($ai['department_code'] ?? ''),
                            'alert_type' => 'employee_limit_exceeded',
                            'utilization_pct' => round((($todaySpent + $reserveUsd) / $dailyCap) * 100.0, 2),
                            'limit_usd' => $dailyCap,
                            'spent_usd' => $todaySpent,
                            'message' => $msg,
                        ];
                        return ['allowed' => false, 'code' => 'AI_DAILY_BUDGET_EXCEEDED', 'message' => $msg];
                    }
                    if ($monthlyCap > 0 && ($monthSpent + $reserveUsd) > $monthlyCap) {
                        $msg = sprintf('AI Employee monthly budget cap exceeded ($%.4f spent/reserved + $%.4f est > $%.4f limit).', $monthSpent, $reserveUsd, $monthlyCap);
                        $pendingAlerts[] = [
                            'scope_type' => 'ai_employee',
                            'scope_id' => $cleanEmpId,
                            'ai_employee_id' => $cleanEmpId,
                            'department_code' => $cleanDept ?: (string)($ai['department_code'] ?? ''),
                            'alert_type' => 'employee_limit_exceeded',
                            'utilization_pct' => round((($monthSpent + $reserveUsd) / $monthlyCap) * 100.0, 2),
                            'limit_usd' => $monthlyCap,
                            'spent_usd' => $monthSpent,
                            'message' => $msg,
                        ];
                        return ['allowed' => false, 'code' => 'AI_MONTHLY_BUDGET_EXCEEDED', 'message' => $msg];
                    }
                }
            }

            $budgets = $txDb->fetchAll(
                'SELECT * FROM hacos_budgets
                 WHERE status IN ("active", "locked")
                   AND (
                       (scope_type = "global" AND scope_id = "GLOBAL")
                       OR (scope_type = "department" AND scope_id = :dc)
                       OR (scope_type = "ai_employee" AND scope_id = :eid AND :eid2 != "")
                       OR (scope_type = "provider" AND scope_id = :pid AND :pid2 != "")
                       OR (scope_type = "model" AND scope_id = :mid AND :mid2 != "")
                   )
                   AND period_key IN (:pk_day, :pk_month)
                 ORDER BY id ASC
                 FOR UPDATE',
                [
                    'dc' => $cleanDept,
                    'eid' => $cleanEmpId,
                    'eid2' => $cleanEmpId,
                    'pid' => $providerId,
                    'pid2' => $providerId,
                    'mid' => $modelId,
                    'mid2' => $modelId,
                    'pk_day' => $todayKey,
                    'pk_month' => $monthKey,
                ]
            );

            $activeIds = [];
            foreach ($budgets as $b) {
                if (($b['status'] ?? '') === 'locked') {
                    return [
                        'allowed' => false,
                        'code' => 'BUDGET_SCOPE_LOCKED',
                        'message' => sprintf("Budget '%s' (%s:%s) is locked.", $b['budget_code'], $b['scope_type'], $b['scope_id']),
                    ];
                }
                $limit = (float)($b['limit_usd'] ?? 0);
                $spent = max((float)($b['spent_estimated_usd'] ?? 0), (float)($b['spent_actual_usd'] ?? 0)) + (float)($b['reserved_usd'] ?? 0);
                $projected = $spent + $reserveUsd;
                $utilPct = $limit > 0 ? round(($projected / $limit) * 100.0, 2) : 0.0;

                if ($limit > 0 && $projected > $limit && !empty($b['hard_stop_enabled'])) {
                    $msg = sprintf("Hard stop enforced on budget '%s' (%s:%s): $%.4f + $%.4f exceeds $%.4f limit.", $b['budget_code'], $b['scope_type'], $b['scope_id'], $spent, $reserveUsd, $limit);
                    $pendingAlerts[] = [
                        'budget_id' => (string)$b['id'],
                        'budget_code' => (string)$b['budget_code'],
                        'scope_type' => (string)$b['scope_type'],
                        'scope_id' => (string)$b['scope_id'],
                        'ai_employee_id' => $cleanEmpId !== '' ? $cleanEmpId : null,
                        'department_code' => $b['scope_type'] === 'department' ? (string)$b['scope_id'] : ($cleanDept ?: null),
                        'alert_type' => 'hard_stop_blocked',
                        'utilization_pct' => $utilPct,
                        'limit_usd' => $limit,
                        'spent_usd' => $spent,
                        'message' => $msg,
                    ];
                    return ['allowed' => false, 'code' => 'BUDGET_HARD_STOP_REACHED', 'message' => $msg];
                }

                $warnPct = max(1, min(100, (int)($b['warning_threshold_pct'] ?? 80)));
                if ($limit > 0 && $utilPct >= $warnPct) {
                    $txDb->execute('UPDATE hacos_budgets SET last_warning_at = NOW() WHERE id = :id', ['id' => $b['id']]);
                    $pendingAlerts[] = [
                        'budget_id' => (string)$b['id'],
                        'budget_code' => (string)$b['budget_code'],
                        'scope_type' => (string)$b['scope_type'],
                        'scope_id' => (string)$b['scope_id'],
                        'ai_employee_id' => $cleanEmpId !== '' ? $cleanEmpId : null,
                        'department_code' => $b['scope_type'] === 'department' ? (string)$b['scope_id'] : ($cleanDept ?: null),
                        'alert_type' => 'warning_threshold',
                        'utilization_pct' => $utilPct,
                        'limit_usd' => $limit,
                        'spent_usd' => $spent,
                        'message' => sprintf("Budget '%s' (%s:%s) reached %.1f%% utilization ($%.4f / $%.4f).", $b['budget_code'], $b['scope_type'], $b['scope_id'], $utilPct, $projected, $limit),
                    ];
                }
                $activeIds[] = (string)$b['id'];
            }

            $resId = 'bres_' . substr(bin2hex(random_bytes(8)), 0, 14);
            $txDb->execute(
                'INSERT INTO hacos_budget_reservations
                 (id, request_id, idempotency_key, ai_employee_id, department_code, provider_id, model_id, reserved_usd, status)
                 VALUES (:id, :rid, :ik, :eid, :dc, :pid, :mid, :rusd, "reserved")',
                [
                    'id' => $resId,
                    'rid' => substr($requestId, 0, 120),
                    'ik' => $cleanIdem,
                    'eid' => $cleanEmpId !== '' ? $cleanEmpId : null,
                    'dc' => $cleanDept,
                    'pid' => $providerId ?: null,
                    'mid' => $modelId ?: null,
                    'rusd' => $reserveUsd,
                ]
            );
            foreach ($activeIds as $bid) {
                $txDb->execute(
                    'UPDATE hacos_budgets SET reserved_usd = reserved_usd + :rusd WHERE id = :bid',
                    ['rusd' => $reserveUsd, 'bid' => $bid]
                );
            }

            return [
                'allowed' => true,
                'code' => 'OK',
                'message' => 'Budget reserved atomically',
                'reservation_id' => $resId,
                'reserved_usd' => $reserveUsd,
            ];
        });

        foreach ($pendingAlerts as $al) {
            self::recordBudgetAlert($db, $al);
        }
        return $outcome;
    }

    /**
     * Re-validate & move an active reservation to a failover candidate's provider/model/cost atomically.
     *
     * @return array<string, mixed>
     */
    public static function reallocateReservationForFailover(
        Database $db,
        string $reservationId,
        string $aiEmployeeId,
        string $deptCode,
        string $newProviderId,
        string $newModelId,
        float $newEstimatedCostUsd
    ): array {
        $todayKey = gmdate('Y-m-d');
        $monthKey = gmdate('Y-m');
        $cleanDept = strtoupper(trim($deptCode)) ?: 'EXEC';
        $cleanEmpId = trim($aiEmployeeId);
        $newReserve = round(max(0.0, $newEstimatedCostUsd), 6);
        $pendingAlerts = [];

        $res = $db->withTransaction(function (Database $txDb) use (
            $reservationId,
            $cleanEmpId,
            $cleanDept,
            $newProviderId,
            $newModelId,
            $newReserve,
            $todayKey,
            $monthKey,
            &$pendingAlerts
        ): array {
            $row = $txDb->fetchOne('SELECT * FROM hacos_budget_reservations WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $reservationId]);
            if (!$row || ($row['status'] ?? '') !== 'reserved') {
                return ['allowed' => false, 'code' => 'RESERVATION_NOT_ACTIVE', 'message' => 'Budget reservation is no longer active.'];
            }
            $oldReserve = (float)($row['reserved_usd'] ?? 0);
            $oldPid = (string)($row['provider_id'] ?? '');
            $oldMid = (string)($row['model_id'] ?? '');
            $deltaReserve = $newReserve - $oldReserve;

            if ($cleanEmpId !== '' && $deltaReserve > 0) {
                $ai = $txDb->fetchOne(
                    'SELECT id, department_code, budget_daily_usd, budget_monthly_usd FROM hacos_ai_employees WHERE id = :id LIMIT 1 FOR UPDATE',
                    ['id' => $cleanEmpId]
                );
                if ($ai) {
                    $dailyCap = (float)($ai['budget_daily_usd'] ?? 0);
                    $monthlyCap = (float)($ai['budget_monthly_usd'] ?? 0);
                    $empSpend = $txDb->fetchOne(
                        'SELECT
                            COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS today_spend,
                            COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN COALESCE(actual_cost_usd, estimated_cost_usd) ELSE 0 END), 0) AS month_spend
                         FROM hacos_ai_usage_logs WHERE ai_employee_id = :eid AND status = "success"',
                        ['mk' => $monthKey, 'eid' => $cleanEmpId]
                    );
                    $empRes = $txDb->fetchOne(
                        'SELECT
                            COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN reserved_usd ELSE 0 END), 0) AS today_res,
                            COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN reserved_usd ELSE 0 END), 0) AS month_res
                         FROM hacos_budget_reservations WHERE ai_employee_id = :eid AND status = "reserved"',
                        ['mk' => $monthKey, 'eid' => $cleanEmpId]
                    );
                    $todayTotal = (float)($empSpend['today_spend'] ?? 0) + max(0.0, (float)($empRes['today_res'] ?? 0) - $oldReserve);
                    $monthTotal = (float)($empSpend['month_spend'] ?? 0) + max(0.0, (float)($empRes['month_res'] ?? 0) - $oldReserve);

                    if ($dailyCap > 0 && ($todayTotal + $newReserve) > $dailyCap) {
                        $msg = sprintf('Failover candidate exceeds AI Employee daily budget cap ($%.4f + $%.4f > $%.4f).', $todayTotal, $newReserve, $dailyCap);
                        $pendingAlerts[] = [
                            'scope_type' => 'ai_employee', 'scope_id' => $cleanEmpId, 'ai_employee_id' => $cleanEmpId,
                            'department_code' => $cleanDept, 'alert_type' => 'employee_limit_exceeded',
                            'utilization_pct' => round((($todayTotal + $newReserve) / $dailyCap) * 100.0, 2),
                            'limit_usd' => $dailyCap, 'spent_usd' => $todayTotal, 'message' => $msg,
                        ];
                        return ['allowed' => false, 'code' => 'AI_DAILY_BUDGET_EXCEEDED', 'message' => $msg];
                    }
                    if ($monthlyCap > 0 && ($monthTotal + $newReserve) > $monthlyCap) {
                        $msg = sprintf('Failover candidate exceeds AI Employee monthly budget cap ($%.4f + $%.4f > $%.4f).', $monthTotal, $newReserve, $monthlyCap);
                        $pendingAlerts[] = [
                            'scope_type' => 'ai_employee', 'scope_id' => $cleanEmpId, 'ai_employee_id' => $cleanEmpId,
                            'department_code' => $cleanDept, 'alert_type' => 'employee_limit_exceeded',
                            'utilization_pct' => round((($monthTotal + $newReserve) / $monthlyCap) * 100.0, 2),
                            'limit_usd' => $monthlyCap, 'spent_usd' => $monthTotal, 'message' => $msg,
                        ];
                        return ['allowed' => false, 'code' => 'AI_MONTHLY_BUDGET_EXCEEDED', 'message' => $msg];
                    }
                }
            }

            // Lock union of old and new scope budgets cleanly
            $budgets = $txDb->fetchAll(
                'SELECT * FROM hacos_budgets
                 WHERE status IN ("active", "locked")
                   AND (
                       (scope_type = "global" AND scope_id = "GLOBAL")
                       OR (scope_type = "department" AND scope_id = :dc)
                       OR (scope_type = "ai_employee" AND scope_id = :eid AND :eid2 != "")
                       OR (scope_type = "provider" AND scope_id IN (:opid, :npid))
                       OR (scope_type = "model" AND scope_id IN (:omid, :nmid))
                   )
                   AND period_key IN (:pk_day, :pk_month)
                 ORDER BY id ASC
                 FOR UPDATE',
                [
                    'dc' => $cleanDept, 'eid' => $cleanEmpId, 'eid2' => $cleanEmpId,
                    'opid' => $oldPid, 'npid' => $newProviderId, 'omid' => $oldMid, 'nmid' => $newModelId,
                    'pk_day' => $todayKey, 'pk_month' => $monthKey,
                ]
            );

            $oldIds = [];
            $newIds = [];
            foreach ($budgets as $b) {
                $st = (string)$b['scope_type'];
                $sid = (string)$b['scope_id'];
                $inOld = ($st === 'global' || $st === 'department' || $st === 'ai_employee' || ($st === 'provider' && $sid === $oldPid) || ($st === 'model' && $sid === $oldMid));
                $inNew = ($st === 'global' || $st === 'department' || $st === 'ai_employee' || ($st === 'provider' && $sid === $newProviderId) || ($st === 'model' && $sid === $newModelId));
                if ($inOld) {
                    $oldIds[] = (string)$b['id'];
                }
                if ($inNew) {
                    if (($b['status'] ?? '') === 'locked') {
                        return ['allowed' => false, 'code' => 'BUDGET_SCOPE_LOCKED', 'message' => sprintf("Failover scope budget '%s' is locked.", $b['budget_code'])];
                    }
                    $limit = (float)($b['limit_usd'] ?? 0);
                    $baseReserved = max(0.0, (float)($b['reserved_usd'] ?? 0) - ($inOld ? $oldReserve : 0.0));
                    $spent = max((float)($b['spent_estimated_usd'] ?? 0), (float)($b['spent_actual_usd'] ?? 0)) + $baseReserved;
                    $projected = $spent + $newReserve;
                    if ($limit > 0 && $projected > $limit && !empty($b['hard_stop_enabled'])) {
                        $msg = sprintf("Failover hard stop on '%s' (%s:%s): $%.4f + $%.4f exceeds $%.4f limit.", $b['budget_code'], $st, $sid, $spent, $newReserve, $limit);
                        $pendingAlerts[] = [
                            'budget_id' => (string)$b['id'], 'budget_code' => (string)$b['budget_code'],
                            'scope_type' => $st, 'scope_id' => $sid,
                            'ai_employee_id' => $cleanEmpId !== '' ? $cleanEmpId : null,
                            'department_code' => $st === 'department' ? $sid : ($cleanDept ?: null),
                            'alert_type' => 'hard_stop_blocked',
                            'utilization_pct' => round(($projected / $limit) * 100.0, 2),
                            'limit_usd' => $limit, 'spent_usd' => $spent, 'message' => $msg,
                        ];
                        return ['allowed' => false, 'code' => 'BUDGET_HARD_STOP_REACHED', 'message' => $msg];
                    }
                    $newIds[] = (string)$b['id'];
                }
            }

            foreach ($oldIds as $oid) {
                $txDb->execute('UPDATE hacos_budgets SET reserved_usd = GREATEST(0, reserved_usd - :oldr) WHERE id = :id', ['oldr' => $oldReserve, 'id' => $oid]);
            }
            foreach ($newIds as $nid) {
                $txDb->execute('UPDATE hacos_budgets SET reserved_usd = reserved_usd + :newr WHERE id = :id', ['newr' => $newReserve, 'id' => $nid]);
            }
            $txDb->execute(
                'UPDATE hacos_budget_reservations SET provider_id = :pid, model_id = :mid, reserved_usd = :rusd WHERE id = :id',
                ['pid' => $newProviderId ?: null, 'mid' => $newModelId ?: null, 'rusd' => $newReserve, 'id' => $reservationId]
            );
            return ['allowed' => true, 'code' => 'OK', 'reserved_usd' => $newReserve];
        });

        foreach ($pendingAlerts as $al) {
            self::recordBudgetAlert($db, $al);
        }
        return $res;
    }

    /**
     * Release an unused budget reservation on terminal provider failure/timeout.
     */
    public static function releaseBudgetReservation(Database $db, string $reservationId, string $finalStatus = 'released'): void
    {
        if ($reservationId === '') {
            return;
        }
        $status = in_array($finalStatus, ['released', 'expired'], true) ? $finalStatus : 'released';
        try {
            $db->withTransaction(function (Database $txDb) use ($reservationId, $status): void {
                $row = $txDb->fetchOne('SELECT * FROM hacos_budget_reservations WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $reservationId]);
                if (!$row || ($row['status'] ?? '') !== 'reserved') {
                    return;
                }
                $oldReserve = (float)($row['reserved_usd'] ?? 0);
                $dayKey = substr((string)($row['created_at'] ?? gmdate('Y-m-d')), 0, 10);
                $monthKey = substr($dayKey, 0, 7);

                $txDb->execute(
                    'UPDATE hacos_budget_reservations SET status = :st, reserved_usd = 0 WHERE id = :id',
                    ['st' => $status, 'id' => $reservationId]
                );
                if ($oldReserve > 0) {
                    $txDb->execute(
                        'UPDATE hacos_budgets
                         SET reserved_usd = GREATEST(0, reserved_usd - :res)
                         WHERE (
                             (scope_type = "global" AND scope_id = "GLOBAL")
                             OR (scope_type = "department" AND scope_id = :dc)
                             OR (scope_type = "ai_employee" AND scope_id = :eid AND :eid2 != "")
                             OR (scope_type = "provider" AND scope_id = :pid AND :pid2 != "")
                             OR (scope_type = "model" AND scope_id = :mid AND :mid2 != "")
                         )
                         AND period_key IN (:pk_day, :pk_month)',
                        [
                            'res' => $oldReserve,
                            'dc' => (string)$row['department_code'],
                            'eid' => (string)($row['ai_employee_id'] ?? ''),
                            'eid2' => (string)($row['ai_employee_id'] ?? ''),
                            'pid' => (string)($row['provider_id'] ?? ''),
                            'pid2' => (string)($row['provider_id'] ?? ''),
                            'mid' => (string)($row['model_id'] ?? ''),
                            'mid2' => (string)($row['model_id'] ?? ''),
                            'pk_day' => $dayKey,
                            'pk_month' => $monthKey,
                        ]
                    );
                }
            });
        } catch (Throwable $e) {
            Security::logPrivateError('HacosReleaseBudgetReservation', $e);
        }
    }

    /**
     * Settle an in-flight budget reservation idempotently (supports initial settlement and async poll delta updates).
     */
    public static function settleBudgetReservation(
        Database $db,
        string $reservationId,
        float $finalEstimatedUsd,
        ?float $finalActualUsd
    ): void {
        if ($reservationId === '') {
            return;
        }
        try {
            $db->withTransaction(function (Database $txDb) use ($reservationId, $finalEstimatedUsd, $finalActualUsd): void {
                $row = $txDb->fetchOne('SELECT * FROM hacos_budget_reservations WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $reservationId]);
                if (!$row || in_array((string)($row['status'] ?? ''), ['released', 'expired'], true)) {
                    return;
                }
                $newEst = round(max(0.0, $finalEstimatedUsd), 6);
                $newAct = $finalActualUsd !== null ? round(max(0.0, $finalActualUsd), 6) : null;
                $dayKey = substr((string)($row['created_at'] ?? gmdate('Y-m-d')), 0, 10);
                $monthKey = substr($dayKey, 0, 7);

                if (($row['status'] ?? '') === 'reserved') {
                    $oldReserve = (float)($row['reserved_usd'] ?? 0);
                    $actDelta = $newAct ?? 0.0;
                    $estDelta = $newEst;
                    $txDb->execute(
                        'UPDATE hacos_budget_reservations
                         SET status = "settled", reserved_usd = 0, settled_estimated_usd = :se, settled_actual_usd = :sa
                         WHERE id = :id',
                        ['se' => $newEst, 'sa' => $newAct, 'id' => $reservationId]
                    );
                } else {
                    // Already settled: only apply idempotent deltas (e.g. async poll completing or reconciling actual cost)
                    $oldReserve = 0.0;
                    $prevEst = (float)($row['settled_estimated_usd'] ?? 0);
                    $prevAct = $row['settled_actual_usd'] !== null ? (float)$row['settled_actual_usd'] : 0.0;
                    $estDelta = round($newEst - $prevEst, 6);
                    $actDelta = $newAct !== null ? round($newAct - $prevAct, 6) : 0.0;
                    if (abs($estDelta) < 0.000001 && abs($actDelta) < 0.000001) {
                        return;
                    }
                    $txDb->execute(
                        'UPDATE hacos_budget_reservations
                         SET settled_estimated_usd = :se, settled_actual_usd = COALESCE(:sa, settled_actual_usd)
                         WHERE id = :id',
                        ['se' => $newEst, 'sa' => $newAct, 'id' => $reservationId]
                    );
                }

                $txDb->execute(
                    'UPDATE hacos_budgets
                     SET reserved_usd = GREATEST(0, reserved_usd - :res),
                         spent_estimated_usd = GREATEST(0, spent_estimated_usd + :est),
                         spent_actual_usd = GREATEST(0, spent_actual_usd + :act)
                     WHERE (
                         (scope_type = "global" AND scope_id = "GLOBAL")
                         OR (scope_type = "department" AND scope_id = :dc)
                         OR (scope_type = "ai_employee" AND scope_id = :eid AND :eid2 != "")
                         OR (scope_type = "provider" AND scope_id = :pid AND :pid2 != "")
                         OR (scope_type = "model" AND scope_id = :mid AND :mid2 != "")
                     )
                     AND period_key IN (:pk_day, :pk_month)',
                    [
                        'res' => $oldReserve,
                        'est' => $estDelta,
                        'act' => $actDelta,
                        'dc' => (string)$row['department_code'],
                        'eid' => (string)($row['ai_employee_id'] ?? ''),
                        'eid2' => (string)($row['ai_employee_id'] ?? ''),
                        'pid' => (string)($row['provider_id'] ?? ''),
                        'pid2' => (string)($row['provider_id'] ?? ''),
                        'mid' => (string)($row['model_id'] ?? ''),
                        'mid2' => (string)($row['model_id'] ?? ''),
                        'pk_day' => $dayKey,
                        'pk_month' => $monthKey,
                    ]
                );
            });
        } catch (Throwable $e) {
            Security::logPrivateError('HacosSettleBudgetReservation', $e);
        }
    }

    /**
     * Check per-AI-employee daily and monthly request count ceilings.
     *
     * @return array<string, mixed>
     */
    public static function checkEmployeeRequestLimits(Database $db, array $aiEmployee): array
    {
        $empId = trim((string)($aiEmployee['id'] ?? ''));
        if ($empId === '') {
            return ['allowed' => true, 'code' => 'OK', 'message' => 'OK'];
        }
        $dailyLimit = isset($aiEmployee['daily_request_limit']) && $aiEmployee['daily_request_limit'] !== null
            ? (int)$aiEmployee['daily_request_limit']
            : 0;
        $monthlyLimit = isset($aiEmployee['monthly_request_limit']) && $aiEmployee['monthly_request_limit'] !== null
            ? (int)$aiEmployee['monthly_request_limit']
            : 0;
        if ($dailyLimit <= 0 && $monthlyLimit <= 0) {
            return ['allowed' => true, 'code' => 'OK', 'message' => 'OK'];
        }

        $monthKey = gmdate('Y-m');
        $counts = $db->fetchOne(
            'SELECT
                COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN 1 ELSE 0 END), 0) AS today_count,
                COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN 1 ELSE 0 END), 0) AS month_count
             FROM hacos_ai_usage_logs
             WHERE ai_employee_id = :eid AND status = "success"',
            ['mk' => $monthKey, 'eid' => $empId]
        ) ?: [];
        $todayCount = (int)($counts['today_count'] ?? 0);
        $monthCount = (int)($counts['month_count'] ?? 0);
        $dept = strtoupper((string)($aiEmployee['department_code'] ?? ''));

        if ($dailyLimit > 0 && $todayCount >= $dailyLimit) {
            $msg = sprintf('AI Employee daily request limit reached (%d / %d requests today).', $todayCount, $dailyLimit);
            self::recordBudgetAlert($db, [
                'scope_type' => 'ai_employee',
                'scope_id' => $empId,
                'ai_employee_id' => $empId,
                'department_code' => $dept ?: null,
                'alert_type' => 'request_limit_exceeded',
                'utilization_pct' => 100.0,
                'limit_usd' => 0.0,
                'spent_usd' => 0.0,
                'message' => $msg,
            ]);
            return ['allowed' => false, 'code' => 'AI_DAILY_REQUEST_LIMIT_EXCEEDED', 'message' => $msg];
        }
        if ($monthlyLimit > 0 && $monthCount >= $monthlyLimit) {
            $msg = sprintf('AI Employee monthly request limit reached (%d / %d requests this month).', $monthCount, $monthlyLimit);
            self::recordBudgetAlert($db, [
                'scope_type' => 'ai_employee',
                'scope_id' => $empId,
                'ai_employee_id' => $empId,
                'department_code' => $dept ?: null,
                'alert_type' => 'request_limit_exceeded',
                'utilization_pct' => 100.0,
                'limit_usd' => 0.0,
                'spent_usd' => 0.0,
                'message' => $msg,
            ]);
            return ['allowed' => false, 'code' => 'AI_MONTHLY_REQUEST_LIMIT_EXCEEDED', 'message' => $msg];
        }

        return ['allowed' => true, 'code' => 'OK', 'message' => 'OK'];
    }

    /**
     * Check per-model RPM, daily, and monthly request limits.
     *
     * @return array<string, mixed>
     */
    public static function checkModelRequestLimits(Database $db, array $model): array
    {
        $modelId = trim((string)($model['id'] ?? ''));
        if ($modelId === '') {
            return ['allowed' => true, 'code' => 'OK', 'message' => 'OK'];
        }
        $rpmLimit = isset($model['rpm_limit']) && $model['rpm_limit'] !== null ? (int)$model['rpm_limit'] : 0;
        $dailyLimit = isset($model['daily_request_limit']) && $model['daily_request_limit'] !== null ? (int)$model['daily_request_limit'] : 0;
        $monthlyLimit = isset($model['monthly_request_limit']) && $model['monthly_request_limit'] !== null ? (int)$model['monthly_request_limit'] : 0;
        if ($rpmLimit <= 0 && $dailyLimit <= 0 && $monthlyLimit <= 0) {
            return ['allowed' => true, 'code' => 'OK', 'message' => 'OK'];
        }

        $monthKey = gmdate('Y-m');
        $counts = $db->fetchOne(
            'SELECT
                COALESCE(SUM(CASE WHEN created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 60 SECOND) THEN 1 ELSE 0 END), 0) AS rpm_count,
                COALESCE(SUM(CASE WHEN DATE(created_at) = UTC_DATE() THEN 1 ELSE 0 END), 0) AS day_count,
                COALESCE(SUM(CASE WHEN DATE_FORMAT(created_at, "%Y-%m") = :mk THEN 1 ELSE 0 END), 0) AS month_count
             FROM hacos_ai_usage_logs
             WHERE model_id = :mid AND status = "success"',
            ['mk' => $monthKey, 'mid' => $modelId]
        ) ?: [];

        if ($rpmLimit > 0 && (int)($counts['rpm_count'] ?? 0) >= $rpmLimit) {
            return [
                'allowed' => false,
                'code' => 'MODEL_RPM_LIMIT_REACHED',
                'message' => sprintf("Model '%s' reached its %d RPM limit.", $model['display_name'] ?? $modelId, $rpmLimit),
            ];
        }
        if ($dailyLimit > 0 && (int)($counts['day_count'] ?? 0) >= $dailyLimit) {
            return [
                'allowed' => false,
                'code' => 'MODEL_DAILY_LIMIT_REACHED',
                'message' => sprintf("Model '%s' reached its %d daily request limit.", $model['display_name'] ?? $modelId, $dailyLimit),
            ];
        }
        if ($monthlyLimit > 0 && (int)($counts['month_count'] ?? 0) >= $monthlyLimit) {
            return [
                'allowed' => false,
                'code' => 'MODEL_MONTHLY_LIMIT_REACHED',
                'message' => sprintf("Model '%s' reached its %d monthly request limit.", $model['display_name'] ?? $modelId, $monthlyLimit),
            ];
        }

        return ['allowed' => true, 'code' => 'OK', 'message' => 'OK'];
    }

    public static function recordBudgetAlert(Database $db, array $alert): void
    {
        try {
            $scopeType = substr((string)($alert['scope_type'] ?? 'ai_employee'), 0, 24);
            $scopeId = substr((string)($alert['scope_id'] ?? 'GLOBAL'), 0, 64);
            $alertType = (string)($alert['alert_type'] ?? 'warning_threshold');
            if (!in_array($alertType, ['warning_threshold', 'hard_stop_blocked', 'employee_limit_exceeded', 'request_limit_exceeded'], true)) {
                $alertType = 'warning_threshold';
            }
            $util = round(max(0.0, min(9999.99, (float)($alert['utilization_pct'] ?? 0))), 2);
            $lim = round(max(0.0, (float)($alert['limit_usd'] ?? 0)), 4);
            $spent = round(max(0.0, (float)($alert['spent_usd'] ?? 0)), 6);
            $msg = mb_substr(trim((string)($alert['message'] ?? 'Budget threshold alert triggered.')), 0, 490);

            $existing = $db->fetchOne(
                'SELECT id FROM hacos_budget_alerts
                 WHERE scope_type = :st AND scope_id = :sid AND alert_type = :at AND status = "unread"
                   AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 60 MINUTE)
                 LIMIT 1',
                ['st' => $scopeType, 'sid' => $scopeId, 'at' => $alertType]
            );
            if ($existing) {
                $db->execute(
                    'UPDATE hacos_budget_alerts SET utilization_pct = :u, spent_usd = :sp, message = :msg WHERE id = :id',
                    ['u' => $util, 'sp' => $spent, 'msg' => $msg, 'id' => $existing['id']]
                );
                return;
            }

            $db->execute(
                'INSERT INTO hacos_budget_alerts
                 (id, budget_id, budget_code, scope_type, scope_id, ai_employee_id, department_code, alert_type, utilization_pct, limit_usd, spent_usd, message, status)
                 VALUES (:id, :bid, :bc, :st, :sid, :eid, :dc, :at, :u, :lim, :sp, :msg, "unread")',
                [
                    'id' => 'bal_' . substr(bin2hex(random_bytes(8)), 0, 14),
                    'bid' => $alert['budget_id'] ?? null,
                    'bc' => $alert['budget_code'] ?? null,
                    'st' => $scopeType,
                    'sid' => $scopeId,
                    'eid' => $alert['ai_employee_id'] ?? null,
                    'dc' => !empty($alert['department_code']) ? strtoupper(substr((string)$alert['department_code'], 0, 24)) : null,
                    'at' => $alertType,
                    'u' => $util,
                    'lim' => $lim,
                    'sp' => $spent,
                    'msg' => $msg,
                ]
            );
            HacosNotificationService::notifyGovernanceAlert(
                $db,
                'ai_budget_' . $alertType,
                sprintf('AI Budget Alert (%s): %.1f%% used', $scopeId, $util),
                $msg,
                !empty($alert['department_code']) ? strtoupper((string)$alert['department_code']) : 'FIN',
                in_array($alertType, ['hard_stop_blocked', 'employee_limit_exceeded'], true) ? 'critical' : 'high',
                'budget_alert',
                $alert['budget_id'] ?? $scopeId
            );
        } catch (Throwable $e) {
            Security::logPrivateError('HacosRecordBudgetAlert', $e);
        }
    }

    public static function listBudgetAlerts(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.budgets.view', $db, $request);

        $status = strtolower(trim((string)($filters['status'] ?? '')));
        $alertType = strtolower(trim((string)($filters['alert_type'] ?? '')));
        $limit = max(1, min(100, (int)($filters['limit'] ?? 50)));

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'badc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }
        if ($status !== '' && in_array($status, ['unread', 'acknowledged'], true)) {
            $where[] = 'status = :st';
            $params['st'] = $status;
        }
        if ($alertType !== '' && in_array($alertType, ['warning_threshold', 'hard_stop_blocked', 'employee_limit_exceeded', 'request_limit_exceeded'], true)) {
            $where[] = 'alert_type = :at';
            $params['at'] = $alertType;
        }

        $whereSql = implode(' AND ', $where);
        $rows = $db->fetchAll(
            "SELECT * FROM hacos_budget_alerts WHERE {$whereSql} ORDER BY CASE WHEN status = 'unread' THEN 0 ELSE 1 END ASC, created_at DESC LIMIT {$limit}",
            $params
        );
        foreach ($rows as &$r) {
            $r['utilization_pct'] = (float)$r['utilization_pct'];
            $r['limit_usd'] = (float)$r['limit_usd'];
            $r['spent_usd'] = (float)$r['spent_usd'];
        }
        unset($r);
        return $rows;
    }

    public static function acknowledgeBudgetAlert(Database $db, array $ctx, string $alertId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $alert = $db->fetchOne('SELECT * FROM hacos_budget_alerts WHERE id = :id LIMIT 1', ['id' => $alertId]);
        if (!$alert) {
            Response::notFound('Budget alert not found.');
        }
        $deptScope = !empty($alert['department_code']) ? (string)$alert['department_code'] : null;
        HacosPermissionService::requirePermission($ctx, 'hacos.budgets.manage', $db, $request, $deptScope);

        $db->execute(
            'UPDATE hacos_budget_alerts SET status = "acknowledged", acknowledged_by_user_id = :uby, acknowledged_at = NOW() WHERE id = :id',
            ['uby' => $ctx['user_id'], 'id' => $alertId]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_BUDGET_ALERT_ACKNOWLEDGED',
            'ai_budget_alert',
            $alertId,
            ['scope_type' => $alert['scope_type'], 'scope_id' => $alert['scope_id'], 'alert_type' => $alert['alert_type']],
            'success',
            $request
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_budget_alerts WHERE id = :id LIMIT 1', ['id' => $alertId]) ?: [];
        if ($updated) {
            $updated['utilization_pct'] = (float)$updated['utilization_pct'];
            $updated['limit_usd'] = (float)$updated['limit_usd'];
            $updated['spent_usd'] = (float)$updated['spent_usd'];
        }
        return $updated;
    }

    public static function recordUsageLog(Database $db, array $entry): void
    {
        try {
            $inTok = max(0, (int)($entry['input_tokens'] ?? 0));
            $outTok = max(0, (int)($entry['output_tokens'] ?? 0));
            $cachedTok = max(0, (int)($entry['cached_tokens'] ?? 0));
            $totalTok = max($inTok + $outTok, (int)($entry['total_tokens'] ?? 0));
            $fallbackUsed = !empty($entry['fallback_used']) ? 1 : 0;
            $triggeredBy = isset($entry['triggered_by_user_id']) && trim((string)$entry['triggered_by_user_id']) !== ''
                ? substr(trim((string)$entry['triggered_by_user_id']), 0, 64)
                : null;
            $est = round(max(0.0, (float)($entry['estimated_cost_usd'] ?? 0.0)), 6);
            $act = array_key_exists('actual_cost_usd', $entry) && $entry['actual_cost_usd'] !== null
                ? round(max(0.0, (float)$entry['actual_cost_usd']), 6)
                : null;
            $basis = (string)($entry['cost_basis'] ?? ($act !== null ? 'provider_reported' : 'estimated'));
            if (!in_array($basis, ['estimated', 'provider_reported', 'reconciled', 'unknown'], true)) {
                $basis = 'estimated';
            }
            $status = (string)($entry['status'] ?? 'success');
            if (!in_array($status, ['success', 'failed', 'blocked', 'budget_blocked'], true)) {
                $status = 'failed';
            }

            $mediaUnits = max(0, (int)($entry['media_units'] ?? 0));
            $usageUnits = array_key_exists('usage_units', $entry) && $entry['usage_units'] !== null
                ? round(max(0.0, (float)$entry['usage_units']), 4)
                : (float)($mediaUnits > 0 ? $mediaUnits : $totalTok);
            $usageUnitType = isset($entry['usage_unit_type']) && trim((string)$entry['usage_unit_type']) !== ''
                ? substr(trim((string)$entry['usage_unit_type']), 0, 32)
                : ($mediaUnits > 0 ? 'media_units' : 'tokens');
            $costSnapshotId = isset($entry['cost_snapshot_id']) && trim((string)$entry['cost_snapshot_id']) !== ''
                ? substr(trim((string)$entry['cost_snapshot_id']), 0, 36)
                : null;
            $pricingVersion = isset($entry['pricing_version']) && $entry['pricing_version'] !== null && $entry['pricing_version'] !== ''
                ? max(1, (int)$entry['pricing_version'])
                : null;
            $pricingBasis = isset($entry['pricing_basis']) && trim((string)$entry['pricing_basis']) !== ''
                ? substr(trim((string)$entry['pricing_basis']), 0, 48)
                : null;
            $pricingSource = isset($entry['pricing_source']) && trim((string)$entry['pricing_source']) !== ''
                ? substr(trim((string)$entry['pricing_source']), 0, 64)
                : null;

            $db->execute(
                'INSERT INTO hacos_ai_usage_logs
                 (id, request_id, run_id, ai_employee_id, triggered_by_user_id, department_code, country_code, provider_id, model_id,
                  cost_snapshot_id, pricing_version, capability, input_tokens, output_tokens, cached_tokens, total_tokens, media_units,
                  usage_units, usage_unit_type, estimated_cost_usd, actual_cost_usd, cost_basis, pricing_basis, pricing_source,
                  fallback_used, currency_code, latency_ms, http_status, status, error_code)
                 VALUES
                 (:id, :rid, :run, :eid, :tuid, :dc, :cc, :pid, :mid,
                  :csid, :pver, :cap, :itok, :otok, :ctok, :ttok, :munits,
                  :uunits, :uutype, :est, :act, :basis, :pbasis, :psrc,
                  :fbu, "USD", :lat, :http, :st, :ec)',
                [
                    'id' => Security::generateUuid(),
                    'rid' => substr((string)($entry['request_id'] ?? Security::generateUuid()), 0, 120),
                    'run' => isset($entry['run_id']) && trim((string)$entry['run_id']) !== '' ? substr(trim((string)$entry['run_id']), 0, 36) : null,
                    'eid' => isset($entry['ai_employee_id']) && trim((string)$entry['ai_employee_id']) !== '' ? substr(trim((string)$entry['ai_employee_id']), 0, 36) : null,
                    'tuid' => $triggeredBy,
                    'dc' => strtoupper(substr((string)($entry['department_code'] ?? 'EXEC'), 0, 24)),
                    'cc' => strtoupper(substr((string)($entry['country_code'] ?? 'NG'), 0, 2)),
                    'pid' => isset($entry['provider_id']) && trim((string)$entry['provider_id']) !== '' ? substr(trim((string)$entry['provider_id']), 0, 36) : null,
                    'mid' => isset($entry['model_id']) && trim((string)$entry['model_id']) !== '' ? substr(trim((string)$entry['model_id']), 0, 36) : null,
                    'csid' => $costSnapshotId,
                    'pver' => $pricingVersion,
                    'cap' => strtolower(substr((string)($entry['capability'] ?? 'text'), 0, 32)),
                    'itok' => $inTok,
                    'otok' => $outTok,
                    'ctok' => $cachedTok,
                    'ttok' => $totalTok,
                    'munits' => $mediaUnits,
                    'uunits' => $usageUnits,
                    'uutype' => $usageUnitType,
                    'est' => $est,
                    'act' => $act,
                    'basis' => $basis,
                    'pbasis' => $pricingBasis,
                    'psrc' => $pricingSource,
                    'fbu' => $fallbackUsed,
                    'lat' => max(0, (int)($entry['latency_ms'] ?? 0)),
                    'http' => isset($entry['http_status']) ? (int)$entry['http_status'] : null,
                    'st' => $status,
                    'ec' => isset($entry['error_code']) ? substr((string)$entry['error_code'], 0, 64) : null,
                ]
            );
        } catch (Throwable $e) {
            Security::logPrivateError('HacosRecordUsageLog', $e);
        }
    }

    public static function incrementSpend(
        Database $db,
        string $aiEmployeeId,
        string $deptCode,
        string $providerId,
        string $modelId,
        float $estimatedCostUsd,
        ?float $actualCostUsd
    ): void {
        try {
            $todayKey = gmdate('Y-m-d');
            $monthKey = gmdate('Y-m');
            $cleanDept = strtoupper(trim($deptCode));
            $est = max(0.0, $estimatedCostUsd);
            $act = $actualCostUsd !== null ? max(0.0, $actualCostUsd) : 0.0;

            $db->execute(
                'UPDATE hacos_budgets
                 SET spent_estimated_usd = spent_estimated_usd + :est,
                     spent_actual_usd = spent_actual_usd + :act
                 WHERE status = "active"
                   AND (
                       (scope_type = "global" AND scope_id = "GLOBAL")
                       OR (scope_type = "department" AND scope_id = :dc)
                       OR (scope_type = "ai_employee" AND scope_id = :eid)
                       OR (scope_type = "provider" AND scope_id = :pid)
                       OR (scope_type = "model" AND scope_id = :mid)
                   )
                   AND period_key IN (:pk_day, :pk_month)',
                [
                    'est' => $est,
                    'act' => $act,
                    'dc' => $cleanDept,
                    'eid' => $aiEmployeeId,
                    'pid' => $providerId,
                    'mid' => $modelId,
                    'pk_day' => $todayKey,
                    'pk_month' => $monthKey,
                ]
            );
        } catch (Throwable $e) {
            Security::logPrivateError('HacosIncrementBudgetSpend', $e);
        }
    }

    public static function listBudgets(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.budgets.view', $db, $request);

        $scopeType = strtolower(trim((string)($filters['scope_type'] ?? '')));
        $periodType = strtolower(trim((string)($filters['period_type'] ?? '')));

        $sql = 'SELECT * FROM hacos_budgets WHERE 1=1';
        $params = [];

        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'bdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $sql .= ' AND scope_type = "department" AND scope_id IN (' . implode(', ', $ph) . ')';
        }
        if ($scopeType !== '' && in_array($scopeType, self::VALID_SCOPES, true)) {
            $sql .= ' AND scope_type = :st';
            $params['st'] = $scopeType;
        }
        if ($periodType !== '' && in_array($periodType, self::VALID_PERIODS, true)) {
            $sql .= ' AND period_type = :pt';
            $params['pt'] = $periodType;
        }

        $sql .= ' ORDER BY FIELD(scope_type, "global", "department", "ai_employee", "provider", "model"), period_key DESC, scope_id ASC';
        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$r) {
            $limit = (float)$r['limit_usd'];
            $est = (float)$r['spent_estimated_usd'];
            $act = (float)$r['spent_actual_usd'];
            $resUsd = (float)($r['reserved_usd'] ?? 0);
            $effectiveSpent = max($est, $act) + $resUsd;
            $r['limit_usd'] = $limit;
            $r['spent_estimated_usd'] = $est;
            $r['spent_actual_usd'] = $act;
            $r['reserved_usd'] = $resUsd;
            $r['warning_threshold_pct'] = (int)$r['warning_threshold_pct'];
            $r['hard_stop_enabled'] = (bool)$r['hard_stop_enabled'];
            $r['utilization_pct'] = $limit > 0 ? round(($effectiveSpent / $limit) * 100, 2) : 0.0;
        }
        unset($r);
        return $rows;
    }

    public static function saveBudget(Database $db, array $ctx, array $payload, Request $request, ?string $budgetId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        $scopeType = strtolower(trim((string)($payload['scope_type'] ?? 'department')));
        $rawScopeId = trim((string)($payload['scope_id'] ?? ''));
        $scopeId = in_array($scopeType, ['global', 'department'], true) ? strtoupper($rawScopeId) : $rawScopeId;
        if ($scopeType === 'global') {
            $scopeId = 'GLOBAL';
        }
        $periodType = strtolower(trim((string)($payload['period_type'] ?? 'monthly')));
        $periodKey = trim((string)($payload['period_key'] ?? '')) ?: ($periodType === 'daily' ? gmdate('Y-m-d') : gmdate('Y-m'));
        $limitUsd = round(max(0.01, (float)($payload['limit_usd'] ?? 50.0)), 4);
        $warnPct = max(10, min(100, (int)($payload['warning_threshold_pct'] ?? 80)));
        $hardStop = array_key_exists('hard_stop_enabled', $payload) ? (!empty($payload['hard_stop_enabled']) ? 1 : 0) : 1;
        $status = strtolower(trim((string)($payload['status'] ?? 'active')));

        if (!in_array($scopeType, self::VALID_SCOPES, true) || $scopeId === '') {
            Response::error('Valid scope_type and scope_id are required.', 422);
        }
        if (!in_array($periodType, self::VALID_PERIODS, true)) {
            Response::error('period_type must be daily or monthly.', 422);
        }
        if (!in_array($status, self::VALID_STATUSES, true)) {
            Response::error('Invalid budget status.', 422);
        }

        $deptCheck = $scopeType === 'department' ? $scopeId : null;
        HacosPermissionService::requirePermission($ctx, 'hacos.budgets.manage', $db, $request, $deptCheck);

        if ($scopeType === 'global' && empty($ctx['is_ceo'])) {
            Response::error('Only CEO can create or modify the Global AI spending ceiling.', 403, null, 'CEO_AUTHORITY_REQUIRED');
        }

        $existing = null;
        if ($budgetId !== null && $budgetId !== '') {
            $existing = $db->fetchOne('SELECT * FROM hacos_budgets WHERE id = :id LIMIT 1', ['id' => $budgetId]);
            if (!$existing) {
                Response::notFound('Budget record not found.');
            }
            if ((string)$existing['scope_type'] === 'global' && empty($ctx['is_ceo'])) {
                Response::error('Only CEO can modify the Global AI budget.', 403, null, 'CEO_AUTHORITY_REQUIRED');
            }
        }

        $targetId = $existing ? (string)$existing['id'] : ('bdg_' . substr(bin2hex(random_bytes(8)), 0, 14));
        $budgetCode = strtoupper(trim((string)($payload['budget_code'] ?? '')));
        if ($budgetCode === '') {
            $budgetCode = $existing
                ? (string)$existing['budget_code']
                : ('BDG-' . strtoupper(substr($scopeType, 0, 4)) . '-' . strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $scopeId) ?: 'GEN', 0, 12)) . '-' . str_replace('-', '', $periodKey));
        }

        if ($existing) {
            $db->execute(
                'UPDATE hacos_budgets
                 SET scope_type = :st, scope_id = :sid, period_type = :pt, period_key = :pk,
                     limit_usd = :lim, warning_threshold_pct = :wp, hard_stop_enabled = :hs,
                     status = :status, updated_by_user_id = :uby
                 WHERE id = :id',
                [
                    'st' => $scopeType, 'sid' => $scopeId, 'pt' => $periodType, 'pk' => $periodKey,
                    'lim' => $limitUsd, 'wp' => $warnPct, 'hs' => $hardStop,
                    'status' => $status, 'uby' => $ctx['user_id'], 'id' => $targetId,
                ]
            );
            $act = 'HACOS_BUDGET_UPDATED';
        } else {
            $dup = $db->fetchOne(
                'SELECT id FROM hacos_budgets WHERE scope_type = :st AND scope_id = :sid AND period_type = :pt AND period_key = :pk LIMIT 1',
                ['st' => $scopeType, 'sid' => $scopeId, 'pt' => $periodType, 'pk' => $periodKey]
            );
            if ($dup) {
                Response::error('A budget already exists for that scope and period.', 409);
            }
            $db->execute(
                'INSERT INTO hacos_budgets
                 (id, budget_code, scope_type, scope_id, period_type, period_key, currency_code, limit_usd, warning_threshold_pct, hard_stop_enabled, status, updated_by_user_id)
                 VALUES (:id, :bc, :st, :sid, :pt, :pk, "USD", :lim, :wp, :hs, :status, :uby)',
                [
                    'id' => $targetId, 'bc' => substr($budgetCode, 0, 64), 'st' => $scopeType, 'sid' => $scopeId,
                    'pt' => $periodType, 'pk' => $periodKey, 'lim' => $limitUsd, 'wp' => $warnPct,
                    'hs' => $hardStop, 'status' => $status, 'uby' => $ctx['user_id'],
                ]
            );
            $act = 'HACOS_BUDGET_CREATED';
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $act,
            'ai_budget',
            $targetId,
            ['scope_type' => $scopeType, 'scope_id' => $scopeId, 'period_key' => $periodKey, 'limit_usd' => $limitUsd, 'hard_stop' => (bool)$hardStop],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_budgets WHERE id = :id LIMIT 1', ['id' => $targetId]) ?: [];
    }

    /**
     * Request an exceptional budget increase through the Tier 4 Governance Approval queue.
     */
    public static function requestBudgetIncrease(Database $db, array $ctx, string $budgetId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $budget = $db->fetchOne('SELECT * FROM hacos_budgets WHERE id = :id LIMIT 1', ['id' => $budgetId]);
        if (!$budget) {
            Response::notFound('Budget record not found.');
        }

        $newLimit = round((float)($payload['requested_limit_usd'] ?? 0), 4);
        $reason = mb_substr(trim((string)($payload['reason'] ?? '')), 0, 500);
        if ($newLimit <= (float)$budget['limit_usd'] || $reason === '') {
            Response::error('requested_limit_usd (greater than current limit) and reason are required.', 422);
        }

        $deptCode = $budget['scope_type'] === 'department' ? strtoupper((string)$budget['scope_id']) : 'FIN';
        HacosPermissionService::requirePermission($ctx, 'hacos.budgets.view', $db, $request, $budget['scope_type'] === 'department' ? $deptCode : null);

        return HacosApprovalService::createApprovalRequest($db, $ctx, [
            'action_type' => 'budget_increase',
            'resource_type' => 'hacos_budget',
            'resource_id' => $budgetId,
            'department_code' => $deptCode,
            'tier' => 4,
            'risk_level' => 'high',
            'required_role' => 'ceo',
            'reason' => $reason,
            'payload_snapshot' => [
                'budget_id' => $budgetId,
                'budget_code' => $budget['budget_code'],
                'scope_type' => $budget['scope_type'],
                'scope_id' => $budget['scope_id'],
                'previous_limit_usd' => (float)$budget['limit_usd'],
                'requested_limit_usd' => $newLimit,
            ],
        ], $request);
    }

    public static function listUsageLogs(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.usage.view', $db, $request);

        $dept = strtoupper(trim((string)($filters['department'] ?? '')));
        $aiId = trim((string)($filters['ai_employee_id'] ?? ''));
        $providerId = trim((string)($filters['provider_id'] ?? ''));
        $modelId = trim((string)($filters['model_id'] ?? ''));
        $status = strtolower(trim((string)($filters['status'] ?? '')));
        $dateFrom = trim((string)($filters['date_from'] ?? ''));
        $dateTo = trim((string)($filters['date_to'] ?? ''));
        $page = max(1, (int)($filters['page'] ?? 1));
        $limit = max(1, min(100, (int)($filters['limit'] ?? 30)));
        $offset = ($page - 1) * $limit;

        if ($dept !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
        }

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return ['logs' => [], 'total' => 0, 'page' => $page, 'limit' => $limit];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'uldc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'l.department_code IN (' . implode(', ', $ph) . ')';
        }
        if ($dept !== '') {
            $where[] = 'l.department_code = :dept';
            $params['dept'] = $dept;
        }
        if ($aiId !== '') {
            $where[] = 'l.ai_employee_id = :eid';
            $params['eid'] = $aiId;
        }
        if ($providerId !== '') {
            $where[] = 'l.provider_id = :pid';
            $params['pid'] = $providerId;
        }
        if ($modelId !== '') {
            $where[] = 'l.model_id = :mid';
            $params['mid'] = $modelId;
        }
        if ($status !== '') {
            $where[] = 'l.status = :st';
            $params['st'] = $status;
        }
        if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
            $where[] = 'l.created_at >= :df';
            $params['df'] = $dateFrom . ' 00:00:00';
        }
        if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
            $where[] = 'l.created_at <= :dt';
            $params['dt'] = $dateTo . ' 23:59:59';
        }

        $whereSql = implode(' AND ', $where);
        $cnt = $db->fetchOne("SELECT COUNT(*) AS cnt FROM hacos_ai_usage_logs l WHERE {$whereSql}", $params);
        $rows = $db->fetchAll(
            "SELECT l.*, ae.employee_code, ae.display_name AS ai_employee_name,
                    tu.full_name AS triggered_by_name,
                    p.provider_code, p.display_name AS provider_name,
                    m.provider_model_id, m.display_name AS model_name
             FROM hacos_ai_usage_logs l
             LEFT JOIN hacos_ai_employees ae ON ae.id = l.ai_employee_id
             LEFT JOIN users tu ON tu.id = l.triggered_by_user_id
             LEFT JOIN hacos_ai_providers p ON p.id = l.provider_id
             LEFT JOIN hacos_ai_models m ON m.id = l.model_id
             WHERE {$whereSql}
             ORDER BY l.created_at DESC
             LIMIT {$limit} OFFSET {$offset}",
            $params
        );
        foreach ($rows as &$r) {
            $r['input_tokens'] = (int)$r['input_tokens'];
            $r['output_tokens'] = (int)$r['output_tokens'];
            $r['cached_tokens'] = (int)($r['cached_tokens'] ?? 0);
            $r['total_tokens'] = (int)$r['total_tokens'];
            $r['fallback_used'] = !empty($r['fallback_used']);
            $r['media_units'] = (int)($r['media_units'] ?? 0);
            $r['usage_units'] = isset($r['usage_units']) ? (float)$r['usage_units'] : (float)($r['media_units'] > 0 ? $r['media_units'] : $r['total_tokens']);
            $r['usage_unit_type'] = $r['usage_unit_type'] ?? ($r['media_units'] > 0 ? 'media_units' : 'tokens');
            $r['pricing_version'] = isset($r['pricing_version']) && $r['pricing_version'] !== null ? (int)$r['pricing_version'] : null;
            $r['estimated_cost_usd'] = (float)$r['estimated_cost_usd'];
            $r['actual_cost_usd'] = $r['actual_cost_usd'] !== null ? (float)$r['actual_cost_usd'] : null;
            $r['latency_ms'] = (int)$r['latency_ms'];
        }
        unset($r);

        return [
            'logs' => $rows,
            'total' => (int)($cnt['cnt'] ?? 0),
            'page' => $page,
            'limit' => $limit,
        ];
    }

    public static function reconcileActualUsageCost(Database $db, array $ctx, string $usageId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $row = $db->fetchOne('SELECT * FROM hacos_ai_usage_logs WHERE id = :id LIMIT 1', ['id' => $usageId]);
        if (!$row) {
            Response::notFound('Usage log entry not found.');
        }
        HacosPermissionService::requirePermission($ctx, 'hacos.budgets.manage', $db, $request, (string)$row['department_code']);

        if (!isset($payload['actual_cost_usd']) || !is_numeric($payload['actual_cost_usd'])) {
            Response::error('Numeric actual_cost_usd is required.', 422);
        }
        $actualCost = round(max(0.0, (float)$payload['actual_cost_usd']), 6);

        $db->withTransaction(function (Database $txDb) use ($usageId, $actualCost): void {
            $locked = $txDb->fetchOne('SELECT * FROM hacos_ai_usage_logs WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $usageId]);
            if (!$locked) {
                return;
            }
            $prevActual = $locked['actual_cost_usd'] !== null ? (float)$locked['actual_cost_usd'] : 0.0;
            $delta = round($actualCost - $prevActual, 6);

            $txDb->execute(
                'UPDATE hacos_ai_usage_logs SET actual_cost_usd = :act, cost_basis = "reconciled" WHERE id = :id',
                ['act' => $actualCost, 'id' => $usageId]
            );

            if (abs($delta) >= 0.000001) {
                $dayKey = substr((string)($locked['created_at'] ?? gmdate('Y-m-d')), 0, 10);
                $monthKey = substr($dayKey, 0, 7);
                $txDb->execute(
                    'UPDATE hacos_budgets
                     SET spent_actual_usd = GREATEST(0, spent_actual_usd + :delta)
                     WHERE (
                         (scope_type = "global" AND scope_id = "GLOBAL")
                         OR (scope_type = "department" AND scope_id = :dc)
                         OR (scope_type = "ai_employee" AND scope_id = :eid AND :eid2 != "")
                         OR (scope_type = "provider" AND scope_id = :pid AND :pid2 != "")
                         OR (scope_type = "model" AND scope_id = :mid AND :mid2 != "")
                     )
                     AND period_key IN (:pk_day, :pk_month)',
                    [
                        'delta' => $delta,
                        'dc' => (string)$locked['department_code'],
                        'eid' => (string)($locked['ai_employee_id'] ?? ''),
                        'eid2' => (string)($locked['ai_employee_id'] ?? ''),
                        'pid' => (string)($locked['provider_id'] ?? ''),
                        'pid2' => (string)($locked['provider_id'] ?? ''),
                        'mid' => (string)($locked['model_id'] ?? ''),
                        'mid2' => (string)($locked['model_id'] ?? ''),
                        'pk_day' => $dayKey,
                        'pk_month' => $monthKey,
                    ]
                );
            }

            if (!empty($locked['request_id'])) {
                $txDb->execute(
                    'UPDATE hacos_budget_reservations SET settled_actual_usd = :sa WHERE request_id = :rid AND status = "settled"',
                    ['sa' => $actualCost, 'rid' => $locked['request_id']]
                );
            }
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_USAGE_COST_RECONCILED',
            'ai_usage_log',
            $usageId,
            [
                'estimated_cost_usd' => (float)$row['estimated_cost_usd'],
                'previous_actual_cost_usd' => $row['actual_cost_usd'],
                'reconciled_actual_cost_usd' => $actualCost,
            ],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_ai_usage_logs WHERE id = :id LIMIT 1', ['id' => $usageId]) ?: [];
    }

    public static function getPerformanceMetrics(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.usage.view', $db, $request);

        $dept = strtoupper(trim((string)($filters['department'] ?? '')));
        $aiId = trim((string)($filters['ai_employee_id'] ?? ''));
        $providerId = trim((string)($filters['provider_id'] ?? ''));
        $modelId = trim((string)($filters['model_id'] ?? ''));
        $dateFrom = trim((string)($filters['date_from'] ?? ''));
        $dateTo = trim((string)($filters['date_to'] ?? ''));

        if ($dept !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
        }

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [
                    'totals' => [
                        'total_requests' => 0, 'successful_requests' => 0, 'failed_requests' => 0,
                        'budget_blocked_requests' => 0, 'total_tokens' => 0,
                        'estimated_cost_usd' => 0.0, 'actual_cost_usd' => 0.0,
                        'reconciled_count' => 0, 'avg_latency_ms' => 0,
                        'completed_runs' => 0, 'failed_runs' => 0,
                    ],
                    'by_department' => [],
                    'by_provider_model' => [],
                    'by_ai_employee' => [],
                ];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'pdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'department_code IN (' . implode(', ', $ph) . ')';
        }
        if ($dept !== '') {
            $where[] = 'department_code = :dept';
            $params['dept'] = $dept;
        }
        if ($aiId !== '') {
            $where[] = 'ai_employee_id = :eid';
            $params['eid'] = $aiId;
        }
        if ($providerId !== '') {
            $where[] = 'provider_id = :pid';
            $params['pid'] = $providerId;
        }
        if ($modelId !== '') {
            $where[] = 'model_id = :mid';
            $params['mid'] = $modelId;
        }
        if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
            $where[] = 'created_at >= :df';
            $params['df'] = $dateFrom . ' 00:00:00';
        }
        if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
            $where[] = 'created_at <= :dt';
            $params['dt'] = $dateTo . ' 23:59:59';
        }

        $whereSql = implode(' AND ', $where);
        $totals = $db->fetchOne(
            "SELECT COUNT(*) AS total_requests,
                    SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successful_requests,
                    SUM(CASE WHEN status IN ('failed','blocked') THEN 1 ELSE 0 END) AS failed_requests,
                    SUM(CASE WHEN status = 'budget_blocked' THEN 1 ELSE 0 END) AS budget_blocked_requests,
                    COALESCE(SUM(total_tokens), 0) AS total_tokens,
                    COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd,
                    COALESCE(SUM(COALESCE(actual_cost_usd, 0)), 0) AS actual_cost_usd,
                    SUM(CASE WHEN actual_cost_usd IS NOT NULL THEN 1 ELSE 0 END) AS reconciled_count,
                    COALESCE(ROUND(AVG(latency_ms)), 0) AS avg_latency_ms
             FROM hacos_ai_usage_logs WHERE {$whereSql}",
            $params
        ) ?: [];

        $runStats = $db->fetchOne(
            "SELECT SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_runs,
                    SUM(CASE WHEN status IN ('failed','blocked') THEN 1 ELSE 0 END) AS failed_runs
             FROM hacos_ai_task_runs WHERE {$whereSql}",
            $params
        ) ?: [];

        $byDept = $db->fetchAll(
            "SELECT department_code,
                    COUNT(*) AS requests_count,
                    COALESCE(SUM(total_tokens), 0) AS total_tokens,
                    COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd,
                    COALESCE(SUM(COALESCE(actual_cost_usd, 0)), 0) AS actual_cost_usd,
                    COALESCE(ROUND(AVG(latency_ms)), 0) AS avg_latency_ms
             FROM hacos_ai_usage_logs
             WHERE {$whereSql}
             GROUP BY department_code
             ORDER BY estimated_cost_usd DESC",
            $params
        );

        $byModel = $db->fetchAll(
            "SELECT l.provider_id, l.model_id, p.provider_code, p.display_name AS provider_name,
                    m.provider_model_id, m.display_name AS model_name,
                    COUNT(*) AS requests_count,
                    COALESCE(SUM(l.total_tokens), 0) AS total_tokens,
                    COALESCE(SUM(l.estimated_cost_usd), 0) AS estimated_cost_usd,
                    COALESCE(SUM(COALESCE(l.actual_cost_usd, 0)), 0) AS actual_cost_usd,
                    COALESCE(ROUND(AVG(l.latency_ms)), 0) AS avg_latency_ms
             FROM hacos_ai_usage_logs l
             LEFT JOIN hacos_ai_providers p ON p.id = l.provider_id
             LEFT JOIN hacos_ai_models m ON m.id = l.model_id
             WHERE {$whereSql}
             GROUP BY l.provider_id, l.model_id, p.provider_code, p.display_name, m.provider_model_id, m.display_name
             ORDER BY requests_count DESC",
            $params
        );

        $byAi = $db->fetchAll(
            "SELECT l.ai_employee_id, ae.employee_code, ae.display_name AS ai_employee_name, l.department_code,
                    COUNT(*) AS requests_count,
                    SUM(CASE WHEN l.status = 'success' THEN 1 ELSE 0 END) AS successful_requests,
                    COALESCE(SUM(l.total_tokens), 0) AS total_tokens,
                    COALESCE(SUM(l.estimated_cost_usd), 0) AS estimated_cost_usd,
                    COALESCE(SUM(COALESCE(l.actual_cost_usd, 0)), 0) AS actual_cost_usd,
                    COALESCE(ROUND(AVG(l.latency_ms)), 0) AS avg_latency_ms
             FROM hacos_ai_usage_logs l
             LEFT JOIN hacos_ai_employees ae ON ae.id = l.ai_employee_id
             WHERE {$whereSql} AND l.ai_employee_id IS NOT NULL
             GROUP BY l.ai_employee_id, ae.employee_code, ae.display_name, l.department_code
             ORDER BY requests_count DESC",
            $params
        );

        return [
            'totals' => [
                'total_requests' => (int)($totals['total_requests'] ?? 0),
                'successful_requests' => (int)($totals['successful_requests'] ?? 0),
                'failed_requests' => (int)($totals['failed_requests'] ?? 0),
                'budget_blocked_requests' => (int)($totals['budget_blocked_requests'] ?? 0),
                'total_tokens' => (int)($totals['total_tokens'] ?? 0),
                'estimated_cost_usd' => (float)($totals['estimated_cost_usd'] ?? 0),
                'actual_cost_usd' => (float)($totals['actual_cost_usd'] ?? 0),
                'reconciled_count' => (int)($totals['reconciled_count'] ?? 0),
                'avg_latency_ms' => (int)($totals['avg_latency_ms'] ?? 0),
                'completed_runs' => (int)($runStats['completed_runs'] ?? 0),
                'failed_runs' => (int)($runStats['failed_runs'] ?? 0),
            ],
            'by_department' => $byDept,
            'by_provider_model' => $byModel,
            'by_ai_employee' => $byAi,
        ];
    }
}
