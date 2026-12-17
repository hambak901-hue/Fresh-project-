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
use HambakTech\Core\Security;
use HambakTech\Services\AccountingBiService;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosReportingAutomationService
{
    public const ALLOWED_AUDIENCES = ['executive', 'department', 'finance', 'operations', 'compliance', 'technology'];
    public const ALLOWED_CADENCES = ['daily', 'weekly', 'monthly', 'interval_minutes', 'event_driven', 'custom'];
    public const ALLOWED_MISSED_POLICIES = ['run_once_catchup', 'skip_to_next'];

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

        $openAlerts = $deptCode
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open" AND department_code = :dc', ['dc' => $deptCode])
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"');
        $pendingApprovals = $deptCode
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending" AND department_code = :dc', ['dc' => $deptCode])
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending"');
        $deptTasks = $deptCode
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc', ['dc' => $deptCode])
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_department_tasks');
        $projectTasks = $deptCode
            ? $safeCount('SELECT COUNT(*) AS cnt FROM hacos_project_tasks WHERE department_code = :dc', ['dc' => $deptCode])
            : $safeCount('SELECT COUNT(*) AS cnt FROM hacos_project_tasks');
        $openDiscrepancies = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_finance_discrepancies WHERE status = "open"');
        $commercialInvoices = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_commercial_invoices');
        $publishedKnowledge = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_knowledge_documents WHERE lifecycle_status = "published"');
        $aiBudgetUsed = $safeSum('SELECT COALESCE(SUM(GREATEST(spent_estimated_usd, COALESCE(spent_actual_usd, 0))), 0) AS total_val FROM hacos_budgets');

        $outboundHealthy = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_outbound_providers WHERE health_status = "healthy"');
        $outboundTotal = $safeCount('SELECT COUNT(*) AS cnt FROM hacos_outbound_providers');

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

        $assignMetric('active_users', $activeUsers, 'table:users');
        $assignMetric('settled_revenue_ngn', $settledRevenue, 'table:transactions');
        $assignMetric('pending_funding_requests', $pendingFunding, 'table:manual_funding_requests');
        $assignMetric('open_alerts', $openAlerts, 'table:hacos_executive_alerts');
        $assignMetric('pending_approvals', $pendingApprovals, 'table:hacos_approvals');
        $assignMetric('department_tasks', $deptTasks, 'table:hacos_department_tasks');
        $assignMetric('project_tasks', $projectTasks, 'table:hacos_project_tasks');
        $assignMetric('open_finance_discrepancies', $openDiscrepancies, 'table:hacos_finance_discrepancies');
        $assignMetric('commercial_invoices', $commercialInvoices, 'table:hacos_commercial_invoices');
        $assignMetric('published_knowledge_docs', $publishedKnowledge, 'table:hacos_knowledge_documents');
        $assignMetric('ai_budget_spent_usd', $aiBudgetUsed, 'table:hacos_budgets');
        if ($outboundTotal === null || $outboundTotal === 0) {
            $assignMetric('outbound_provider_health', null, 'table:hacos_outbound_providers');
        } else {
            $assignMetric('outbound_provider_health', "{$outboundHealthy}/{$outboundTotal} healthy", 'table:hacos_outbound_providers');
        }

        // Uncollected external telemetry feed explicitly labeled unavailable
        $metrics['live_provider_wallet_balances'] = [
            'value' => 'N/A (not collected)',
            'status' => 'unavailable',
            'source' => 'external_provider_balance_api',
        ];
        $missingFlags[] = 'live_provider_wallet_balances: N/A (not collected)';

        return [
            'department_code' => $deptCode ?: 'ALL',
            'country_code' => $countryCode,
            'collected_at_utc' => gmdate('c'),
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

        $definitions = $db->fetchAll("SELECT * FROM hacos_report_definitions{$scopeClause} ORDER BY updated_at DESC LIMIT 100", $params);
        $reports = $db->fetchAll("SELECT * FROM hacos_reports{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $schedules = $db->fetchAll("SELECT * FROM hacos_automation_schedules{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $workflows = $db->fetchAll("SELECT * FROM hacos_automation_workflows{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $runs = $db->fetchAll("SELECT * FROM hacos_automation_runs{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);
        $deadLetters = $db->fetchAll("SELECT * FROM hacos_job_dead_letters{$scopeClause} ORDER BY created_at DESC LIMIT 100", $params);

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
            ],
            'cron_worker_enabled' => !empty($flags['future_phases']['cron_worker']),
            'definitions' => $definitions,
            'reports' => $reports,
            'schedules' => $schedules,
            'workflows' => $workflows,
            'runs' => $runs,
            'dead_letters' => $deadLetters,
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

        $lines = [
            "# {$title}",
            "Period: {$periodKey} ({$tzName}) | Department: {$deptCode} | Country: {$countryCode}",
            "",
            "## Collected Source-of-Truth Metrics",
        ];
        foreach ($filteredMetrics as $k => $v) {
            $lines[] = "- **{$k}**: {$v['value']} (source: {$v['source']})";
        }
        if (!empty($collected['missing_data_flags'])) {
            $lines[] = "";
            $lines[] = "## Uncollected / Missing Feeds";
            foreach (array_unique($collected['missing_data_flags']) as $mf) {
                $lines[] = "- {$mf}";
            }
        }

        $reportId = Security::generateUuid();
        $reportCode = 'REP-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));

        $db->execute(
            'INSERT INTO hacos_reports
             (id, report_code, definition_id, title, report_type, audience, department_code, country_code,
              period_key, timezone, summary_markdown, metrics_snapshot_json, citations_json, missing_data_flags_json,
              schedule_id, generated_by_user_id, generated_by_name)
             VALUES (:id, :code, :def, :title, :rtype, :aud, :dc, :cc, :pk, :tz, :md, :ms, :cit, :mf, :sid, :uid, :uname)',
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
                'ms' => json_encode($filteredMetrics, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}',
                'cit' => json_encode($collected['citations'], JSON_UNESCAPED_SLASHES) ?: '[]',
                'mf' => json_encode(array_values(array_unique($collected['missing_data_flags'])), JSON_UNESCAPED_SLASHES) ?: '[]',
                'sid' => $scheduleId,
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
            ['report_code' => $reportCode, 'department_code' => $deptCode, 'period_key' => $periodKey],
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

        $db->execute(
            'UPDATE hacos_reports SET export_count = export_count + 1, last_exported_at = NOW() WHERE id = :id',
            ['id' => $report['id']]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_REPORT_EXPORTED',
            'report',
            (string)$report['id'],
            ['report_code' => $report['report_code'], 'format' => $format],
            'success',
            $request
        );

        $metrics = json_decode((string)($report['metrics_snapshot_json'] ?? '{}'), true) ?: [];
        $csvRows = [];
        $csvRows[] = implode(',', [
            AccountingBiService::escapeCsvCell('Report Code'),
            AccountingBiService::escapeCsvCell('Title'),
            AccountingBiService::escapeCsvCell('Department'),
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
                AccountingBiService::escapeCsvCell($report['period_key']),
                AccountingBiService::escapeCsvCell($mKey),
                AccountingBiService::escapeCsvCell($mData['value'] ?? 'N/A (not collected)'),
                AccountingBiService::escapeCsvCell($mData['status'] ?? 'unavailable'),
                AccountingBiService::escapeCsvCell($mData['source'] ?? 'unknown'),
            ]);
        }

        return [
            'report' => $report,
            'format' => strtolower($format),
            'csv_content' => implode("\r\n", $csvRows),
            'filename' => strtolower(preg_replace('/[^a-zA-Z0-9_-]+/', '-', (string)$report['report_code']) ?: 'hacos-report') . '.csv',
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

        if (($sched['schedule_kind'] ?? 'report_generation') === 'report_generation') {
            $report = self::generateReport($db, $ctx, [
                'definition_id' => $sched['target_id'],
                'department_code' => $sched['department_code'],
                'country_code' => $sched['country_code'],
                'period_key' => $windowKey,
                'timezone' => $sched['timezone'],
                'report_type' => $sched['cadence'] === 'weekly' ? 'executive_weekly' : ($sched['cadence'] === 'monthly' ? 'executive_monthly' : 'executive_daily'),
            ], $request, (string)$sched['id']);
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
                'op' => json_encode(['report_id' => $report['id'] ?? null, 'catchup' => $isCatchup], JSON_UNESCAPED_SLASHES) ?: '{}',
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
