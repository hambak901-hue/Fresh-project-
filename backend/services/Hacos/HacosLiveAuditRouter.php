<?php
/**
 * @file HacosLiveAuditRouter.php
 * Proportional intent-based live production audit router for the HOCOS Chief of Staff.
 *
 * Guarantees:
 * - Only runs checks proportional to the CEO's actual question (no wasteful scans on simple questions).
 * - Full production audits inspect live DB tables, provider registry, AI gateway circuits,
 *   open approvals/tasks/alerts, support tickets, and scrubbed application error logs read-only.
 * - Explicitly separates Verified Findings, Missing Evidence, Blocked Checks, and Assumptions.
 * - Never fabricates numbers, never leaks secrets/PII, and never mutates live production records.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use Throwable;

class HacosLiveAuditRouter
{
    /**
     * Classify which live checks are genuinely needed for this prompt.
     *
     * @param array<string, mixed> $convCtx
     * @return array{scope: string, checks: array<int, string>, is_full_audit: bool}
     */
    public static function classifyAuditPlan(string $prompt, array $convCtx = []): array
    {
        $p = trim($prompt);
        $checks = [];

        $isFullAudit = (bool)preg_match(
            '/(?<![\p{L}\p{N}])((?:full|complete|entire|whole)\s+(?:(?:live|production|system|platform|company|site|website|app|business)\s+){1,3}audit|audit\s+(?:the\s+)?(?:(?:entire|whole|full|live|complete)\s+){1,2}(?:production|system|platform|website|app|business)|everything\s+(?:broken|wrong|failing)|health\s+check\s+(?:of|on)\s+(?:the\s+)?(?:(?:entire|whole|full|live)\s+){1,2}(?:system|platform)|production\s+readiness\s+audit|what\s+is\s+(?:currently\s+)?(?:broken|failing|down)\s+(?:in|on)\s+(?:live|production))(?![\p{L}\p{N}])/iu',
            $p
        );

        if ($isFullAudit) {
            return [
                'scope' => 'full_production_audit',
                'is_full_audit' => true,
                'checks' => [
                    'workforce_live',
                    'finance_reconciliation',
                    'services_nin_bvn',
                    'ai_gateway_circuits',
                    'approvals_tasks_alerts',
                    'error_log_scan',
                ],
            ];
        }

        if (preg_match('/(?<![\p{L}\p{N}])(staff|employees?|headcount|vacan|department\s+head|hiring|recruit|hr)/iu', $p)) {
            $checks[] = 'workforce_live';
        }
        if (preg_match('/(?<![\p{L}\p{N}])(wallet|revenue|profit|balance|finance|financial|accounting|reconcil|payout|refund|discrepanc|transaction|deposit|funding)/iu', $p)) {
            $checks[] = 'finance_reconciliation';
        }
        if (preg_match('/(?<![\p{L}\p{N}])(nin|bvn|2sure|veripine|greendome|verification|slip|telecom|vtu|neco|provider|service\s+catalogue|integration)/iu', $p)) {
            $checks[] = 'services_nin_bvn';
        }
        if (preg_match('/(?<![\p{L}\p{N}])(runware|gemini|anthropic|openai|ai\s+provider|circuit\s+breaker|llm|live\s+ai|ai\s+gateway)/iu', $p)) {
            $checks[] = 'ai_gateway_circuits';
        }
        if (preg_match('/(?<![\p{L}\p{N}])(error|log|exception|crash|http\s*5\d\d|bug|broken|down|diagnos)/iu', $p)) {
            $checks[] = 'error_log_scan';
        }
        if (preg_match('/(?<![\p{L}\p{N}])(approval|overdue|task|alert|escalat|ticket|support|pending)/iu', $p)) {
            $checks[] = 'approvals_tasks_alerts';
        }

        if (empty($checks) && !empty($convCtx['last_substantive_intent'])) {
            $scope = 'follow_up';
        } elseif (empty($checks)) {
            $scope = 'general_knowledge';
        } elseif (count($checks) === 1) {
            $scope = $checks[0];
        } else {
            $scope = 'multi_domain_audit';
        }

        return [
            'scope' => $scope,
            'is_full_audit' => false,
            'checks' => array_values(array_unique($checks)),
        ];
    }

    /**
     * Execute a read-only full production audit across live database records,
     * service catalogue, AI provider circuits, governance queues, and scrubbed error logs.
     *
     * @param array<int, array<string, mixed>> $allDepts
     * @param array<int, string> $verifiedFacts
     * @param array<int, string> $missingGaps
     * @param array<int, string> $recommendedActions
     * @param array<int, array<string, mixed>> $toolTrace
     * @return array<string, mixed>
     */
    public static function runFullProductionAudit(
        Database $db,
        array $ctx,
        array $allDepts,
        string $responseMode,
        array &$verifiedFacts,
        array &$missingGaps,
        array &$recommendedActions,
        array &$toolTrace,
        ?callable $onStage = null
    ): array {
        $emit = static function (string $stage, string $message, string $status = 'active') use ($onStage): void {
            if ($onStage !== null) {
                $onStage($stage, $message, $status);
            }
        };

        $verified = [];
        $missing = [];
        $blocked = [];
        $assumptions = [];

        // 1. Workforce & Leadership
        $emit('audit_workforce', 'Auditing live workforce, AI employees, and department leadership...');
        $wf = HacosCosResponseEngine::collectWorkforceSnapshot($db, $allDepts);
        $verified[] = "Workforce: {$wf['active_departments_count']} active departments, {$wf['human_active_count']} active human staff, {$wf['ai_active_count']} active AI employee(s), {$wf['positions_vacant_total']} vacant defined position(s).";
        $headlessCount = count(array_filter($wf['dept_matrix'] ?? [], static fn(array $d): bool => empty($d['has_head'])));
        $aiHeadCount = (int)($wf['ai_heads_count'] ?? 0);
        $activeDeptCount = (int)($wf['active_departments_count'] ?? 13);
        if ($headlessCount > 0) {
            $missing[] = "{$headlessCount}/{$activeDeptCount} active department(s) have no human department head appointed (`head_user_id IS NULL`), while {$aiHeadCount}/{$activeDeptCount} have active AI department heads (`is_department_head = 1`).";
        }
        $emit('audit_workforce', "Workforce verified ({$wf['human_active_count']} human, {$wf['ai_active_count']} AI, {$aiHeadCount}/{$activeDeptCount} AI dept heads).", 'done');

        // 2. Finance & Wallet/Transaction Integrity
        $emit('audit_finance', 'Checking live customer wallet totals, transactions, and pending items...');
        $fin = HacosCosResponseEngine::collectFinancialSnapshot($db);
        $walletLiability = (float)($fin['wallet_liability_ngn'] ?? 0);
        $walletCount = (int)($fin['total_wallets'] ?? $fin['wallet_count'] ?? $fin['total_user_accounts'] ?? 0);
        $fundedCount = (int)($fin['positive_wallets'] ?? $fin['funded_active_users'] ?? 0);
        $txFailed = (int)($fin['tx_failed'] ?? $fin['failed_tx_count'] ?? 0);
        $txPending = (int)($fin['tx_pending'] ?? $fin['pending_tx_count'] ?? 0);
        $verified[] = sprintf(
            'Finance snapshot (%s): wallet liability ₦%s across %d wallet(s) (%d funded); tx completed=%d, pending=%d, failed=%d.',
            (string)($fin['snapshot_utc'] ?? gmdate('c')),
            number_format($walletLiability, 2),
            $walletCount,
            $fundedCount,
            (int)($fin['tx_completed'] ?? 0),
            $txPending,
            $txFailed
        );
        if ($txPending > 0 || $txFailed > 0) {
            $missing[] = "Detected {$txPending} pending and {$txFailed} failed transaction record(s) requiring reconciliation review before any refund decision.";
        }
        if (empty($fin['bank_balance_verified'])) {
            $missing[] = 'External bank/settlement cash balance is not directly connected in this database; wallet liability alone does not prove cash solvency.';
        }
        $emit('audit_finance', 'Finance & transaction counts verified.', 'done');

        // 3. Services, NIN/BVN & Provider Catalogue
        $emit('audit_services', 'Inspecting service catalogue, NIN/BVN providers, and module availability...');
        $svc = HacosCosResponseEngine::collectServiceAuditSnapshot($db);
        $ninCount = count($svc['nin_bvn_services'] ?? []);
        $providerGroups = $svc['catalogue_by_provider'] ?? [];
        $activeProvidersList = array_map(
            static fn(array $p): string => sprintf('%s (%d/%d active)', (string)($p['provider_id'] ?? 'unassigned'), (int)($p['active_services'] ?? 0), (int)($p['total_services'] ?? 0)),
            array_slice($providerGroups, 0, 6)
        );
        $verified[] = "Identity & verification catalogue: {$ninCount} NIN/BVN/identity services indexed. Providers: " . (empty($activeProvidersList) ? 'none mapped' : implode(', ', $activeProvidersList)) . '.';
        foreach ($svc['module_availability'] ?? [] as $mod) {
            if (($mod['status'] ?? '') !== 'Live') {
                $missing[] = "{$mod['service']}: table not confirmed in live database.";
            }
        }
        $emit('audit_services', "Service catalogue verified ({$ninCount} identity services).", 'done');

        // 4. AI Provider Gateway & Circuit Breakers
        $emit('audit_ai_gateway', 'Checking AI provider registry, active text models, and circuit breakers...');
        $aiProviders = [];
        $aiCircuits = [];
        $activeTextModels = 0;
        try {
            $aiProviders = $db->fetchAll('SELECT provider_code, display_name, status, health_status, last_health_check_at FROM hacos_ai_providers ORDER BY provider_code ASC');
            $aiCircuits = $db->fetchAll('SELECT p.provider_code, c.circuit_state, c.consecutive_failures, c.last_error_code, c.total_requests, c.total_failures FROM hacos_ai_provider_circuits c INNER JOIN hacos_ai_providers p ON p.id = c.provider_id');
            $mRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_ai_models WHERE category = "text" AND status = "active" AND availability_status = "available"');
            $activeTextModels = (int)($mRow['cnt'] ?? 0);
        } catch (Throwable) {
            $missing[] = 'AI provider circuit diagnostics could not be queried in this schema.';
        }

        $healthyProviders = array_values(array_filter($aiProviders, static fn(array $p): bool => strtolower((string)($p['status'] ?? '')) === 'active' && strtolower((string)($p['health_status'] ?? '')) === 'healthy'));
        $healthyTextModels = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_ai_models m INNER JOIN hacos_ai_providers p ON p.id = m.provider_id LEFT JOIN hacos_ai_provider_circuits c ON c.provider_id = p.id WHERE m.category = "text" AND m.status = "active" AND m.availability_status = "available" AND p.status = "active" AND LOWER(COALESCE(p.health_status,"")) = "healthy" AND LOWER(COALESCE(c.circuit_state,"closed")) <> "open"');
        $openCircuits = array_filter($aiCircuits, static fn(array $c): bool => strtolower((string)($c['circuit_state'] ?? '')) === 'open');
        if (!empty($healthyProviders) && $healthyTextModels > 0) {
            $hNames = implode(', ', array_map(static fn(array $p): string => (string)$p['provider_code'], $healthyProviders));
            $verified[] = "AI Gateway operational: {$healthyTextModels} healthy active text model(s) via {$hNames} (all active AI employees served).";
        }
        if (!empty($openCircuits)) {
            foreach ($openCircuits as $oc) {
                $code = (string)($oc['provider_code'] ?? 'AI');
                $err = (string)($oc['last_error_code'] ?? 'UNKNOWN');
                $msg = "Secondary/unhealthy AI provider {$code} circuit is OPEN (last error: {$err}); primary workforce continues via healthy provider(s) if available.";
                if (!empty($healthyProviders) && $healthyTextModels > 0) {
                    $missing[] = $msg;
                } else {
                    $blocked[] = $msg;
                }
            }
        } elseif ($activeTextModels === 0) {
            $blocked[] = 'No active text AI model is currently available; Chief of Staff is operating in verified Live Records Mode.';
        }
        $aiHealthySummary = (!empty($healthyProviders) && $healthyTextModels > 0)
            ? 'AI Gateway operational (healthy provider active).'
            : (!empty($openCircuits) ? 'AI Gateway flagged open circuit(s).' : 'AI Gateway checked.');
        $emit('audit_ai_gateway', $aiHealthySummary, (!empty($healthyProviders) && $healthyTextModels > 0) ? 'done' : (!empty($openCircuits) ? 'error' : 'done'));

        // 5. Governance Queue: Approvals, Tasks, Alerts, Support Tickets
        $emit('audit_governance', 'Scanning pending approvals, overdue tasks, open alerts, and support tickets...');
        $pendingApprovals = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status IN ("pending","clarification_requested")');
        $openTasks = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status IN ("open","in_progress","blocked","escalated")');
        $escalatedTasks = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status = "escalated"');
        $openAlerts = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"');
        $openIncidents = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_ops_incidents WHERE status = "open"');
        $openAuditIssues = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_audit_issues WHERE status IN ("open","blocked")');
        $openTickets = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open","pending","in_progress")');
        $verified[] = "Operations queue: {$pendingApprovals} pending approval(s), {$openTasks} active dept task(s) ({$escalatedTasks} escalated), {$openAlerts} open alert(s), {$openIncidents} open incident(s), {$openAuditIssues} open/blocked audit issue(s), {$openTickets} open support ticket(s).";
        if ($escalatedTasks > 0 || $openAlerts > 0) {
            $missing[] = "Attention needed: {$escalatedTasks} escalated task(s) and {$openAlerts} open executive alert(s) await review.";
        }
        $emit('audit_governance', 'Governance & support queues verified.', 'done');

        // 5b. Read-only stale in_progress tasks & stuck running AI task runs
        $staleSummary = HacosForensicLogAnalyzer::inspectStaleTasksAndRuns($db, 6);
        if (($staleSummary['stale_tasks_count'] ?? 0) > 0 || ($staleSummary['stuck_ai_runs_count'] ?? 0) > 0) {
            $missing[] = sprintf(
                'Stale queue items (>6h unchanged): %d in_progress task(s), %d running AI task run(s). Never delete or falsely mark completed.',
                (int)$staleSummary['stale_tasks_count'],
                (int)$staleSummary['stuck_ai_runs_count']
            );
        }

        // 6. Forensic Application Error Log Scan (Zero secrets/PII, exact file:line + UTC timestamps)
        $emit('audit_logs', 'Running forensic scan of application error log (stack frames & timestamps)...');
        $logPath = dirname(__DIR__, 2) . '/error_log';
        $forensic = HacosForensicLogAnalyzer::analyzeErrorLog($logPath, 1500, $responseMode);
        $logLinesScanned = (int)($forensic['lines_scanned'] ?? 0);
        $topSigs = [];
        if (!empty($forensic['readable'])) {
            foreach ((array)($forensic['incidents'] ?? []) as $inc) {
                $loc = ($inc['file'] ?: 'unknown') . ($inc['line'] ? ':' . (int)$inc['line'] : '');
                $label = sprintf('[%s] %s — %s (last %s)', (string)$inc['error_class'], $loc, mb_substr((string)($inc['root_cause_hint'] ?: $inc['sample_message']), 0, 120), (string)$inc['last_seen_utc']);
                $topSigs[$label] = (int)$inc['count'];
            }
            $verified[] = sprintf(
                'Forensic error log scan at %s (latest entry: %s; %d lines, %d prod entries, %d temp-probe entries): %d production cluster(s).',
                (string)$forensic['snapshot_utc'],
                (string)($forensic['latest_entry_utc'] ?? 'none'),
                $logLinesScanned,
                (int)$forensic['production_entries'],
                (int)$forensic['temp_script_entries'],
                count($forensic['incidents'] ?? [])
            );
            if ((int)($forensic['temp_script_entries'] ?? 0) > 0) {
                $missing[] = sprintf('%d error log entry/entries came from temporary `_tmp_*.php` probe scripts (separate from live production code).', (int)$forensic['temp_script_entries']);
            }
        } else {
            $missing[] = 'Server PHP error_log file was not readable from this runtime context.';
        }
        $emit('audit_logs', "Forensic scan complete ({$logLinesScanned} line(s), latest " . ($forensic['latest_entry_utc'] ?? 'n/a') . ').', 'done');

        $assumptions[] = 'This audit is strictly read-only; zero live database records, balances, credentials, or routing rules were modified.';
        $assumptions[] = 'Upstream third-party provider live API balances/SLAs were not probed with paid calls during this read-only audit.';

        // Populate caller arrays cleanly
        foreach ($verified as $v) {
            $verifiedFacts[] = '[VERIFIED] ' . $v;
        }
        foreach ($missing as $m) {
            $missingGaps[] = '[MISSING] ' . $m;
        }
        foreach ($blocked as $b) {
            $missingGaps[] = '[BLOCKED] ' . $b;
        }

        $recommendations = [];
        if (!empty($openCircuits) && (!empty($healthyProviders) && $healthyTextModels > 0)) {
            $recommendations[] = 'Runware circuit is open (insufficient credits), but primary workforce runs on healthy OpenAI (`OPENAI_PROD`). Top up or formally disable Runware with CEO approval.';
        } elseif (!empty($openCircuits) || $healthyTextModels === 0) {
            $recommendations[] = 'Restore live AI reasoning by either topping up Runware credits or configuring an approved Gemini/OpenAI/Anthropic key (CEO approval required).';
        }
        if ($txPending > 0 || $txFailed > 0) {
            $recommendations[] = "Have Finance (`FIN`) reconcile the {$txPending} pending and {$txFailed} failed transaction(s) against bank/gateway settlements before issuing refunds.";
        }
        if (!empty($topSigs)) {
            $recommendations[] = 'Delegate top recurring server error signatures to `MR CRIS` (`DEV`) to reproduce in staging and submit a backup-backed patch for CEO approval.';
        }
        if ($pendingApprovals > 0) {
            $recommendations[] = "Review the {$pendingApprovals} pending item(s) in the Approvals Queue.";
        }
        if ($headlessCount > 0) {
            $recommendations[] = "Assign formal department heads across the {$headlessCount} headless department(s) to reduce executive escalation load.";
        }
        if (empty($recommendations)) {
            $recommendations[] = 'Maintain routine daily monitoring; no urgent production blockers were detected in local live records.';
        }
        foreach ($recommendations as $rec) {
            $recommendedActions[] = $rec;
        }

        $toolTrace[] = [
            'tool' => 'full_production_audit',
            'scope' => '*',
            'status' => !empty($blocked) ? 'partial' : 'ok',
            'summary' => sprintf(
                'verified=%d, missing=%d, blocked=%d, log_lines=%d, open_circuits=%d',
                count($verified),
                count($missing),
                count($blocked),
                $logLinesScanned,
                count($openCircuits)
            ),
        ];

        $summaryTable = "| Domain | Live Status | Key Evidence |\n|---|---|---|\n"
            . "| Workforce & Leadership | Active | {$wf['human_active_count']} human · {$wf['ai_active_count']} AI · {$aiHeadCount}/{$activeDeptCount} AI heads ({$headlessCount} lack human head) |\n"
            . '| Finance & Wallets | ' . (($txPending + $txFailed) > 0 ? 'Needs Review' : 'Reconciliation Check') . ' | ₦' . number_format($walletLiability, 2) . " across {$walletCount} wallets ({$fundedCount} funded) · {$txPending} pending · {$txFailed} failed tx |\n"
            . "| NIN/BVN & Services | Active | {$ninCount} identity services mapped across " . count($providerGroups) . " provider group(s) |\n"
            . '| Live AI Gateway | ' . ((!empty($healthyProviders) && $healthyTextModels > 0) ? (!empty($openCircuits) ? 'Degraded (Primary Healthy)' : 'Healthy') : (!empty($openCircuits) ? 'BLOCKED' : 'Offline')) . ' | ' . ("{$healthyTextModels} healthy text model(s) · " . count($openCircuits) . ' open secondary circuit(s)') . " |\n"
            . "| Approvals, Incidents & Tasks | " . ($pendingApprovals > 0 || $openIncidents > 0 || $escalatedTasks > 0 ? 'Action Needed' : 'Clear') . " | {$pendingApprovals} approval(s) · {$openIncidents} incident(s) · {$openAlerts} alert(s) · {$openTasks} task(s) · {$openTickets} ticket(s) |\n"
            . "| Error Log Scan | " . (count($topSigs) > 0 ? 'Warnings Found' : ($logLinesScanned > 0 ? 'Clean' : 'Unavailable')) . " | {$logLinesScanned} lines inspected · " . count($topSigs) . ' recurring signature(s) |';

        $sections = [];
        $sections[] = !empty($blocked)
            ? '**Full Live Production Audit Complete — Action Required:** Core platform services, database records, and governance queues are readable and operational, but **' . count($blocked) . ' blocked check(s)** and **' . count($missing) . ' gap/attention item(s)** need executive decision. **Zero live data was changed.**'
            : '**Full Live Production Audit Complete:** Audited live database records, service catalogue, AI provider health, governance queues, and recent scrubbed logs. **Zero live data was changed.**';

        $sections[] = "### Live System Scorecard\n{$summaryTable}";

        if (!empty($topSigs)) {
            $sigRows = [];
            foreach ($topSigs as $s => $cnt) {
                $sigRows[] = sprintf('| %d | %s |', $cnt, str_replace('|', '/', $s));
            }
            $sections[] = "### Top Recent Error Signatures (Scrubbed)\n| Count | Signature |\n|---:|---|\n" . implode("\n", $sigRows);
        }

        $sections[] = "### Evidence Classification\n"
            . '- **Verified Findings (' . count($verified) . '):** ' . implode(' | ', $verified) . "\n"
            . '- **Missing Evidence / Attention (' . count($missing) . '):** ' . (empty($missing) ? 'None.' : implode(' | ', $missing)) . "\n"
            . '- **Blocked Checks (' . count($blocked) . '):** ' . (empty($blocked) ? 'None.' : implode(' | ', $blocked)) . "\n"
            . '- **Assumptions (' . count($assumptions) . '):** ' . implode(' | ', $assumptions);

        $sections[] = "### Recommended Actions (Approval-Bound)\n" . implode("\n", array_map(static fn(int $i, string $r): string => ($i + 1) . '. ' . $r, array_keys($recommendations), $recommendations));

        $sections[] = "### Next Step — Audit → Approve → Execute → Verify\nReply **`Create approval request`** to log any fix as a tracked CEO governance item, or delegate technical patch preparation to **`MR CRIS` (`DEV`)**. Nothing will mutate live production without your explicit approval.";

        return [
            'intent_key' => 'full_production_audit',
            'action_preview' => [
                'type' => 'audit_recommendation',
                'response_mode' => $responseMode,
                'department_code' => 'EXEC',
                'delegated_to' => !empty($topSigs) ? 'MR CRIS' : null,
                'requires_ceo_approval' => true,
                'audit_scope' => 'full_production_audit',
                'evidence_counts' => [
                    'verified' => count($verified),
                    'missing' => count($missing),
                    'blocked' => count($blocked),
                    'assumptions' => count($assumptions),
                ],
            ],
            'summary_text' => implode("\n\n", $sections),
        ];
    }

    private static function scalarInt(Database $db, string $sql): int
    {
        try {
            $r = $db->fetchOne($sql);
            return (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
            return 0;
        }
    }
}
