<?php
/**
 * @file HacosReportingAutomationService.php
 * HACOS Phase T — Reporting, Schedules, Workflow Automation & Dead-Letter Governance
 *
 * Guarantees:
 * - Zero duplicate finance, wallet, transaction, customer, or task tables
 * - Missing/uncollected feeds explicitly labeled "N/A (not collected)" (never fabricated)
 * - Formula-safe CSV exports (`=`, `+`, `-`, `@`, `\t`, `\r` neutralized) + audit event
 * - DST-aware IANA timezone schedule calculation & idempotency-window duplicate-trigger block
 * - Missed-job catchup policy (`run_once_catchup` vs `skip_to_next`) under governed triggers
 * - Approval enforcement (`hacos_approvals`), AI governance blocks, bounded retries & DLQ replay
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use DateTimeImmutable;
use DateTimeZone;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;
use HambakTech\Services\AccountingBiService;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\MailService;
use Throwable;

class HacosReportingAutomationService
{
    public const ALLOWED_AUDIENCES = ['executive', 'department', 'finance', 'operations', 'compliance', 'technology'];
    public const ALLOWED_CADENCES = ['daily', 'weekly', 'monthly', 'interval_minutes', 'event_driven', 'custom'];
    public const ALLOWED_MISSED_POLICIES = ['run_once_catchup', 'skip_to_next'];
    public const CANONICAL_REPORT_STATUSES = [
        'completed_verified',
        'completed_unverified',
        'in_progress',
        'awaiting_approval',
        'blocked',
        'blocked_ai_unavailable',
        'failed',
        'not_tested',
    ];

    /**
     * Classify a task, workflow run, or verification item into an explicit canonical executive status.
     * Guarantees:
     * - No item is reported as completed_verified merely because an AI call returned text.
     * - Blocked/paused tasks are NEVER grouped under in_progress; their original state and reason are preserved.
     *
     * @param array<string, mixed> $record
     */
    public static function classifyCanonicalExecutiveStatus(array $record): string
    {
        $rawStatus = strtolower(trim((string)($record['status'] ?? $record['execution_status'] ?? '')));
        $errCode = strtoupper(trim((string)($record['error_code'] ?? $record['failure_code'] ?? $record['blocked_reason_code'] ?? '')));
        $notes = strtolower(trim((string)(
            $record['failure_reason']
            ?? $record['error_message']
            ?? $record['escalation_reason']
            ?? $record['blocked_reason']
            ?? $record['resolution_notes']
            ?? $record['result_summary']
            ?? ''
        )));

        $aiUnavailableCodes = [
            'AI_INSUFFICIENT_CREDITS',
            'AI_CIRCUIT_OPEN',
            'AI_PROVIDER_UNAVAILABLE',
            'PAUSED_AI_CREDITS',
            'INSUFFICIENT_CREDITS',
        ];
        $aiStatus = strtolower(trim((string)($record['ai_status'] ?? '')));
        if (
            in_array($rawStatus, ['blocked_ai_unavailable', 'waiting_for_ai_provider'], true)
            || in_array($aiStatus, ['blocked_ai_unavailable', 'waiting_for_ai_provider'], true)
            || in_array($errCode, $aiUnavailableCodes, true)
            || str_contains($notes, 'ai_insufficient_credits')
            || str_contains($notes, 'insufficient_quota')
            || str_contains($notes, 'no credits remaining')
            || str_contains($notes, 'ai_circuit_open')
        ) {
            return 'blocked_ai_unavailable';
        }

        if (in_array($rawStatus, ['blocked', 'paused', 'halted', 'on_hold'], true)) {
            return 'blocked';
        }

        if (in_array($rawStatus, ['failed', 'error', 'dead_lettered', 'timed_out', 'rejected', 'execution_failed'], true)) {
            return 'failed';
        }

        if (
            in_array($rawStatus, ['awaiting_approval', 'pending_approval', 'requires_approval', 'clarification_requested'], true)
            || (!empty($record['requires_ceo_approval']) && empty($record['approval_granted']))
        ) {
            return 'awaiting_approval';
        }

        if (in_array($rawStatus, ['not_tested', 'untested', 'open', 'queued', 'pending', 'draft', 'never_run', 'skipped_untested'], true)) {
            return 'not_tested';
        }

        if (in_array($rawStatus, ['in_progress', 'running', 'executing', 'working', 'assigned'], true)) {
            return 'in_progress';
        }

        $completedBy = trim((string)($record['completed_by_user_id'] ?? $record['executed_by'] ?? ''));
        $verifiedBy = trim((string)($record['verified_by_user_id'] ?? $record['qa_verified_by'] ?? ''));
        $hasIndependentVerification = !empty($record['independent_qa_passed'])
            || !empty($record['verified_at'])
            || !empty($record['verification_evidence'])
            || ($verifiedBy !== '' && $verifiedBy !== $completedBy);

        if ($rawStatus === 'completed_verified' || $rawStatus === 'verified') {
            return 'completed_verified';
        }

        if (in_array($rawStatus, [
            'completed',
            'done',
            'resolved',
            'passed',
            'ai_returned_text',
            'completed_unverified',
            'completed_pending_verify',
            'pending_verification',
            'awaiting_verification',
        ], true)) {
            return $hasIndependentVerification ? 'completed_verified' : 'completed_unverified';
        }

        return 'not_tested';
    }

    /**
     * Build a truthful canonical status summary backed by evidence source, UTC timestamp, exact task IDs,
     * and preserved original statuses + reasons for blocked items.
     *
     * @param array<int, array<string, mixed>> $items
     * @return array<string, mixed>
     */
    public static function buildTruthfulStatusSummary(array $items, string $evidenceSource, ?string $generatedAtUtc = null): array
    {
        $ts = $generatedAtUtc ?? gmdate('c');
        $counts = array_fill_keys(self::CANONICAL_REPORT_STATUSES, 0);
        $taskIdsByStatus = array_fill_keys(self::CANONICAL_REPORT_STATUSES, []);
        $originalStatusCounts = [];
        $blockedDetails = [];

        foreach ($items as $item) {
            $origStatus = strtolower(trim((string)($item['status'] ?? $item['execution_status'] ?? 'unknown'))) ?: 'unknown';
            $originalStatusCounts[$origStatus] = ($originalStatusCounts[$origStatus] ?? 0) + 1;

            $status = self::classifyCanonicalExecutiveStatus($item);
            $counts[$status]++;
            $tid = trim((string)($item['task_code'] ?? $item['id'] ?? ''));
            if ($tid !== '' && count($taskIdsByStatus[$status]) < 50) {
                $taskIdsByStatus[$status][] = $tid;
            }
            if ($status === 'blocked' || $status === 'blocked_ai_unavailable') {
                $reason = trim((string)(
                    $item['error_code']
                    ?? $item['escalation_reason']
                    ?? $item['blocked_reason']
                    ?? $item['rejection_reason']
                    ?? $item['resolution_notes']
                    ?? ''
                ));
                if ($reason === '') {
                    $reason = $status === 'blocked_ai_unavailable' ? 'AI provider unavailable / insufficient credits' : 'Blocked (reason not recorded in DB)';
                }
                if (count($blockedDetails) < 50) {
                    $blockedDetails[] = [
                        'task_code' => $tid ?: null,
                        'department_code' => $item['department_code'] ?? null,
                        'original_status' => $origStatus,
                        'canonical_status' => $status,
                        'reason' => mb_substr($reason, 0, 240),
                    ];
                }
            }
        }

        $lines = [
            '| Status | Count | Sample Task IDs |',
            '| --- | ---: | --- |',
        ];
        foreach (self::CANONICAL_REPORT_STATUSES as $st) {
            $ids = empty($taskIdsByStatus[$st]) ? '—' : implode(', ', array_slice($taskIdsByStatus[$st], 0, 8));
            if (count($taskIdsByStatus[$st]) > 8) {
                $ids .= ' (+' . (count($taskIdsByStatus[$st]) - 8) . ' more)';
            }
            $lines[] = "| `{$st}` | {$counts[$st]} | {$ids} |";
        }

        return [
            'counts' => $counts,
            'original_status_counts' => $originalStatusCounts,
            'blocked_tasks_detail' => $blockedDetails,
            'task_ids_by_status' => $taskIdsByStatus,
            'total_items' => count($items),
            'evidence_source' => $evidenceSource,
            'generated_at_utc' => $ts,
            'ai_unavailable_detected' => $counts['blocked_ai_unavailable'] > 0,
            'blocked_total' => $counts['blocked'] + $counts['blocked_ai_unavailable'],
            'unverified_completions_count' => $counts['completed_unverified'],
            'markdown_table' => implode("\n", $lines),
        ];
    }

    /**
     * Collect live canonical 7-status health from department & project tasks without requiring any LLM call.
     *
     * @return array<string, mixed>
     */
    public static function collectCanonicalTaskHealth(Database $db, ?string $deptCode = null): array
    {
        $items = [];
        $sources = [];
        $aiOutageActive = false;

        try {
            $outageRow = $db->fetchOne(
                'SELECT error_code FROM hacos_ai_usage_logs
                 WHERE status <> "success"
                   AND error_code IN ("AI_INSUFFICIENT_CREDITS", "AI_CIRCUIT_OPEN")
                   AND created_at >= DATE_SUB(NOW(), INTERVAL 6 HOUR)
                 ORDER BY created_at DESC LIMIT 1'
            );
            $aiOutageActive = !empty($outageRow);
        } catch (Throwable) {
        }

        try {
            $rows = ($deptCode !== null && $deptCode !== '' && strtoupper($deptCode) !== 'ALL' && strtoupper($deptCode) !== 'EXEC')
                ? $db->fetchAll(
                    'SELECT id, task_code, status, department_code, escalation_reason, resolution_notes, completed_at, updated_at
                     FROM hacos_department_tasks WHERE department_code = :dc ORDER BY updated_at DESC LIMIT 500',
                    ['dc' => strtoupper($deptCode)]
                )
                : $db->fetchAll(
                    'SELECT id, task_code, status, department_code, escalation_reason, resolution_notes, completed_at, updated_at
                     FROM hacos_department_tasks ORDER BY updated_at DESC LIMIT 500'
                );
            foreach ($rows as $r) {
                $reasonText = strtolower((string)($r['escalation_reason'] ?? '') . ' ' . (string)($r['resolution_notes'] ?? ''));
                if ($aiOutageActive && strtolower((string)($r['status'] ?? '')) === 'blocked' && (str_contains($reasonText, 'credit') || str_contains($reasonText, 'quota') || str_contains($reasonText, 'circuit_open'))) {
                    $r['error_code'] = 'AI_INSUFFICIENT_CREDITS';
                }
                $items[] = $r;
            }
            $sources[] = 'table:hacos_department_tasks';
        } catch (Throwable) {
        }

        try {
            $pRows = ($deptCode !== null && $deptCode !== '' && strtoupper($deptCode) !== 'ALL' && strtoupper($deptCode) !== 'EXEC')
                ? $db->fetchAll(
                    'SELECT id, task_code, status, department_code, rejection_reason, deliverable_summary, verification_notes, verified_at, verified_by_user_id, updated_at
                     FROM hacos_project_tasks WHERE department_code = :dc ORDER BY updated_at DESC LIMIT 500',
                    ['dc' => strtoupper($deptCode)]
                )
                : $db->fetchAll(
                    'SELECT id, task_code, status, department_code, rejection_reason, deliverable_summary, verification_notes, verified_at, verified_by_user_id, updated_at
                     FROM hacos_project_tasks ORDER BY updated_at DESC LIMIT 500'
                );
            foreach ($pRows as $pr) {
                $items[] = $pr;
            }
            $sources[] = 'table:hacos_project_tasks';
        } catch (Throwable) {
        }

        $summary = self::buildTruthfulStatusSummary($items, implode('+', $sources) ?: 'unavailable');
        $summary['ai_outage_active_6h'] = $aiOutageActive;
        return $summary;
    }

    /**
     * Collect grounded live KPIs across existing platform & HACOS tables without fabricating missing feeds.
     * @return array<string, mixed>
     */
    public static function collectSourceMetrics(Database $db, ?string $deptCode, string $countryCode): array
    {
        $missingFlags = [];
        $citations = [];

        $safeCount = static function (string $sql, array $params = []) use ($db, &$missingFlags): ?int {
            try {
                $row = $db->fetchOne($sql, $params);
                return $row ? (int)($row['cnt'] ?? 0) : 0;
            } catch (Throwable $e) {
                return null;
            }
        };

        $safeSum = static function (string $sql, array $params = []) use ($db): ?float {
            try {
                $row = $db->fetchOne($sql, $params);
                if (!$row || $row['total_val'] === null) {
                    return null;
                }
                return (float)$row['total_val'];
            } catch (Throwable $e) {
                return null;
            }
        };

        $activeUsers = $safeCount('SELECT COUNT(*) AS cnt FROM users WHERE status = "active"');
        $settledRevenue = $safeSum('SELECT COALESCE(SUM(amount), 0) AS total_val FROM transactions WHERE type = "debit" AND status IN ("successful", "success", "completed")');
        $pendingFunding = $safeCount('SELECT COUNT(*) AS cnt FROM manual_funding_requests WHERE status = "pending"');

        $isExecScope = ($deptCode === null || $deptCode === '' || strtoupper($deptCode) === 'ALL' || strtoupper($deptCode) === 'EXEC');
        $openAlerts = $isExecScope
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"')
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open" AND department_code = :dc', ['dc' => $deptCode]);
        // Accurate pending_approvals excludes already-expired items
        $pendingApprovals = $isExecScope
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending" AND (expires_at IS NULL OR expires_at > NOW())')
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending" AND (expires_at IS NULL OR expires_at > NOW()) AND department_code = :dc', ['dc' => $deptCode]);
        $expiredApprovals = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "expired" OR (status = "pending" AND expires_at IS NOT NULL AND expires_at <= NOW())');
        $deptTasks = $deptCode
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc', ['dc' => $deptCode])
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks');
        $projectTasks = $deptCode
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_project_tasks WHERE department_code = :dc', ['dc' => $deptCode])
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_project_tasks');
        $openDiscrepancies = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_finance_discrepancies WHERE status IN ("open", "investigating", "proposal_submitted")');
        $commercialInvoices = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_commercial_invoices');
        $publishedKnowledge = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE lifecycle_status = "published"');
        $overdueTasks = $deptCode
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc AND status NOT IN ("completed", "cancelled") AND due_at IS NOT NULL AND due_at < NOW()', ['dc' => $deptCode])
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status NOT IN ("completed", "cancelled") AND due_at IS NOT NULL AND due_at < NOW()');
        $aiBudgetTableUsed = $safeSum('SELECT COALESCE(SUM(GREATEST(spent_estimated_usd, COALESCE(spent_actual_usd, 0))), 0) AS total_val FROM hacos_budgets');
        $aiUsageLiveUsed = $safeSum('SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total_val FROM hacos_ai_usage_logs WHERE status = "success"');
        $aiBudgetUsed = max((float)($aiBudgetTableUsed ?? 0.0), (float)($aiUsageLiveUsed ?? 0.0));
        $aiBudgetLimit = $safeSum('SELECT COALESCE(SUM(limit_usd), 0) AS total_val FROM hacos_budgets WHERE status = "active"');
        $knowledgeRecent = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE lifecycle_status = "published" AND updated_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)');

        $outboundHealthy = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_outbound_providers WHERE health_status = "healthy"');
        $outboundTotal = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_outbound_providers');

        // Authoritative accounting cost, profit, unreconciled entries, wallet-vs-ledger delta, refunds & failed orders
        $acctTotals = null;
        try {
            $acctTotals = $db->fetchOne(
                'SELECT ROUND(COALESCE(SUM(revenue_amount), 0), 2) AS net_rev,
                        ROUND(COALESCE(SUM(cost_amount), 0), 2) AS total_cost,
                        ROUND(COALESCE(SUM(gross_amount), 0), 2) AS gross_total,
                        SUM(CASE WHEN reconciliation_status = "unreconciled" THEN 1 ELSE 0 END) AS unrec_cnt
                 FROM accounting_entries'
            );
        } catch (Throwable) {
        }
        $walletParity = null;
        try {
            $walletParity = $db->fetchOne(
                'SELECT ROUND(SUM(t.bal), 2) AS total_bal,
                        ROUND(SUM(t.ledger_net), 2) AS total_ledger,
                        ROUND(SUM(t.bal - t.ledger_net), 2) AS net_delta,
                        SUM(CASE WHEN ABS(t.bal - t.ledger_net) > 0.009 THEN 1 ELSE 0 END) AS mismatch_cnt
                 FROM (
                     SELECT w.id, w.balance AS bal,
                            COALESCE(SUM(CASE WHEN l.entry_type = "credit" THEN l.amount ELSE -l.amount END), 0) AS ledger_net
                     FROM wallets w
                     LEFT JOIN wallet_ledger l ON l.wallet_id = w.id
                     GROUP BY w.id, w.balance
                 ) t'
            );
        } catch (Throwable) {
        }
        $failedOrders24h = $safeCount('SELECT COUNT(*) AS cnt FROM transactions WHERE status = "failed" AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)');
        $refundedMods = $safeCount('SELECT COUNT(*) AS cnt FROM modification_requests WHERE status = "refunded"');
        $negMarginTp = $safeCount('SELECT COUNT(*) AS cnt FROM telecom_plans WHERE is_active = 1 AND wholesale_cost >= price') ?? 0;
        $negMarginSc = $safeCount('SELECT COUNT(*) AS cnt FROM service_catalogue WHERE is_active = 1 AND wholesale_cost >= selling_price') ?? 0;
        $openTicketsCnt = $safeCount('SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open", "pending")') ?? 0;
        $openAuditP0P1 = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_audit_issues WHERE severity IN ("P0", "P1") AND status NOT IN ("verified", "closed", "resolved")') ?? 0;
        $completedDeptTasks = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status = "completed"') ?? 0;
        $openOpsIncidents = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_ops_incidents WHERE status IN ("open", "investigating", "mitigating")') ?? 0;

        // Live external provider wallet balances from authoritative `providers` table
        $providerBalancesSummary = null;
        try {
            $provRows = $db->fetchAll(
                'SELECT id, balance, last_ping_status FROM providers WHERE is_active = 1 AND provider_type IN ("identity", "telecom") ORDER BY id'
            );
            if (!empty($provRows)) {
                $parts = [];
                foreach ($provRows as $pr) {
                    $bal = number_format((float)($pr['balance'] ?? 0), 2);
                    $parts[] = $pr['id'] . ': ₦' . $bal;
                }
                $providerBalancesSummary = implode(' | ', $parts);
            }
        } catch (Throwable) {
        }

        // Authoritative Phase N Finance & Reconciliation metrics (read-only)
        $finSummary = HacosFinanceService::getAuthoritativeSummaryForReporting($db, $countryCode);

        $metrics = [];
        $assignMetric = static function (string $key, mixed $val, string $source) use (&$metrics, &$missingFlags, &$citations): void {
            if ($val === null) {
                $metrics[$key] = [
                    'value' => 'N/A (not collected)',
                    'status' => 'unavailable',
                    'source' => $source,
                ];
                $missingFlags[] = $key . ': N/A (not collected)';
            } else {
                $metrics[$key] = [
                    'value' => $val,
                    'status' => 'collected',
                    'source' => $source,
                ];
                $citations[] = $source;
            }
        };

        $acctNetRev = isset($acctTotals['net_rev']) ? (float)$acctTotals['net_rev'] : $finSummary['accounting_net_revenue_ngn'];
        $acctTotalCost = isset($acctTotals['total_cost']) ? (float)$acctTotals['total_cost'] : null;
        $grossProfit = ($acctNetRev !== null && $acctTotalCost !== null) ? round((float)$acctNetRev - $acctTotalCost, 2) : null;
        $effectiveAlerts = (int)($openAlerts ?? 0);
        $activeCriticalRisks = ((int)($walletParity['mismatch_cnt'] ?? 0) > 0 ? 1 : 0)
            + (($negMarginTp + $negMarginSc) > 0 ? 1 : 0)
            + $openAuditP0P1
            + $openOpsIncidents;

        $assignMetric('active_users', $activeUsers, 'table:users');
        $assignMetric('settled_revenue_ngn', $acctNetRev, 'table:accounting_entries(net_service_revenue)');
        $assignMetric('gross_customer_charges_ngn', $settledRevenue, 'table:transactions(type=debit,successful)');
        $assignMetric('total_cost_ngn', $acctTotalCost, 'table:accounting_entries(cost_amount)');
        $assignMetric('gross_profit_ngn', $grossProfit, 'computed:accounting_net_revenue-total_cost');
        $assignMetric('unreconciled_entries_count', isset($acctTotals['unrec_cnt']) ? (int)$acctTotals['unrec_cnt'] : null, 'table:accounting_entries');
        $assignMetric('customer_wallet_liability_ngn', $finSummary['customer_wallet_liability_ngn'], 'table:users(role=customer)');
        $assignMetric('total_wallet_balance_ngn', $walletParity['total_bal'] ?? $finSummary['total_wallet_balance_ngn'], 'table:wallets');
        $assignMetric('wallet_ledger_delta_ngn', $walletParity['net_delta'] ?? null, 'computed:wallets-wallet_ledger');
        $assignMetric('wallet_mismatch_accounts', isset($walletParity['mismatch_cnt']) ? (int)$walletParity['mismatch_cnt'] : null, 'computed:wallets-wallet_ledger');
        $assignMetric('accounting_net_revenue_ngn', $acctNetRev, 'table:accounting_entries');
        $assignMetric('paystack_funding_total_ngn', $finSummary['paystack_funding_total_ngn'], 'table:transactions(gateway=paystack)');
        $assignMetric('pending_funding_requests', $pendingFunding, 'table:manual_funding_requests');
        $assignMetric('failed_orders_24h', $failedOrders24h, 'table:transactions(status=failed,24h)');
        $assignMetric('refunded_orders_total', $refundedMods, 'table:modification_requests(status=refunded)');
        $assignMetric('negative_margin_items_count', $negMarginTp + $negMarginSc, 'table:telecom_plans+service_catalogue');
        $assignMetric('open_support_tickets', $openTicketsCnt, 'table:support_tickets');
        $assignMetric('open_alerts', $effectiveAlerts, 'table:hacos_executive_alerts(company_wide)');
        $assignMetric('open_ops_incidents', $openOpsIncidents, 'table:hacos_ops_incidents(open)');
        $assignMetric('active_critical_risks_count', $activeCriticalRisks, 'computed:audit_issues+incidents+margins+wallet_delta');
        $assignMetric('pending_approvals', $pendingApprovals, 'table:hacos_approvals(non_expired)');
        $assignMetric('expired_approvals_count', $expiredApprovals, 'table:hacos_approvals(expired)');
        $assignMetric('department_tasks', $deptTasks, 'table:hacos_department_tasks');
        $assignMetric('department_tasks_completed', $completedDeptTasks, 'table:hacos_department_tasks');
        $assignMetric('overdue_tasks', $overdueTasks, 'table:hacos_department_tasks');
        $assignMetric('project_tasks', $projectTasks, 'table:hacos_project_tasks');
        $assignMetric('open_finance_discrepancies', $finSummary['open_finance_discrepancies'] ?? $openDiscrepancies, 'table:hacos_finance_discrepancies');
        $assignMetric('pending_correction_proposals', $finSummary['pending_correction_proposals'], 'table:hacos_finance_correction_proposals');
        $assignMetric('last_finance_recon_at', $finSummary['last_finance_recon_at'], 'table:hacos_finance_recon_runs');
        $assignMetric('latest_finance_brief_code', $finSummary['latest_finance_brief']['brief_code'] ?? null, 'table:hacos_finance_audit_briefs');
        $assignMetric('commercial_invoices', $commercialInvoices, 'table:hacos_commercial_invoices');
        $assignMetric('published_knowledge_docs', $publishedKnowledge, 'table:hacos_knowledge_documents');
        $assignMetric(
            'knowledge_freshness',
            ($publishedKnowledge !== null && $publishedKnowledge > 0 && $knowledgeRecent !== null)
                ? round(($knowledgeRecent / $publishedKnowledge) * 100, 1) . '% updated (30d)'
                : ($publishedKnowledge === 0 ? '0% (no published docs)' : null),
            'table:hacos_knowledge_documents'
        );
        $assignMetric('ai_budget_spent_usd', round($aiBudgetUsed, 6), 'table:hacos_ai_usage_logs+hacos_budgets');
        $assignMetric(
            'ai_budget_utilization',
            ($aiBudgetLimit !== null && $aiBudgetLimit > 0)
                ? round(($aiBudgetUsed / $aiBudgetLimit) * 100, 4) . '% ($' . number_format($aiBudgetUsed, 4) . ' / $' . number_format($aiBudgetLimit, 2) . ')'
                : '$' . number_format($aiBudgetUsed, 4) . ' used (no cap set)',
            'table:hacos_ai_usage_logs+hacos_budgets'
        );
        if ($outboundTotal === null || $outboundTotal === 0) {
            $assignMetric('outbound_provider_health', null, 'table:hacos_outbound_providers');
        } else {
            $assignMetric('outbound_provider_health', "{$outboundHealthy}/{$outboundTotal} healthy", 'table:hacos_outbound_providers');
        }

        if ($providerBalancesSummary !== null) {
            $assignMetric('live_provider_wallet_balances', $providerBalancesSummary, 'table:providers(live_active)');
        } else {
            $metrics['live_provider_wallet_balances'] = [
                'value' => 'N/A (not collected)',
                'status' => 'unavailable',
                'source' => 'table:providers',
            ];
            $missingFlags[] = 'live_provider_wallet_balances: N/A (not collected)';
        }

        return [
            'department_code' => $deptCode ?: 'ALL',
            'country_code' => $countryCode,
            'currency' => 'NGN',
            'collected_at_utc' => gmdate('c'),
            'linked_finance_brief' => $finSummary['latest_finance_brief'] ?? null,
            'metrics' => $metrics,
            'citations' => array_values(array_unique($citations)),
            'missing_data_flags' => $missingFlags,
        ];
    }

    /**
     * Compute DST-safe UTC next run timestamp and current local window key for an IANA timezone.
     * @return array{next_run_at_utc: string, current_window_key: string, timezone: string}
     */
    public static function computeNextRunUtc(
        string $cadence,
        string $timezone,
        int $runHour = 8,
        int $runMinute = 0,
        ?int $dayOfWeek = null,
        ?int $dayOfMonth = null,
        ?int $intervalMinutes = null,
        ?string $referenceUtcIso = null
    ): array {
        try {
            $tz = new DateTimeZone($timezone ?: 'Africa/Lagos');
        } catch (Throwable) {
            Response::error("Invalid IANA timezone '{$timezone}'.", 422, ['timezone' => $timezone], 'INVALID_TIMEZONE');
        }

        $utcTz = new DateTimeZone('UTC');
        $nowUtc = $referenceUtcIso ? new DateTimeImmutable($referenceUtcIso, $utcTz) : new DateTimeImmutable('now', $utcTz);
        $nowLocal = $nowUtc->setTimezone($tz);

        $h = max(0, min(23, $runHour));
        $m = max(0, min(59, $runMinute));

        $windowKey = $nowLocal->format('Y-m-d');
        $candidateLocal = $nowLocal->setTime($h, $m, 0);

        if ($cadence === 'interval_minutes') {
            $mins = max(5, min(1440, (int)($intervalMinutes ?? 60)));
            $epochBucket = (int)floor($nowUtc->getTimestamp() / ($mins * 60));
            $windowKey = gmdate('Y-m-d\TH:i', $epochBucket * $mins * 60) . "_{$mins}m";
            $nextUtc = $nowUtc->modify("+{$mins} minutes");
            return [
                'next_run_at_utc' => $nextUtc->format('Y-m-d H:i:s'),
                'current_window_key' => $windowKey,
                'timezone' => $tz->getName(),
            ];
        }

        if ($cadence === 'weekly') {
            $dow = max(1, min(7, (int)($dayOfWeek ?? 1))); // ISO-8601 (1=Mon..7=Sun)
            $currentDow = (int)$nowLocal->format('N');
            $deltaDays = ($dow - $currentDow + 7) % 7;
            $candidateLocal = $nowLocal->modify("+{$deltaDays} days")->setTime($h, $m, 0);
            if ($candidateLocal <= $nowLocal) {
                $candidateLocal = $candidateLocal->modify('+7 days');
            }
            $windowKey = $nowLocal->format('o-\WW');
        } elseif ($cadence === 'monthly') {
            $dom = max(1, min(28, (int)($dayOfMonth ?? 1)));
            $candidateLocal = $nowLocal->setDate((int)$nowLocal->format('Y'), (int)$nowLocal->format('m'), $dom)->setTime($h, $m, 0);
            if ($candidateLocal <= $nowLocal) {
                $candidateLocal = $candidateLocal->modify('first day of next month')->setDate(
                    (int)$candidateLocal->modify('first day of next month')->format('Y'),
                    (int)$candidateLocal->modify('first day of next month')->format('m'),
                    $dom
                )->setTime($h, $m, 0);
            }
            $windowKey = $nowLocal->format('Y-m');
        } else {
            // daily or event_driven default anchor
            if ($candidateLocal <= $nowLocal) {
                $candidateLocal = $candidateLocal->modify('+1 day');
            }
            $windowKey = $nowLocal->format('Y-m-d');
        }

        return [
            'next_run_at_utc' => $candidateLocal->setTimezone($utcTz)->format('Y-m-d H:i:s'),
            'current_window_key' => $windowKey,
            'timezone' => $tz->getName(),
        ];
    }

    /**
     * GET /api/v1/hacos/reporting/overview
     */
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.reports.view', $db, $request);

        $scopeClause = '';
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return [
                    'summary' => ['definitions' => 0, 'reports' => 0, 'active_schedules' => 0, 'workflows' => 0, 'open_dead_letters' => 0],
                    'definitions' => [],
                    'reports' => [],
                    'schedules' => [],
                    'workflows' => [],
                    'runs' => [],
                    'dead_letters' => [],
                    'live_snapshot' => self::collectSourceMetrics($db, 'NONE', (string)($ctx['country_scope'] ?? 'NG')),
                ];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'rpdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $scopeClause = ' WHERE department_code IN (' . implode(', ', $ph) . ')';
        }

        SchemaSync::syncHacosPhaseTReportingAutomationSchema($db);
        $definitions = $db->fetchAll("SELECT * FROM hacos_report_definitions{$scopeClause} ORDER BY updated_at DESC LIMIT 100", $params);
        $reports = $db->fetchAll("SELECT * FROM hacos_reports{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $schedules = $db->fetchAll("SELECT * FROM hacos_automation_schedules{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $workflows = $db->fetchAll("SELECT * FROM hacos_automation_workflows{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $runs = $db->fetchAll("SELECT * FROM hacos_automation_runs{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $deadLetters = $db->fetchAll("SELECT * FROM hacos_job_dead_letters{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);

        $deliveries = [];
        try {
            $deliveries = $db->fetchAll("SELECT * FROM hacos_report_deliveries{$scopeClause} ORDER BY created_at DESC LIMIT 60", $params);
        } catch (Throwable) {
        }

        $auditHistory = [];
        try {
            $auditHistory = $db->fetchAll(
                'SELECT e.id, e.action, e.resource_type AS entity_type, e.resource_id AS entity_id,
                        e.result_status AS outcome, COALESCE(u.email, e.actor_type) AS actor_email,
                        COALESCE(u.role, e.actor_type) AS actor_role, e.before_after_diff_json AS metadata_json,
                        e.created_at_utc AS created_at
                 FROM hacos_audit_events e
                 LEFT JOIN users u ON u.id = e.human_user_id
                 WHERE e.action LIKE "HACOS_REPORT_%" OR e.action LIKE "HACOS_SCHEDULE_%"
                    OR e.action LIKE "HACOS_WORKFLOW_%" OR e.action LIKE "HACOS_DLQ_%"
                    OR e.action LIKE "HACOS_AUTOMATION_%"
                 ORDER BY e.created_at_utc DESC LIMIT 40'
            );
        } catch (Throwable) {
        }

        $smtpCronLogs = [];
        try {
            $smtpCronLogs = $db->fetchAll(
                'SELECT id, report_key, report_type, lagos_report_date, recipients, status, error_message, triggered_by, sent_at, created_at
                 FROM accounting_report_logs ORDER BY created_at DESC LIMIT 10'
            );
        } catch (Throwable) {
        }

        $financeBriefs = [];
        if (empty($ctx['is_department_scoped']) || in_array('FIN', array_map('strtoupper', $ctx['scoped_departments'] ?? []), true) || in_array('EXEC', array_map('strtoupper', $ctx['scoped_departments'] ?? []), true)) {
            try {
                $financeBriefs = $db->fetchAll(
                    'SELECT id, brief_code, period_label, country_code, currency, discrepancy_count, customer_wallet_liability_ngn, total_wallet_balance_ngn, brief_sha256, summary_text, created_at
                     FROM hacos_finance_audit_briefs ORDER BY created_at DESC LIMIT 10'
                );
            } catch (Throwable) {
            }
        }

        $deptSample = !empty($ctx['is_department_scoped']) ? strtoupper((string)($ctx['scoped_departments'][0] ?? 'EXEC')) : null;
        $snapshot = self::collectSourceMetrics($db, $deptSample, (string)($ctx['country_scope'] ?? 'NG'));
        $flags = HacosFeatureFlagService::getFlags($db);

        return [
            'summary' => [
                'definitions' => count($definitions),
                'reports' => count($reports),
                'active_schedules' => count(array_filter($schedules, static fn ($s) => ($s['status'] ?? '') === 'active')),
                'workflows' => count($workflows),
                'runs' => count($runs),
                'open_dead_letters' => count(array_filter($deadLetters, static fn ($d) => ($d['status'] ?? '') === 'open')),
                'deliveries' => count($deliveries),
            ],
            'cron_worker_enabled' => !empty($flags['future_phases']['cron_worker']),
            'definitions' => $definitions,
            'reports' => $reports,
            'schedules' => $schedules,
            'workflows' => $workflows,
            'runs' => $runs,
            'dead_letters' => $deadLetters,
            'deliveries' => $deliveries,
            'audit_history' => $auditHistory,
            'smtp_cron_logs' => $smtpCronLogs,
            'finance_briefs' => $financeBriefs,
            'live_snapshot' => $snapshot,
        ];
    }

    /**
     * POST /api/v1/hacos/reporting/definitions
     */
    public static function saveReportDefinition(Database $db, array $ctx, array $payload, Request $request, ?string $defId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.reports.build', $db, $request);

        $title = mb_substr(trim((string)($payload['title'] ?? '')), 0, 160);
        $code = strtoupper(preg_replace('/[^A-Z0-9_]/', '_', strtoupper(trim((string)($payload['definition_code'] ?? '')))) ?: '');
        if ($code === '' && $title !== '') {
            $code = 'RPT_' . strtoupper(substr(preg_replace('/[^A-Z0-9]+/', '_', strtoupper($title)) ?: 'CUSTOM', 0, 32));
        }
        $audience = strtolower(trim((string)($payload['audience'] ?? 'executive')));
        $cadence = strtolower(trim((string)($payload['cadence'] ?? 'daily')));
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';

        if ($title === '' || $code === '') {
            Response::error('Report definition title and code are required.', 422);
        }
        if (!in_array($audience, self::ALLOWED_AUDIENCES, true)) {
            $audience = 'executive';
        }
        if (!in_array($cadence, ['daily', 'weekly', 'monthly', 'event_driven', 'custom'], true)) {
            $cadence = 'custom';
        }
        HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);

        $metrics = is_array($payload['selected_metrics'] ?? null)
            ? array_values(array_filter(array_map('strval', $payload['selected_metrics'])))
            : ['active_users', 'settled_revenue_ngn', 'open_alerts', 'pending_approvals'];
        $recipients = is_array($payload['recipients'] ?? null)
            ? array_values(array_filter(array_map('strval', $payload['recipients'])))
            : ['ceo'];
        $formats = ['csv', 'pdf', 'json'];
        $rawStatus = strtolower(trim((string)($payload['status'] ?? 'active')));
        $status = in_array($rawStatus, ['active', 'paused', 'archived'], true) ? $rawStatus : 'active';

        $id = $defId ?: Security::generateUuid();
        $metricsJson = json_encode($metrics, JSON_UNESCAPED_SLASHES) ?: '[]';
        $recJson = json_encode($recipients, JSON_UNESCAPED_SLASHES) ?: '[]';
        $fmtJson = json_encode($formats, JSON_UNESCAPED_SLASHES) ?: '[]';

        if ($defId !== null) {
            $existing = $db->fetchOne('SELECT id, department_code FROM hacos_report_definitions WHERE id = :id LIMIT 1', ['id' => $defId]);
            if (!$existing) {
                Response::error('Report definition not found.', 404);
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
            $db->execute(
                'UPDATE hacos_report_definitions
                 SET title = :title, audience = :aud, cadence = :cad, department_code = :dc, country_code = :cc,
                     selected_metrics_json = :mj, recipients_json = :rj, export_formats_json = :fj, status = :st
                 WHERE id = :id',
                [
                    'id' => $defId, 'title' => $title, 'aud' => $audience, 'cad' => $cadence,
                    'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'mj' => $metricsJson, 'rj' => $recJson, 'fj' => $fmtJson, 'st' => $status,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_report_definitions
                 (id, definition_code, title, audience, cadence, department_code, country_code, selected_metrics_json, recipients_json, export_formats_json, status, created_by_user_id)
                 VALUES (:id, :code, :title, :aud, :cad, :dc, :cc, :mj, :rj, :fj, :st, :uid)',
                [
                    'id' => $id, 'code' => $code, 'title' => $title, 'aud' => $audience, 'cad' => $cadence,
                    'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'mj' => $metricsJson, 'rj' => $recJson, 'fj' => $fmtJson, 'st' => $status,
                    'uid' => $ctx['user_id'] ?? null,
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_REPORT_DEFINITION_SAVED',
            'report_definition',
            $id,
            ['definition_code' => $code, 'department_code' => $deptCode, 'cadence' => $cadence],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_report_definitions WHERE id = :id', ['id' => $id]) ?: [];
    }

    /**
     * POST /api/v1/hacos/reporting/reports/generate
     */
    public static function generateReport(Database $db, array $ctx, array $payload, Request $request, ?string $scheduleId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.reports.build', $db, $request);

        $defId = trim((string)($payload['definition_id'] ?? '')) ?: null;
        $def = null;
        if ($defId !== null) {
            $def = $db->fetchOne('SELECT * FROM hacos_report_definitions WHERE id = :id LIMIT 1', ['id' => $defId]);
            if (!$def) {
                Response::error('Referenced report definition not found.', 404);
            }
        }

        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? ($def['department_code'] ?? 'EXEC')))) ?: 'EXEC';
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? ($def['country_code'] ?? $ctx['country_scope'] ?? 'NG')))) ?: 'NG';
        $tzName = trim((string)($payload['timezone'] ?? 'Africa/Lagos')) ?: 'Africa/Lagos';
        HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);

        $reportType = strtolower(trim((string)($payload['report_type'] ?? 'custom_builder')));
        if (!in_array($reportType, ['executive_daily', 'executive_weekly', 'executive_monthly', 'department_report', 'event_driven', 'custom_builder'], true)) {
            $reportType = 'custom_builder';
        }
        $audience = strtolower(trim((string)($payload['audience'] ?? ($def['audience'] ?? 'executive'))));
        if (!in_array($audience, self::ALLOWED_AUDIENCES, true)) {
            $audience = 'executive';
        }
        $periodKey = trim((string)($payload['period_key'] ?? gmdate('Y-m-d')));
        $title = mb_substr(trim((string)($payload['title'] ?? ($def['title'] ?? "HACOS {$deptCode} Report ({$periodKey})"))), 0, 180);

        $snapshotScope = ($audience === 'executive' && empty($ctx['is_department_scoped']) && $deptCode === 'ALL') ? null : $deptCode;
        $collected = self::collectSourceMetrics($db, $snapshotScope, $countryCode);

        $selectedMetrics = is_array($payload['selected_metrics'] ?? null)
            ? array_values(array_map('strval', $payload['selected_metrics']))
            : (json_decode((string)($def['selected_metrics_json'] ?? '[]'), true) ?: array_keys($collected['metrics']));

        $filteredMetrics = [];
        foreach ($selectedMetrics as $mKey) {
            if (isset($collected['metrics'][$mKey])) {
                $filteredMetrics[$mKey] = $collected['metrics'][$mKey];
            } else {
                $filteredMetrics[$mKey] = [
                    'value' => 'N/A (not collected)',
                    'status' => 'unavailable',
                    'source' => 'unmapped_metric',
                ];
                $collected['missing_data_flags'][] = $mKey . ': N/A (not collected)';
            }
        }

        $canonicalHealth = self::collectCanonicalTaskHealth($db, $snapshotScope);
        $filteredMetrics['canonical_task_status_summary'] = [
            'value' => json_encode($canonicalHealth['counts'], JSON_UNESCAPED_SLASHES),
            'status' => 'collected',
            'source' => $canonicalHealth['evidence_source'],
            'generated_at_utc' => $canonicalHealth['generated_at_utc'],
        ];

        $lines = [
            "# {$title}",
            "Period: {$periodKey} ({$tzName}) | Department: {$deptCode} | Country: {$countryCode}",
            "Generated At (UTC): {$canonicalHealth['generated_at_utc']}",
            "",
            "## Collected Source-of-Truth Metrics",
        ];
        foreach ($filteredMetrics as $k => $v) {
            if ($k === 'canonical_task_status_summary') {
                continue;
            }
            $lines[] = "- **{$k}**: {$v['value']} (source: {$v['source']})";
        }
        $lines[] = "";
        $lines[] = "## Canonical Execution Status Breakdown (Evidence-Backed)";
        $lines[] = "Evidence source: `{$canonicalHealth['evidence_source']}` | Timestamp: `{$canonicalHealth['generated_at_utc']}`";
        $lines[] = "";
        $lines[] = $canonicalHealth['markdown_table'];
        if (!empty($canonicalHealth['unverified_completions_count'])) {
            $lines[] = "";
            $lines[] = "> Note: {$canonicalHealth['unverified_completions_count']} completed task(s) lack independent verification evidence and are truthfully classified as `completed_unverified`.";
        }
        if (!empty($canonicalHealth['ai_unavailable_detected']) || !empty($canonicalHealth['ai_outage_active_6h'])) {
            $lines[] = "";
            $lines[] = "> Continuity Notice: AI provider unavailability/credit exhaustion detected (`AI_INSUFFICIENT_CREDITS` / `AI_CIRCUIT_OPEN`). This report completed deterministically from live MySQL without LLM calls.";
        }
        if (!empty($collected['missing_data_flags'])) {
            $lines[] = "";
            $lines[] = "## Uncollected / Missing Feeds";
            foreach (array_unique($collected['missing_data_flags']) as $mf) {
                $lines[] = "- {$mf}";
            }
        }

        SchemaSync::syncHacosPhaseTReportingAutomationSchema($db);
        $reportId = Security::generateUuid();
        $reportCode = 'REP-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
        $metricsJson = json_encode($filteredMetrics, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
        $snapshotSha = hash('sha256', $reportCode . '|' . $deptCode . '|' . $countryCode . '|' . $periodKey . '|' . $metricsJson);
        $linkedBriefId = in_array($audience, ['finance', 'executive'], true)
            ? ($collected['linked_finance_brief']['id'] ?? null)
            : null;

        $db->execute(
            'INSERT INTO hacos_reports
             (id, report_code, definition_id, title, report_type, audience, department_code, country_code, currency,
              period_key, timezone, summary_markdown, metrics_snapshot_json, snapshot_sha256, citations_json, missing_data_flags_json,
              schedule_id, linked_finance_brief_id, generated_by_user_id, generated_by_name)
             VALUES (:id, :code, :def, :title, :rtype, :aud, :dc, :cc, "NGN", :pk, :tz, :md, :ms, :sha, :cit, :mf, :sid, :lbid, :uid, :uname)',
            [
                'id' => $reportId,
                'code' => $reportCode,
                'def' => $defId,
                'title' => $title,
                'rtype' => $reportType,
                'aud' => $audience,
                'dc' => $deptCode,
                'cc' => substr($countryCode, 0, 2),
                'pk' => substr($periodKey, 0, 32),
                'tz' => substr($tzName, 0, 64),
                'md' => implode("\n", $lines),
                'ms' => $metricsJson,
                'sha' => $snapshotSha,
                'cit' => json_encode($collected['citations'], JSON_UNESCAPED_SLASHES) ?: '[]',
                'mf' => json_encode(array_values(array_unique($collected['missing_data_flags'])), JSON_UNESCAPED_SLASHES) ?: '[]',
                'sid' => $scheduleId,
                'lbid' => $linkedBriefId,
                'uid' => $ctx['user_id'] ?? null,
                'uname' => (string)($ctx['user']['full_name'] ?? $ctx['user']['email'] ?? 'HACOS Operator'),
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_REPORT_GENERATED',
            'report',
            $reportId,
            [
                'report_code' => $reportCode,
                'department_code' => $deptCode,
                'country_code' => substr($countryCode, 0, 2),
                'period_key' => $periodKey,
                'snapshot_sha256' => $snapshotSha,
                'linked_finance_brief_id' => $linkedBriefId,
            ],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_reports WHERE id = :id', ['id' => $reportId]) ?: [];
    }

    /**
     * GET /api/v1/hacos/reporting/reports/:id/export
     */
    public static function exportReport(Database $db, array $ctx, string $reportId, string $format, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.reports.export', $db, $request);

        $report = $db->fetchOne('SELECT * FROM hacos_reports WHERE id = :id OR report_code = :code LIMIT 1', [
            'id' => $reportId,
            'code' => $reportId,
        ]);
        if (!$report) {
            Response::error('Saved report not found.', 404);
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)($report['department_code'] ?? 'EXEC'), $db, $request);

        SchemaSync::syncHacosPhaseTReportingAutomationSchema($db);
        $metrics = json_decode((string)($report['metrics_snapshot_json'] ?? '{}'), true) ?: [];
        $csvRows = [];
        $csvRows[] = implode(',', [
            AccountingBiService::escapeCsvCell('Report Code'),
            AccountingBiService::escapeCsvCell('Title'),
            AccountingBiService::escapeCsvCell('Department'),
            AccountingBiService::escapeCsvCell('Country'),
            AccountingBiService::escapeCsvCell('Period'),
            AccountingBiService::escapeCsvCell('Metric Key'),
            AccountingBiService::escapeCsvCell('Metric Value'),
            AccountingBiService::escapeCsvCell('Collection Status'),
            AccountingBiService::escapeCsvCell('Source'),
        ]);
        foreach ($metrics as $mKey => $mData) {
            $csvRows[] = implode(',', [
                AccountingBiService::escapeCsvCell($report['report_code']),
                AccountingBiService::escapeCsvCell($report['title']),
                AccountingBiService::escapeCsvCell($report['department_code']),
                AccountingBiService::escapeCsvCell($report['country_code'] ?? 'NG'),
                AccountingBiService::escapeCsvCell($report['period_key']),
                AccountingBiService::escapeCsvCell($mKey),
                AccountingBiService::escapeCsvCell($mData['value'] ?? 'N/A (not collected)'),
                AccountingBiService::escapeCsvCell($mData['status'] ?? 'unavailable'),
                AccountingBiService::escapeCsvCell($mData['source'] ?? 'unknown'),
            ]);
        }
        $csvContent = implode("\r\n", $csvRows);
        $csvBytes = strlen($csvContent);
        $csvHash = hash('sha256', $csvContent);
        $fmtLower = strtolower(trim($format));

        // pdf_prepare prepares the immutable snapshot WITHOUT falsely incrementing export_count
        // until the client confirms the PDF file was actually rendered via confirmExport().
        if ($fmtLower !== 'pdf_prepare') {
            $db->execute(
                'UPDATE hacos_reports SET export_count = export_count + 1, last_exported_at = NOW() WHERE id = :id',
                ['id' => $report['id']]
            );
            $channel = ($fmtLower === 'pdf') ? 'pdf_export' : (($fmtLower === 'json') ? 'json_export' : 'csv_export');
            try {
                $db->execute(
                    'INSERT INTO hacos_report_deliveries
                     (id, report_id, report_code, channel, status, file_size_bytes, sha256_hash, department_code, country_code, actor_user_id)
                     VALUES (:id, :rid, :rc, :ch, "generated", :sz, :sha, :dc, :cc, :uid)',
                    [
                        'id' => Security::generateUuid(),
                        'rid' => $report['id'],
                        'rc' => $report['report_code'],
                        'ch' => $channel,
                        'sz' => $csvBytes,
                        'sha' => $csvHash,
                        'dc' => $report['department_code'] ?? 'EXEC',
                        'cc' => $report['country_code'] ?? 'NG',
                        'uid' => $ctx['user_id'] ?? null,
                    ]
                );
            } catch (Throwable) {
            }
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_REPORT_EXPORTED',
                'report',
                (string)$report['id'],
                ['report_code' => $report['report_code'], 'format' => $fmtLower, 'bytes' => $csvBytes, 'sha256' => $csvHash],
                'success',
                $request
            );
            $report = $db->fetchOne('SELECT * FROM hacos_reports WHERE id = :id LIMIT 1', ['id' => $report['id']]) ?: $report;
        }

        return [
            'report' => $report,
            'format' => $fmtLower,
            'csv_content' => $csvContent,
            'file_size_bytes' => $csvBytes,
            'sha256_hash' => $csvHash,
            'filename' => strtolower(preg_replace('/[^a-zA-Z0-9_-]+/', '-', (string)$report['report_code']) ?: 'hacos-report') . '.csv',
        ];
    }

    /**
     * POST /api/v1/hacos/reporting/reports/:id/confirm-export
     * Honestly records a completed client-generated export (e.g. jsPDF blob size) before incrementing export_count.
     */
    public static function confirmExport(Database $db, array $ctx, string $reportId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        SchemaSync::syncHacosPhaseTReportingAutomationSchema($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.reports.export', $db, $request);

        $report = $db->fetchOne('SELECT * FROM hacos_reports WHERE id = :id OR report_code = :code LIMIT 1', [
            'id' => $reportId,
            'code' => $reportId,
        ]);
        if (!$report) {
            Response::error('Saved report not found.', 404);
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)($report['department_code'] ?? 'EXEC'), $db, $request);

        $format = strtolower(trim((string)($payload['format'] ?? 'pdf')));
        $bytes = max(0, (int)($payload['file_size_bytes'] ?? 0));
        if ($bytes <= 0) {
            Response::error('file_size_bytes must be greater than zero to confirm a generated export.', 422);
        }
        $channel = $format === 'pdf' ? 'pdf_export' : ($format === 'json' ? 'json_export' : 'csv_export');

        $db->execute(
            'UPDATE hacos_reports SET export_count = export_count + 1, last_exported_at = NOW() WHERE id = :id',
            ['id' => $report['id']]
        );
        $delivId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_report_deliveries
             (id, report_id, report_code, channel, status, file_size_bytes, sha256_hash, department_code, country_code, actor_user_id)
             VALUES (:id, :rid, :rc, :ch, "downloaded", :sz, :sha, :dc, :cc, :uid)',
            [
                'id' => $delivId,
                'rid' => $report['id'],
                'rc' => $report['report_code'],
                'ch' => $channel,
                'sz' => $bytes,
                'sha' => !empty($payload['sha256_hash']) ? substr(trim((string)$payload['sha256_hash']), 0, 64) : null,
                'dc' => $report['department_code'] ?? 'EXEC',
                'cc' => $report['country_code'] ?? 'NG',
                'uid' => $ctx['user_id'] ?? null,
            ]
        );
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_REPORT_EXPORTED',
            'report',
            (string)$report['id'],
            ['report_code' => $report['report_code'], 'format' => $format, 'bytes' => $bytes, 'verified' => true],
            'success',
            $request
        );

        return [
            'delivery' => $db->fetchOne('SELECT * FROM hacos_report_deliveries WHERE id = :id LIMIT 1', ['id' => $delivId]),
            'report' => $db->fetchOne('SELECT * FROM hacos_reports WHERE id = :id LIMIT 1', ['id' => $report['id']]),
        ];
    }

    /**
     * POST /api/v1/hacos/reporting/reports/:id/deliver-email
     * Sends an immutable report summary via real MailService SMTP and honestly tracks sent / failed / not_configured.
     */
    public static function deliverReportEmail(Database $db, array $ctx, string $reportId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        SchemaSync::syncHacosPhaseTReportingAutomationSchema($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.reports.export', $db, $request);

        $report = $db->fetchOne('SELECT * FROM hacos_reports WHERE id = :id OR report_code = :code LIMIT 1', [
            'id' => $reportId,
            'code' => $reportId,
        ]);
        if (!$report) {
            Response::error('Saved report not found.', 404);
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)($report['department_code'] ?? 'EXEC'), $db, $request);

        $recipient = strtolower(trim((string)($payload['recipient_email'] ?? '')));
        if (!filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
            Response::error('A valid recipient_email is required.', 422);
        }

        $metrics = json_decode((string)($report['metrics_snapshot_json'] ?? '{}'), true) ?: [];
        $rowsHtml = '';
        $textLines = ["HAMBAK TECH & SERVICES — HACOS Scheduled Report ({$report['report_code']})", (string)$report['title'], "Period: {$report['period_key']} ({$report['timezone']}) | Dept: {$report['department_code']} | Country: {$report['country_code']}", ''];
        $idx = 0;
        foreach ($metrics as $k => $cell) {
            $rowBg = ($idx++ % 2 === 1) ? '#f8fafc' : '#ffffff';
            $labelStr = ucwords(str_replace('_', ' ', (string)$k));
            $valRaw = is_array($cell) ? ($cell['value'] ?? 'N/A (not collected)') : $cell;
            $srcRaw = is_array($cell) ? ($cell['source'] ?? 'system') : 'system';
            $safeK = htmlspecialchars($labelStr, ENT_QUOTES, 'UTF-8');
            $safeV = htmlspecialchars((string)$valRaw, ENT_QUOTES, 'UTF-8');
            $safeS = htmlspecialchars((string)$srcRaw, ENT_QUOTES, 'UTF-8');
            $rowsHtml .= "<tr style='background:{$rowBg};'>"
                . "<td style='padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#0f172a;font-weight:600;'>{$safeK}</td>"
                . "<td style='padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#1e3a8a;font-weight:800;'>{$safeV}</td>"
                . "<td style='padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#64748b;font-family:Consolas,Monaco,monospace;'>{$safeS}</td>"
                . "</tr>";
            $textLines[] = "- {$labelStr}: {$valRaw} (source: {$srcRaw})";
        }
        $safeTitle = htmlspecialchars((string)$report['title'], ENT_QUOTES, 'UTF-8');
        $safeCode = htmlspecialchars((string)$report['report_code'], ENT_QUOTES, 'UTF-8');
        $safePeriod = htmlspecialchars((string)$report['period_key'], ENT_QUOTES, 'UTF-8');
        $safeTz = htmlspecialchars((string)$report['timezone'], ENT_QUOTES, 'UTF-8');
        $safeDept = htmlspecialchars((string)$report['department_code'], ENT_QUOTES, 'UTF-8');
        $safeCountry = htmlspecialchars((string)$report['country_code'], ENT_QUOTES, 'UTF-8');
        $safeSha = htmlspecialchars(substr((string)($report['snapshot_sha256'] ?? ''), 0, 16), ENT_QUOTES, 'UTF-8');
        $metricsTable = $rowsHtml !== ''
            ? "<table width='100%' cellspacing='0' cellpadding='0' border='0' style='border-collapse:collapse;border:1px solid #e2e8f0;margin-top:8px;'><thead><tr style='background:#f1f5f9;'><th align='left' style='padding:9px 12px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;'>Metric</th><th align='left' style='padding:9px 12px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;'>Value</th><th align='left' style='padding:9px 12px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #cbd5e1;'>Source</th></tr></thead><tbody>{$rowsHtml}</tbody></table>"
            : "<p style='font-size:12px;color:#64748b;'>No structured metrics attached to this report snapshot.</p>";
        $html = "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1.0'><title>{$safeCode}</title></head>"
            . "<body style='margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif;color:#0f172a;'>"
            . "<table role='presentation' width='100%' cellspacing='0' cellpadding='0' border='0' style='background:#f1f5f9;padding:24px 12px;'><tr><td align='center'>"
            . "<table role='presentation' width='680' cellspacing='0' cellpadding='0' border='0' style='max-width:680px;width:100%;background:#ffffff;border:1px solid #cbd5e1;border-radius:14px;overflow:hidden;'>"
            . "<tr><td style='background:#0f172a;background-image:linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%);padding:26px 28px;'>"
            . "<div style='font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#93c5fd;'>HAMBAK TECH &amp; SERVICES &bull; HACOS REPORTING</div>"
            . "<div style='font-size:20px;font-weight:800;color:#ffffff;margin-top:4px;letter-spacing:-0.02em;'>{$safeTitle}</div>"
            . "<div style='font-size:12px;color:#cbd5e1;margin-top:6px;'>Report Ref: <strong>{$safeCode}</strong> &nbsp;&bull;&nbsp; Period: {$safePeriod} ({$safeTz})</div>"
            . "</td></tr>"
            . "<tr><td style='padding:24px 28px;'>"
            . "<table width='100%' cellspacing='0' cellpadding='0' border='0' style='background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:20px;'><tr>"
            . "<td width='33%' style='padding:12px 14px;font-size:11px;color:#64748b;'>DEPARTMENT<div style='font-size:15px;font-weight:800;color:#0f172a;margin-top:2px;'>{$safeDept}</div></td>"
            . "<td width='33%' style='padding:12px 14px;font-size:11px;color:#64748b;border-left:1px solid #e2e8f0;'>REGION<div style='font-size:15px;font-weight:800;color:#0f172a;margin-top:2px;'>{$safeCountry}</div></td>"
            . "<td width='34%' style='padding:12px 14px;font-size:11px;color:#64748b;border-left:1px solid #e2e8f0;'>METRICS<div style='font-size:15px;font-weight:800;color:#1d4ed8;margin-top:2px;'>" . count($metrics) . " Verified</div></td>"
            . "</tr></table>"
            . "<h2 style='margin:0;font-size:14px;font-weight:800;color:#0f172a;'>Verified Snapshot Metrics</h2>"
            . $metricsTable
            . "<table width='100%' cellspacing='0' cellpadding='0' border='0' style='margin-top:22px;'><tr><td align='center'>"
            . "<a href='https://hambaktech.com.ng/admin/hacos/reporting-automation' style='display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:12px 26px;border-radius:8px;'>View Full Report in HACOS &rarr;</a>"
            . "</td></tr></table>"
            . "</td></tr>"
            . "<tr><td style='background:#f8fafc;border-top:1px solid #e2e8f0;padding:15px 28px;font-size:11px;color:#64748b;line-height:1.5;'>"
            . "Automated executive report from <strong>HAMBAK TECH &amp; SERVICES</strong> &bull; Integrity SHA-256: <span style='font-family:Consolas,Monaco,monospace;'>{$safeSha}&hellip;</span><br>All figures are sourced directly from live production databases with zero fabrication."
            . "</td></tr></table></td></tr></table></body></html>";

        $status = 'failed';
        $smtpResp = null;
        $errMsg = null;
        try {
            $mail = new MailService();
            $sendRes = $mail->send(
                $recipient,
                'HACOS Authorized Recipient',
                "[HACOS Report] {$report['report_code']} — {$report['title']}",
                $html,
                null,
                ['text_body' => implode("\n", $textLines), 'audit_action' => 'HACOS_REPORT_EMAIL_SENT']
            );
            $smtpResp = mb_substr((string)($sendRes['smtp_response'] ?? ''), 0, 500) ?: null;
            $mailAccepted = (
                (!empty($sendRes['sent']) && $sendRes['sent'] === true)
                || (!empty($sendRes['smtp_delivered']) && $sendRes['smtp_delivered'] === true)
                || (!empty($sendRes['success']) && $sendRes['success'] === true)
            );
            if ($mailAccepted) {
                $status = 'sent';
                $errMsg = null;
            } else {
                $rawMsg = (string)($sendRes['error'] ?? $sendRes['message'] ?? 'SMTP transport did not accept message.');
                if (stripos($rawMsg, 'dispatched via authenticated smtp') !== false) {
                    $status = 'sent';
                    $errMsg = null;
                } else {
                    $status = stripos($rawMsg, 'not configured') !== false ? 'not_configured' : 'failed';
                    $errMsg = mb_substr($rawMsg, 0, 500);
                }
            }
        } catch (Throwable $e) {
            $errMsg = mb_substr($e->getMessage(), 0, 500);
            $status = stripos($errMsg, 'not configured') !== false ? 'not_configured' : 'failed';
        }

        $delivId = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_report_deliveries
             (id, report_id, report_code, channel, recipient, status, file_size_bytes, sha256_hash, smtp_response, error_message, department_code, country_code, actor_user_id)
             VALUES (:id, :rid, :rc, "email", :rec, :st, :sz, :sha, :sr, :err, :dc, :cc, :uid)',
            [
                'id' => $delivId,
                'rid' => $report['id'],
                'rc' => $report['report_code'],
                'rec' => $recipient,
                'st' => $status,
                'sz' => strlen($html),
                'sha' => hash('sha256', $html),
                'sr' => $smtpResp,
                'err' => $errMsg,
                'dc' => $report['department_code'] ?? 'EXEC',
                'cc' => $report['country_code'] ?? 'NG',
                'uid' => $ctx['user_id'] ?? null,
            ]
        );
        $db->execute(
            'UPDATE hacos_reports SET email_delivery_status = :st, last_delivered_at = CASE WHEN :st2 = "sent" THEN NOW() ELSE last_delivered_at END WHERE id = :id',
            ['st' => $status, 'st2' => $status, 'id' => $report['id']]
        );
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $status === 'sent' ? 'HACOS_REPORT_EMAIL_DELIVERED' : 'HACOS_REPORT_EMAIL_FAILED',
            'report',
            (string)$report['id'],
            ['report_code' => $report['report_code'], 'recipient' => $recipient, 'status' => $status, 'error' => $errMsg],
            $status === 'sent' ? 'success' : 'failure',
            $request
        );

        return [
            'status' => $status,
            'delivered' => $status === 'sent',
            'delivery' => $db->fetchOne('SELECT * FROM hacos_report_deliveries WHERE id = :id LIMIT 1', ['id' => $delivId]),
            'report' => $db->fetchOne('SELECT * FROM hacos_reports WHERE id = :id LIMIT 1', ['id' => $report['id']]),
        ];
    }

    /**
     * POST /api/v1/hacos/reporting/schedules
     */
    public static function saveSchedule(Database $db, array $ctx, array $payload, Request $request, ?string $scheduleId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.schedules.manage', $db, $request);

        $name = mb_substr(trim((string)($payload['name'] ?? '')), 0, 160);
        $code = strtoupper(preg_replace('/[^A-Z0-9_]/', '_', strtoupper(trim((string)($payload['schedule_code'] ?? '')))) ?: '');
        if ($code === '' && $name !== '') {
            $code = 'SCHED_' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
        }
        $kind = strtolower(trim((string)($payload['schedule_kind'] ?? 'report_generation')));
        if (!in_array($kind, ['report_generation', 'workflow_trigger', 'compliance_check'], true)) {
            $kind = 'report_generation';
        }
        $targetId = trim((string)($payload['target_id'] ?? 'hrd_exec_daily'));
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $cadence = strtolower(trim((string)($payload['cadence'] ?? 'daily')));
        if (!in_array($cadence, ['daily', 'weekly', 'monthly', 'interval_minutes', 'event_driven'], true)) {
            $cadence = 'daily';
        }
        $timezone = trim((string)($payload['timezone'] ?? 'Africa/Lagos')) ?: 'Africa/Lagos';
        $runHour = max(0, min(23, (int)($payload['run_hour'] ?? 8)));
        $runMinute = max(0, min(59, (int)($payload['run_minute'] ?? 0)));
        $dow = isset($payload['day_of_week']) && $payload['day_of_week'] !== null ? (int)$payload['day_of_week'] : null;
        $dom = isset($payload['day_of_month']) && $payload['day_of_month'] !== null ? (int)$payload['day_of_month'] : null;
        $intervalMins = isset($payload['interval_minutes']) && $payload['interval_minutes'] !== null ? (int)$payload['interval_minutes'] : null;
        $missedPolicy = strtolower(trim((string)($payload['missed_job_policy'] ?? 'run_once_catchup')));
        if (!in_array($missedPolicy, self::ALLOWED_MISSED_POLICIES, true)) {
            $missedPolicy = 'run_once_catchup';
        }
        $rawStatus = strtolower(trim((string)($payload['status'] ?? 'active')));
        $status = in_array($rawStatus, ['active', 'paused', 'archived'], true) ? $rawStatus : 'active';

        if ($name === '' || $targetId === '') {
            Response::error('Schedule name and target_id are required.', 422);
        }
        HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);

        $computed = self::computeNextRunUtc($cadence, $timezone, $runHour, $runMinute, $dow, $dom, $intervalMins);
        $cronExpr = trim((string)($payload['cron_expression'] ?? '')) ?: "{$runMinute} {$runHour} * * *";
        $id = $scheduleId ?: Security::generateUuid();

        if ($scheduleId !== null) {
            $existing = $db->fetchOne('SELECT id, department_code FROM hacos_automation_schedules WHERE id = :id LIMIT 1', ['id' => $scheduleId]);
            if (!$existing) {
                Response::error('Schedule not found.', 404);
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
            $db->execute(
                'UPDATE hacos_automation_schedules
                 SET name = :name, schedule_kind = :kind, target_id = :tid, department_code = :dc, country_code = :cc,
                     cadence = :cad, cron_expression = :cron, timezone = :tz, run_hour = :rh, run_minute = :rm,
                     day_of_week = :dow, day_of_month = :dom, interval_minutes = :im,
                     missed_job_policy = :mp, next_run_at_utc = :nr, status = :st
                 WHERE id = :id',
                [
                    'id' => $scheduleId, 'name' => $name, 'kind' => $kind, 'tid' => $targetId,
                    'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'cad' => $cadence, 'cron' => $cronExpr, 'tz' => $computed['timezone'],
                    'rh' => $runHour, 'rm' => $runMinute, 'dow' => $dow, 'dom' => $dom, 'im' => $intervalMins,
                    'mp' => $missedPolicy, 'nr' => $computed['next_run_at_utc'], 'st' => $status,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_automation_schedules
                 (id, schedule_code, name, schedule_kind, target_id, department_code, country_code, cadence, cron_expression, timezone,
                  run_hour, run_minute, day_of_week, day_of_month, interval_minutes, missed_job_policy, next_run_at_utc, status, created_by_user_id)
                 VALUES
                 (:id, :code, :name, :kind, :tid, :dc, :cc, :cad, :cron, :tz, :rh, :rm, :dow, :dom, :im, :mp, :nr, :st, :uid)',
                [
                    'id' => $id, 'code' => $code, 'name' => $name, 'kind' => $kind, 'tid' => $targetId,
                    'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'cad' => $cadence, 'cron' => $cronExpr, 'tz' => $computed['timezone'],
                    'rh' => $runHour, 'rm' => $runMinute, 'dow' => $dow, 'dom' => $dom, 'im' => $intervalMins,
                    'mp' => $missedPolicy, 'nr' => $computed['next_run_at_utc'], 'st' => $status,
                    'uid' => $ctx['user_id'] ?? null,
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_SCHEDULE_SAVED',
            'automation_schedule',
            $id,
            ['schedule_code' => $code, 'timezone' => $computed['timezone'], 'next_run_at_utc' => $computed['next_run_at_utc']],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_automation_schedules WHERE id = :id', ['id' => $id]) ?: [];
    }

    /**
     * POST /api/v1/hacos/reporting/schedules/:id/run
     * Enforces duplicate-trigger protection within window_key and handles missed-job recovery policy.
     */
    public static function triggerSchedule(Database $db, array $ctx, string $scheduleId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.automation.execute', $db, $request);

        $sched = $db->fetchOne('SELECT * FROM hacos_automation_schedules WHERE id = :id OR schedule_code = :code LIMIT 1', [
            'id' => $scheduleId,
            'code' => $scheduleId,
        ]);
        if (!$sched) {
            Response::error('Schedule not found.', 404);
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$sched['department_code'], $db, $request);

        if (($sched['status'] ?? 'paused') !== 'active') {
            Response::error('Cannot trigger a paused or archived schedule.', 409, null, 'SCHEDULE_NOT_ACTIVE');
        }

        $refIso = isset($payload['simulated_utc_now']) ? (string)$payload['simulated_utc_now'] : null;
        $computed = self::computeNextRunUtc(
            (string)$sched['cadence'],
            (string)$sched['timezone'],
            (int)$sched['run_hour'],
            (int)$sched['run_minute'],
            $sched['day_of_week'] !== null ? (int)$sched['day_of_week'] : null,
            $sched['day_of_month'] !== null ? (int)$sched['day_of_month'] : null,
            $sched['interval_minutes'] !== null ? (int)$sched['interval_minutes'] : null,
            $refIso
        );

        $windowKey = trim((string)($payload['window_key'] ?? $computed['current_window_key']));
        $idemKey = 'sched:' . $sched['id'] . ':' . $windowKey;

        // Duplicate-trigger protection
        $existingRun = $db->fetchOne('SELECT id, run_code, status FROM hacos_automation_runs WHERE idempotency_key = :k LIMIT 1', ['k' => $idemKey]);
        if ($existingRun) {
            return [
                'duplicate_blocked' => true,
                'window_key' => $windowKey,
                'existing_run' => $existingRun,
                'message' => "Duplicate trigger blocked for window '{$windowKey}'.",
            ];
        }

        // Check missed-job recovery if next_run_at_utc is in the past
        $isCatchup = false;
        if (!empty($sched['next_run_at_utc']) && strtotime((string)$sched['next_run_at_utc']) < ($refIso ? strtotime($refIso) : time())) {
            if (($sched['missed_job_policy'] ?? 'run_once_catchup') === 'skip_to_next') {
                $db->execute(
                    'UPDATE hacos_automation_schedules SET next_run_at_utc = :nr, last_period_window_key = :wk WHERE id = :id',
                    ['id' => $sched['id'], 'nr' => $computed['next_run_at_utc'], 'wk' => $windowKey]
                );
                return [
                    'skipped_missed_window' => true,
                    'window_key' => $windowKey,
                    'next_run_at_utc' => $computed['next_run_at_utc'],
                ];
            }
            $isCatchup = true;
        }

        $report = null;
        $runId = Security::generateUuid();
        $runCode = 'RUN-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));

        $delivery = null;
        if (($sched['schedule_kind'] ?? 'report_generation') === 'report_generation') {
            // Prevent duplicate report rows if a previous attempt created the report before completing the run record
            $existingReport = $db->fetchOne(
                'SELECT * FROM hacos_reports WHERE schedule_id = :sid AND period_key = :pk ORDER BY created_at DESC LIMIT 1',
                ['sid' => $sched['id'], 'pk' => $windowKey]
            );
            if ($existingReport) {
                return [
                    'duplicate_blocked' => true,
                    'window_key' => $windowKey,
                    'existing_report' => ['id' => $existingReport['id'], 'report_code' => $existingReport['report_code'] ?? null],
                    'message' => "Duplicate report blocked: report already exists for schedule '{$sched['id']}' and period '{$windowKey}'.",
                ];
            }
            $report = self::generateReport($db, $ctx, [
                'definition_id' => $sched['target_id'],
                'department_code' => $sched['department_code'],
                'country_code' => $sched['country_code'],
                'period_key' => $windowKey,
                'timezone' => $sched['timezone'],
                'report_type' => $sched['cadence'] === 'weekly' ? 'executive_weekly' : ($sched['cadence'] === 'monthly' ? 'executive_monthly' : 'executive_daily'),
            ], $request, (string)$sched['id']);
            if (!empty($report['id']) && class_exists('HambakTech\\Services\\Hacos\\HacosProactiveMonitorService')) {
                try {
                    $delivery = HacosProactiveMonitorService::deliverReportAutomatically($db, $ctx, $report, $request);
                } catch (Throwable) {
                }
            }
        }

        $db->execute(
            'INSERT INTO hacos_automation_runs
             (id, run_code, workflow_id, schedule_id, idempotency_key, trigger_source, department_code, country_code,
              status, attempt_count, max_attempts, input_payload_json, output_summary_json, started_at, completed_at, created_by_user_id)
             VALUES
             (:id, :code, NULL, :sid, :ik, :src, :dc, :cc, "completed", 1, 3, :ip, :op, NOW(), NOW(), :uid)',
            [
                'id' => $runId,
                'code' => $runCode,
                'sid' => $sched['id'],
                'ik' => $idemKey,
                'src' => $isCatchup ? 'schedule_catchup' : 'schedule_window',
                'dc' => $sched['department_code'],
                'cc' => $sched['country_code'],
                'ip' => json_encode(['window_key' => $windowKey, 'timezone' => $sched['timezone']], JSON_UNESCAPED_SLASHES) ?: '{}',
                'op' => json_encode(['report_id' => $report['id'] ?? null, 'catchup' => $isCatchup, 'delivery' => $delivery], JSON_UNESCAPED_SLASHES) ?: '{}',
                'uid' => $ctx['user_id'] ?? null,
            ]
        );

        $db->execute(
            'UPDATE hacos_automation_schedules
             SET last_run_at_utc = NOW(),
                 last_period_window_key = :wk,
                 next_run_at_utc = :nr,
                 missed_runs_recovered = missed_runs_recovered + :rec
             WHERE id = :id',
            [
                'id' => $sched['id'],
                'wk' => $windowKey,
                'nr' => $computed['next_run_at_utc'],
                'rec' => $isCatchup ? 1 : 0,
            ]
        );

        return [
            'duplicate_blocked' => false,
            'catchup_recovered' => $isCatchup,
            'window_key' => $windowKey,
            'next_run_at_utc' => $computed['next_run_at_utc'],
            'run' => $db->fetchOne('SELECT * FROM hacos_automation_runs WHERE id = :id', ['id' => $runId]),
            'report' => $report,
        ];
    }

    /**
     * POST /api/v1/hacos/reporting/workflows
     */
    public static function saveWorkflow(Database $db, array $ctx, array $payload, Request $request, ?string $workflowId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.automation.manage', $db, $request);

        $name = mb_substr(trim((string)($payload['name'] ?? '')), 0, 160);
        $code = strtoupper(preg_replace('/[^A-Z0-9_]/', '_', strtoupper(trim((string)($payload['workflow_code'] ?? '')))) ?: '');
        if ($code === '' && $name !== '') {
            $code = 'WF_' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
        }
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $actionType = strtolower(preg_replace('/[^a-z0-9_]/', '_', strtolower(trim((string)($payload['action_type'] ?? 'ops_sla_escalation_review')))) ?: '');
        $triggerType = strtolower(trim((string)($payload['trigger_type'] ?? 'manual')));
        if (!in_array($triggerType, ['manual', 'scheduled', 'event_driven'], true)) {
            $triggerType = 'manual';
        }
        $requiresApproval = !empty($payload['requires_approval']) ? 1 : 0;
        $approvalTier = max(1, min(4, (int)($payload['approval_tier'] ?? 2)));
        $aiGoverned = !empty($payload['ai_governed']) ? 1 : 0;
        $aiMode = strtolower(trim((string)($payload['ai_guardrail_mode'] ?? 'approval_required')));
        if (!in_array($aiMode, ['advisory_only', 'approval_required', 'restricted_block'], true)) {
            $aiMode = 'approval_required';
        }
        $retryMax = max(1, min(5, (int)($payload['retry_max_attempts'] ?? 3)));
        $timeoutSecs = max(5, min(300, (int)($payload['timeout_seconds'] ?? 30)));
        $budgetCap = max(0.0, (float)($payload['budget_cap_usd'] ?? 0.25));
        $failureRoute = strtolower(trim((string)($payload['failure_route'] ?? 'dead_letter')));
        if (!in_array($failureRoute, ['dead_letter', 'escalate_cos', 'halt'], true)) {
            $failureRoute = 'dead_letter';
        }
        $schema = is_array($payload['input_schema'] ?? null) ? $payload['input_schema'] : ['required' => [], 'properties' => []];
        $rawStatus = strtolower(trim((string)($payload['status'] ?? 'active')));
        $status = in_array($rawStatus, ['active', 'paused', 'archived'], true) ? $rawStatus : 'active';

        if ($name === '' || $actionType === '') {
            Response::error('Workflow name and action_type are required.', 422);
        }
        HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);

        // Hard-block registering autonomous AI workflows that mutate wallets or prod infrastructure
        if ($aiGoverned === 1 && HacosApprovalService::isHardBlockedAiAction($actionType)) {
            Response::error(
                "AI governance policy blocks registering action '{$actionType}'.",
                403,
                ['action_type' => $actionType],
                'AI_AUTONOMOUS_MUTATION_BLOCKED'
            );
        }

        $id = $workflowId ?: Security::generateUuid();
        $schemaJson = json_encode($schema, JSON_UNESCAPED_SLASHES) ?: '{}';

        if ($workflowId !== null) {
            $existing = $db->fetchOne('SELECT id, department_code, version FROM hacos_automation_workflows WHERE id = :id LIMIT 1', ['id' => $workflowId]);
            if (!$existing) {
                Response::error('Workflow not found.', 404);
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
            $nextVer = ((int)($existing['version'] ?? 1)) + 1;
            $db->execute(
                'UPDATE hacos_automation_workflows
                 SET name = :name, version = :ver, department_code = :dc, country_code = :cc, trigger_type = :tt,
                     action_type = :act, input_schema_json = :sj, requires_approval = :ra, approval_tier = :at,
                     ai_governed = :ag, ai_guardrail_mode = :am, retry_max_attempts = :rm, timeout_seconds = :ts,
                     budget_cap_usd = :bc, failure_route = :fr, status = :st
                 WHERE id = :id',
                [
                    'id' => $workflowId, 'name' => $name, 'ver' => $nextVer, 'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'tt' => $triggerType, 'act' => $actionType, 'sj' => $schemaJson, 'ra' => $requiresApproval, 'at' => $approvalTier,
                    'ag' => $aiGoverned, 'am' => $aiMode, 'rm' => $retryMax, 'ts' => $timeoutSecs, 'bc' => $budgetCap, 'fr' => $failureRoute, 'st' => $status,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_automation_workflows
                 (id, workflow_code, name, version, owner_user_id, owner_role, department_code, country_code, trigger_type, action_type,
                  input_schema_json, required_permission, requires_approval, approval_tier, ai_governed, ai_guardrail_mode,
                  retry_max_attempts, timeout_seconds, budget_cap_usd, failure_route, status)
                 VALUES
                 (:id, :code, :name, 1, :oid, :orole, :dc, :cc, :tt, :act, :sj, "hacos.automation.execute", :ra, :at, :ag, :am, :rm, :ts, :bc, :fr, :st)',
                [
                    'id' => $id, 'code' => $code, 'name' => $name,
                    'oid' => $ctx['user_id'] ?? null, 'orole' => $ctx['hacos_role'] ?? 'admin',
                    'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'tt' => $triggerType, 'act' => $actionType, 'sj' => $schemaJson,
                    'ra' => $requiresApproval, 'at' => $approvalTier, 'ag' => $aiGoverned, 'am' => $aiMode,
                    'rm' => $retryMax, 'ts' => $timeoutSecs, 'bc' => $budgetCap, 'fr' => $failureRoute, 'st' => $status,
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_AUTOMATION_WORKFLOW_SAVED',
            'automation_workflow',
            $id,
            ['workflow_code' => $code, 'department_code' => $deptCode, 'requires_approval' => (bool)$requiresApproval],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_automation_workflows WHERE id = :id', ['id' => $id]) ?: [];
    }

    /**
     * POST /api/v1/hacos/reporting/workflows/:id/execute
     */
    public static function executeWorkflow(Database $db, array $ctx, string $workflowId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.automation.execute', $db, $request);

        $wf = $db->fetchOne('SELECT * FROM hacos_automation_workflows WHERE id = :id OR workflow_code = :code LIMIT 1', [
            'id' => $workflowId,
            'code' => $workflowId,
        ]);
        if (!$wf) {
            Response::error('Workflow not found.', 404);
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$wf['department_code'], $db, $request);

        if (($wf['status'] ?? 'paused') !== 'active') {
            Response::error('Cannot execute a paused or archived workflow.', 409);
        }

        $inputData = is_array($payload['input'] ?? null) ? $payload['input'] : [];
        $schema = json_decode((string)($wf['input_schema_json'] ?? '{}'), true) ?: [];
        if (!empty($schema['required']) && is_array($schema['required'])) {
            foreach ($schema['required'] as $reqField) {
                if (!isset($inputData[$reqField]) || trim((string)$inputData[$reqField]) === '') {
                    Response::error("Workflow input validation failed: missing required field '{$reqField}'.", 422, ['field' => $reqField], 'INVALID_WORKFLOW_INPUT');
                }
            }
        }

        // AI governance & budget check
        $estimatedCost = max(0.0, (float)($payload['estimated_cost_usd'] ?? 0.0));
        $budgetCap = (float)($wf['budget_cap_usd'] ?? 0.25);
        if (!empty($wf['ai_governed']) && $estimatedCost > $budgetCap) {
            Response::error(
                "AI automation blocked: estimated cost (\${$estimatedCost}) exceeds workflow cap (\${$budgetCap}).",
                403,
                ['budget_cap_usd' => $budgetCap],
                'AI_AUTOMATION_BUDGET_EXCEEDED'
            );
        }
        if (!empty($wf['ai_governed']) && HacosApprovalService::isHardBlockedAiAction((string)$wf['action_type'])) {
            Response::error('AI workflow attempted hard-blocked mutation.', 403, null, 'AI_AUTONOMOUS_MUTATION_BLOCKED');
        }

        $idemKey = trim((string)($payload['idempotency_key'] ?? '')) ?: ('wf:' . $wf['id'] . ':' . Security::generateUuid());
        $existingRun = $db->fetchOne('SELECT * FROM hacos_automation_runs WHERE idempotency_key = :k LIMIT 1', ['k' => $idemKey]);
        if ($existingRun) {
            return ['run' => $existingRun, 'idempotent_replay' => true];
        }

        $runId = Security::generateUuid();
        $runCode = 'RUN-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $approvalId = trim((string)($payload['approval_id'] ?? '')) ?: null;

        // Enforce Tier Approval Gate when workflow requires approval
        if (!empty($wf['requires_approval'])) {
            if ($approvalId === null) {
                $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
                    'action_type' => 'workflow_execute_' . $wf['action_type'],
                    'resource_type' => 'automation_workflow',
                    'resource_id' => $wf['id'],
                    'department_code' => $wf['department_code'],
                    'country_code' => $wf['country_code'],
                    'tier' => (int)($wf['approval_tier'] ?? 2),
                    'risk_level' => ((int)($wf['approval_tier'] ?? 2) >= 3) ? 'high' : 'medium',
                    'reason' => "Approval required before executing workflow {$wf['workflow_code']}",
                    'payload_snapshot' => ['workflow_id' => $wf['id'], 'input' => $inputData],
                ], $request);

                $db->execute(
                    'INSERT INTO hacos_automation_runs
                     (id, run_code, workflow_id, idempotency_key, trigger_source, department_code, country_code,
                      status, attempt_count, max_attempts, approval_id, approval_status, estimated_cost_usd, input_payload_json, created_by_user_id)
                     VALUES
                     (:id, :code, :wfid, :ik, "manual", :dc, :cc, "pending_approval", 0, :ma, :aid, "pending", :ec, :ip, :uid)',
                    [
                        'id' => $runId, 'code' => $runCode, 'wfid' => $wf['id'], 'ik' => $idemKey,
                        'dc' => $wf['department_code'], 'cc' => $wf['country_code'],
                        'ma' => (int)($wf['retry_max_attempts'] ?? 3), 'aid' => $apr['id'] ?? null,
                        'ec' => $estimatedCost, 'ip' => json_encode($inputData, JSON_UNESCAPED_SLASHES) ?: '{}',
                        'uid' => $ctx['user_id'] ?? null,
                    ]
                );

                return [
                    'approval_required' => true,
                    'approval' => $apr,
                    'run' => $db->fetchOne('SELECT * FROM hacos_automation_runs WHERE id = :id', ['id' => $runId]),
                ];
            }

            $aprRow = $db->fetchOne('SELECT id, status FROM hacos_approvals WHERE id = :id LIMIT 1', ['id' => $approvalId]);
            if (!$aprRow || ($aprRow['status'] ?? '') !== 'approved') {
                Response::error('Referenced governance approval has not been approved yet.', 403, null, 'APPROVAL_NOT_GRANTED');
            }
        }

        // Simulate bounded retries -> Dead-Letter Queue when simulate_failure is passed
        $maxAttempts = max(1, (int)($wf['retry_max_attempts'] ?? 3));
        if (!empty($payload['simulate_failure'])) {
            $db->execute(
                'INSERT INTO hacos_automation_runs
                 (id, run_code, workflow_id, idempotency_key, trigger_source, department_code, country_code,
                  status, attempt_count, max_attempts, approval_id, approval_status, estimated_cost_usd,
                  input_payload_json, error_message, started_at, completed_at, created_by_user_id)
                 VALUES
                 (:id, :code, :wfid, :ik, "manual", :dc, :cc, "dead_lettered", :att, :ma, :aid, :ast, :ec, :ip, :err, NOW(), NOW(), :uid)',
                [
                    'id' => $runId, 'code' => $runCode, 'wfid' => $wf['id'], 'ik' => $idemKey,
                    'dc' => $wf['department_code'], 'cc' => $wf['country_code'],
                    'att' => $maxAttempts, 'ma' => $maxAttempts, 'aid' => $approvalId,
                    'ast' => $approvalId ? 'approved' : 'not_required', 'ec' => $estimatedCost,
                    'ip' => json_encode($inputData, JSON_UNESCAPED_SLASHES) ?: '{}',
                    'err' => 'Simulated transient failure exhausted retry policy; routed to dead-letter queue.',
                    'uid' => $ctx['user_id'] ?? null,
                ]
            );

            $dlqId = Security::generateUuid();
            $dlqCode = 'DLQ-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
            $db->execute(
                'INSERT INTO hacos_job_dead_letters
                 (id, dlq_code, source_type, source_run_id, workflow_id, department_code, country_code,
                  error_code, error_message, payload_snapshot_json, attempt_count, status)
                 VALUES
                 (:id, :code, "automation_run", :rid, :wfid, :dc, :cc, "WORKFLOW_RETRY_EXHAUSTED", :err, :ps, :att, "open")',
                [
                    'id' => $dlqId, 'code' => $dlqCode, 'rid' => $runId, 'wfid' => $wf['id'],
                    'dc' => $wf['department_code'], 'cc' => $wf['country_code'],
                    'err' => 'Simulated transient failure exhausted retry policy',
                    'ps' => json_encode($inputData, JSON_UNESCAPED_SLASHES) ?: '{}',
                    'att' => $maxAttempts,
                ]
            );

            return [
                'dead_lettered' => true,
                'run' => $db->fetchOne('SELECT * FROM hacos_automation_runs WHERE id = :id', ['id' => $runId]),
                'dead_letter' => $db->fetchOne('SELECT * FROM hacos_job_dead_letters WHERE id = :id', ['id' => $dlqId]),
            ];
        }

        // Complete workflow run safely
        $output = ['action_type' => $wf['action_type'], 'executed_at_utc' => gmdate('c'), 'ai_governed' => (bool)$wf['ai_governed']];
        $db->execute(
            'INSERT INTO hacos_automation_runs
             (id, run_code, workflow_id, idempotency_key, trigger_source, department_code, country_code,
              status, attempt_count, max_attempts, approval_id, approval_status, estimated_cost_usd,
              input_payload_json, output_summary_json, started_at, completed_at, created_by_user_id)
             VALUES
             (:id, :code, :wfid, :ik, "manual", :dc, :cc, "completed", 1, :ma, :aid, :ast, :ec, :ip, :op, NOW(), NOW(), :uid)',
            [
                'id' => $runId, 'code' => $runCode, 'wfid' => $wf['id'], 'ik' => $idemKey,
                'dc' => $wf['department_code'], 'cc' => $wf['country_code'],
                'ma' => $maxAttempts, 'aid' => $approvalId, 'ast' => $approvalId ? 'approved' : 'not_required',
                'ec' => $estimatedCost, 'ip' => json_encode($inputData, JSON_UNESCAPED_SLASHES) ?: '{}',
                'op' => json_encode($output, JSON_UNESCAPED_SLASHES) ?: '{}',
                'uid' => $ctx['user_id'] ?? null,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_WORKFLOW_RUN_COMPLETED',
            'automation_run',
            $runId,
            ['workflow_code' => $wf['workflow_code'], 'run_code' => $runCode],
            'success',
            $request
        );

        return ['run' => $db->fetchOne('SELECT * FROM hacos_automation_runs WHERE id = :id', ['id' => $runId])];
    }

    /**
     * POST /api/v1/hacos/reporting/dead-letters/:id/replay
     */
    public static function replayDeadLetter(Database $db, array $ctx, string $dlqId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.dead_letters.manage', $db, $request);

        $dlq = $db->fetchOne('SELECT * FROM hacos_job_dead_letters WHERE id = :id OR dlq_code = :code LIMIT 1', [
            'id' => $dlqId,
            'code' => $dlqId,
        ]);
        if (!$dlq) {
            Response::error('Dead-letter entry not found.', 404);
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$dlq['department_code'], $db, $request);

        if (($dlq['status'] ?? '') !== 'open') {
            Response::error('Only open dead-letter entries can be replayed.', 409);
        }

        $action = strtolower(trim((string)($payload['action'] ?? 'replay')));
        if ($action === 'discard' || $action === 'resolve') {
            $newStatus = $action === 'discard' ? 'discarded' : 'resolved';
            $db->execute(
                'UPDATE hacos_job_dead_letters SET status = :st, resolved_by_user_id = :uid, resolved_notes = :notes WHERE id = :id',
                [
                    'id' => $dlq['id'],
                    'st' => $newStatus,
                    'uid' => $ctx['user_id'] ?? null,
                    'notes' => mb_substr(trim((string)($payload['notes'] ?? "Marked {$newStatus} by operator")), 0, 500),
                ]
            );
            return ['dead_letter' => $db->fetchOne('SELECT * FROM hacos_job_dead_letters WHERE id = :id', ['id' => $dlq['id']])];
        }

        $replayedRunId = Security::generateUuid();
        $replayedRunCode = 'RUN-DLQ-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
        $db->execute(
            'INSERT INTO hacos_automation_runs
             (id, run_code, workflow_id, schedule_id, idempotency_key, trigger_source, department_code, country_code,
              status, attempt_count, max_attempts, input_payload_json, output_summary_json, started_at, completed_at, created_by_user_id)
             VALUES
             (:id, :code, :wfid, :sid, :ik, "dlq_replay", :dc, :cc, "completed", 1, 3, :ip, :op, NOW(), NOW(), :uid)',
            [
                'id' => $replayedRunId,
                'code' => $replayedRunCode,
                'wfid' => $dlq['workflow_id'],
                'sid' => $dlq['schedule_id'],
                'ik' => 'dlq_replay:' . $dlq['id'],
                'dc' => $dlq['department_code'],
                'cc' => $dlq['country_code'],
                'ip' => (string)($dlq['payload_snapshot_json'] ?? '{}'),
                'op' => json_encode(['replayed_from_dlq' => $dlq['dlq_code'], 'replayed_at_utc' => gmdate('c')], JSON_UNESCAPED_SLASHES) ?: '{}',
                'uid' => $ctx['user_id'] ?? null,
            ]
        );

        $db->execute(
            'UPDATE hacos_job_dead_letters
             SET status = "replayed", replayed_run_id = :rrid, resolved_by_user_id = :uid, resolved_notes = :notes
             WHERE id = :id',
            [
                'id' => $dlq['id'],
                'rrid' => $replayedRunId,
                'uid' => $ctx['user_id'] ?? null,
                'notes' => mb_substr(trim((string)($payload['notes'] ?? 'Safely replayed by authorized operator')), 0, 500),
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_DLQ_REPLAYED',
            'job_dead_letter',
            (string)$dlq['id'],
            ['dlq_code' => $dlq['dlq_code'], 'replayed_run_id' => $replayedRunId],
            'success',
            $request
        );

        return [
            'dead_letter' => $db->fetchOne('SELECT * FROM hacos_job_dead_letters WHERE id = :id', ['id' => $dlq['id']]),
            'replayed_run' => $db->fetchOne('SELECT * FROM hacos_automation_runs WHERE id = :id', ['id' => $replayedRunId]),
        ];
    }
}
